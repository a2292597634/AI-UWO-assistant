import { foreground, inVisit, markLocalOperation, type Visit } from '../../runtime/foreground'
import { ReportEdit, chooseReportImages } from '../../runtime/report-edit'
import { paidFrames } from '../../runtime/paid-store'
import type {
  OfficerErrorReportDraft,
  OfficerErrorType,
} from '../../contracts/officer-error-report'
import { validateOfficerErrorReportDraft } from '../../domain/officer-error-report'
import {
  buildOfficerReportOptions,
  mapOfficerReportFieldErrors,
  presentOfficerReportIdentity,
  searchOfficerReportOptions,
  type OfficerReportFieldErrors,
  type OfficerReportIdentityView,
  type OfficerReportOfficerOption,
} from '../../presenters/officer-error-report-presenter'
import { getOfficerErrorReportService } from '../../runtime/officer-error-report-service'
import {
  getCatalog,
  getMaintenanceDictionaries,
  getMaintenanceOfficer,
} from '../../runtime/main-data-store'

interface ErrorTypeOption {
  readonly id: OfficerErrorType
  readonly name: string
  readonly selected: boolean
}

const ERROR_TYPES: readonly Omit<ErrorTypeOption, 'selected'>[] = [
  { id: 'basic', name: '基本資料' },
  { id: 'skill', name: '技能資料' },
  { id: 'skillLevel', name: '技能／解鎖等級' },
  { id: 'recruitment', name: '招募資訊' },
  { id: 'portrait', name: '頭像圖片' },
  { id: 'text', name: '文字錯誤' },
  { id: 'other', name: '其他' },
]

const emptyDraft = (): OfficerErrorReportDraft => ({
  officerId: '',
  errorTypes: [],
  description: '',
  suggestedCorrection: '',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
})

const withoutFieldError = (
  errors: OfficerReportFieldErrors,
  field: keyof OfficerErrorReportDraft,
): OfficerReportFieldErrors => {
  const next = { ...errors }
  delete next[field]
  return next
}

const evidenceSummary = (sourceUrl: string, screenshotCount: number): string => {
  const parts: string[] = []
  if (/^https?:\/\/\S+$/i.test(sourceUrl.trim())) parts.push('1 個網址')
  if (screenshotCount > 0) parts.push(`${String(screenshotCount)} 張截圖`)
  return parts.length > 0 ? parts.join(' · ') : '添加來源網址或證據截圖'
}

Page({
  identityVersion: 0,
  heldImages: undefined as string[] | undefined,
  disposed: false,
  editorVisit: undefined as Visit | undefined,
  editorMarker: undefined as ReturnType<typeof markLocalOperation>,
  edit: undefined as ReportEdit | undefined,
  data: {
    choosing: false,
    editorLocked: false,
    paidFrames,
    officerOptions: [] as OfficerReportOfficerOption[],
    officerQuery: '',
    officerCandidates: [] as OfficerReportOfficerOption[],
    officerIdentity: null as OfficerReportIdentityView | null,
    selectingOfficer: true,
    identityLoading: false,
    failedOfficerLayers: {} as Record<string, true>,
    returnToOfficerId: '',
    errorTypeOptions: ERROR_TYPES.map((item) => ({ ...item, selected: false })),
    draft: emptyDraft(),
    fieldErrors: {} as OfficerReportFieldErrors,
    errorAnchor: '',
    focusedField: '',
    descriptionCount: 0,
    correctionCount: 0,
    evidenceExpanded: false,
    evidenceSummary: '添加來源網址或證據截圖',
    screenshotTempPaths: [] as string[],
    submitting: false,
    submitError: '',
    submittedReportId: '',
  },

  async onLoad(query?: Record<string, string | undefined>) {
    this.editorVisit = foreground()
    this.editorMarker = markLocalOperation('report-new')
    const officerOptions = buildOfficerReportOptions(getCatalog())
    const requestedId = query?.officerId ? decodeURIComponent(query.officerId) : ''
    const hasRequestedOfficer = officerOptions.some(({ id }) => id === requestedId)
    this.setData({
      officerOptions,
      returnToOfficerId: hasRequestedOfficer ? requestedId : '',
    })
    if (hasRequestedOfficer) await this.loadOfficerIdentity(requestedId)
  },

  canEdit() {
    return (
      !this.disposed &&
      !this.data.editorLocked &&
      !this.data.submitting &&
      !this.data.submittedReportId &&
      !this.data.choosing &&
      (!this.editorVisit || inVisit(this.editorVisit))
    )
  },

  async loadOfficerIdentity(officerId: string) {
    if (!this.canEdit()) return
    const catalogEntry = getCatalog().find(({ id }) => id === officerId)
    if (!catalogEntry) return
    const version = ++this.identityVersion
    this.setData({ identityLoading: true })
    try {
      const [maintenance, dictionaries] = await Promise.all([
        getMaintenanceOfficer(officerId),
        getMaintenanceDictionaries(),
      ])
      if (version !== this.identityVersion) return
      if (!maintenance) {
        this.setData({ submitError: '暫時無法讀取這位航海士的完整資料，請稍後再試。' })
        return
      }
      this.setData({
        officerIdentity: presentOfficerReportIdentity(catalogEntry, maintenance.data, dictionaries),
        selectingOfficer: false,
        officerQuery: '',
        officerCandidates: [],
        'draft.officerId': officerId,
        fieldErrors: withoutFieldError(this.data.fieldErrors, 'officerId'),
        submitError: '',
      })
    } catch (error) {
      if (version !== this.identityVersion) return
      this.setData({
        submitError:
          error instanceof Error ? error.message : '暫時無法讀取航海士資料，請稍後再試。',
      })
    } finally {
      if (version === this.identityVersion) this.setData({ identityLoading: false })
    }
  },

  onShow() {
    if (
      !this.editorVisit ||
      (inVisit(this.editorVisit) && !this.data.editorLocked && !this.heldImages)
    )
      return
    const locked = !this.editorMarker?.matches()
    // 僅原儲存區可繼續編輯，提交則必須由玩家再次確認。舊回包不能接續送件。
    if (!locked) {
      this.editorVisit = foreground()
      if (this.heldImages) this.addScreenshots(this.heldImages)
      this.heldImages = undefined
    }
    this.setData({
      editorLocked: locked,
      submitting: false,
      ...(this.data.submitting ? { submitError: '請核對回報進度，確認後再提交。' } : {}),
    })
  },
  onUnload() {
    this.disposed = true
    this.editorMarker?.release()
    this.edit = undefined
    this.identityVersion++
  },

  onOfficerSearchInput(event: WechatMiniprogram.Input) {
    if (!this.canEdit()) return
    const officerQuery = String(event.detail.value ?? '')
    this.setData({
      officerQuery,
      errorAnchor: '',
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'officerId'),
      officerCandidates: searchOfficerReportOptions(this.data.officerOptions, officerQuery),
    })
  },

  async onOfficerCandidateTap(event: WechatMiniprogram.BaseEvent) {
    if (!this.canEdit()) return
    const officerId = String(event.currentTarget.dataset['id'] ?? '')
    if (!officerId) return
    await this.loadOfficerIdentity(officerId)
  },

  onOfficerLayerError(event: WechatMiniprogram.BaseEvent) {
    const id = String(event.currentTarget.dataset['id'] ?? '')
    const layer = String(event.currentTarget.dataset['layer'] ?? '')
    if (!id || !layer) return
    this.setData({ [`failedOfficerLayers.${id}_${layer}`]: true })
  },

  onChangeOfficer() {
    if (!this.canEdit()) return
    this.identityVersion++
    this.setData({
      identityLoading: false,
      officerIdentity: null,
      selectingOfficer: true,
      officerQuery: '',
      officerCandidates: [],
      'draft.officerId': '',
      errorAnchor: '',
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'officerId'),
    })
  },

  onErrorTypeTap(event: WechatMiniprogram.BaseEvent) {
    if (!this.canEdit()) return
    const id = event.currentTarget.dataset['id'] as OfficerErrorType | undefined
    if (!id) return
    const errorTypeOptions = this.data.errorTypeOptions.map((item) =>
      item.id === id ? { ...item, selected: !item.selected } : item,
    )
    this.setData({
      errorTypeOptions,
      errorAnchor: '',
      'draft.errorTypes': errorTypeOptions.filter(({ selected }) => selected).map(({ id }) => id),
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'errorTypes'),
    })
  },

  onDescriptionInput(event: WechatMiniprogram.Input) {
    if (!this.canEdit()) return
    const value = String(event.detail.value ?? '')
    this.setData({
      'draft.description': value,
      errorAnchor: '',
      descriptionCount: value.length,
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'description'),
    })
  },

  onCorrectionInput(event: WechatMiniprogram.Input) {
    if (!this.canEdit()) return
    const value = String(event.detail.value ?? '')
    this.setData({
      'draft.suggestedCorrection': value,
      errorAnchor: '',
      correctionCount: value.length,
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'suggestedCorrection'),
    })
  },

  onSourceUrlInput(event: WechatMiniprogram.Input) {
    if (!this.canEdit()) return
    const value = String(event.detail.value ?? '')
    this.setData({
      'draft.sourceUrl': value,
      errorAnchor: '',
      evidenceSummary: evidenceSummary(value, this.data.screenshotTempPaths.length),
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'sourceUrl'),
    })
  },

  onFieldBlur(event: WechatMiniprogram.BaseEvent) {
    if (this.data.focusedField === event.currentTarget.dataset['field']) {
      this.setData({ focusedField: '' })
    }
  },

  onToggleEvidence() {
    if (!this.canEdit()) return
    this.setData({
      evidenceExpanded: !this.data.evidenceExpanded,
      evidenceSummary: evidenceSummary(
        this.data.draft.sourceUrl,
        this.data.screenshotTempPaths.length,
      ),
    })
  },

  addScreenshots(files: string[]) {
    const screenshotTempPaths = this.data.screenshotTempPaths.concat(files).slice(0, 3)
    this.setData({
      screenshotTempPaths,
      evidenceSummary: evidenceSummary(this.data.draft.sourceUrl, screenshotTempPaths.length),
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'screenshotFileIds'),
    })
  },

  async onChooseScreenshots() {
    if (!this.canEdit()) return
    const remaining = 3 - this.data.screenshotTempPaths.length
    if (remaining <= 0) return
    this.setData({ choosing: true })
    const current = () =>
      !this.disposed &&
      !this.data.editorLocked &&
      !this.data.submitting &&
      (this.editorMarker
        ? this.editorMarker.matches()
        : !this.editorVisit || inVisit(this.editorVisit))
    try {
      const files = await chooseReportImages(remaining, current)
      if (!current() || !files.length) return
      if (this.editorVisit && !inVisit(this.editorVisit)) this.heldImages = files
      else this.addScreenshots(files)
    } finally {
      if (!this.disposed) this.setData({ choosing: false })
    }
  },

  onRemoveScreenshot(event: WechatMiniprogram.BaseEvent) {
    if (!this.canEdit()) return
    const index = Number(event.currentTarget.dataset['index'])
    const screenshotTempPaths = this.data.screenshotTempPaths.filter(
      (_, itemIndex) => itemIndex !== index,
    )
    this.setData({
      screenshotTempPaths,
      evidenceSummary: evidenceSummary(this.data.draft.sourceUrl, screenshotTempPaths.length),
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'screenshotFileIds'),
    })
  },

  onMyReportsTap() {
    if (this.data.submitting || this.data.choosing || this.data.editorLocked) return
    wx.navigateTo({ url: '/subpkg-maintenance/pages/work-orders/index' })
  },

  onReturnFromSuccess() {
    const pages = getCurrentPages()
    const previous = pages[pages.length - 2]
    const id = this.data.returnToOfficerId
    if (
      (id &&
        previous?.route === 'subpkg-detail/pages/detail/index' &&
        previous.options.id === id) ||
      (!id && previous?.route === 'pages/catalog/index')
    ) {
      wx.navigateBack({ delta: 1 })
      return
    }
    const url = this.data.returnToOfficerId
      ? `/subpkg-detail/pages/detail/index?id=${this.data.returnToOfficerId}`
      : '/pages/catalog/index'
    wx.redirectTo({ url })
  },

  async onSubmit() {
    if (!this.canEdit() || this.data.identityLoading) return
    if (this.editorMarker && !this.editorMarker.matches()) {
      this.setData({ editorLocked: true })
      return
    }
    const visit = foreground()
    const active = () => !this.disposed && inVisit(visit) && !this.data.editorLocked
    const draft = {
      ...this.data.draft,
      errorTypes: [...this.data.draft.errorTypes],
      screenshotFileIds: [...this.data.draft.screenshotFileIds],
    }
    const screenshotTempPaths = [...this.data.screenshotTempPaths]
    const validationErrors = validateOfficerErrorReportDraft({
      ...draft,
      screenshotFileIds: screenshotTempPaths,
    })
    if (validationErrors.length > 0) {
      const field = validationErrors[0]!.field
      const fieldErrors = { ...mapOfficerReportFieldErrors(validationErrors) }
      if (fieldErrors.sourceUrl) fieldErrors.sourceUrl = '請貼上使用 HTTP 或 HTTPS 的完整網址。'
      if (fieldErrors.errorTypes === '錯誤類型無效')
        fieldErrors.errorTypes = '請從清單重新選擇錯誤類型。'
      if (fieldErrors.screenshotFileIds)
        fieldErrors.screenshotFileIds = '請移除多餘的截圖，最多保留 3 張。'
      const errorAnchor = `field-${field}`
      const repeatAnchor = this.data.errorAnchor === errorAnchor
      this.setData(
        {
          fieldErrors,
          submitError: '',
          errorAnchor: repeatAnchor ? '' : errorAnchor,
          focusedField: field,
          evidenceExpanded:
            this.data.evidenceExpanded ||
            Boolean(fieldErrors.sourceUrl || fieldErrors.screenshotFileIds),
        },
        () => {
          if (
            repeatAnchor &&
            !this.data.errorAnchor &&
            this.data.fieldErrors[field] === fieldErrors[field]
          )
            this.setData({ errorAnchor })
        },
      )
      return
    }

    this.setData({ submitting: true, submitError: '', errorAnchor: '', focusedField: '' })
    try {
      const service = getOfficerErrorReportService()
      const edit = (this.edit ??= new ReportEdit())
      const current = () =>
        active() && this.edit === edit && (!this.editorMarker || this.editorMarker.matches())
      const screenshotFileIds = screenshotTempPaths.length
        ? await service.uploadScreenshots(screenshotTempPaths, edit.uploads, current)
        : await service.uploadScreenshots([])
      if (!active()) return
      if (!current()) throw new Error('請重新確認原回報。')
      const submission = { ...draft, screenshotFileIds }
      const report = await service.createReport({
        ...submission,
        operationId: edit.operationFor(submission),
      })
      if (!active()) return
      if (!current()) throw new Error('請核對回報進度，確認後再提交。')
      this.edit = undefined
      this.setData({ submittedReportId: report.reportId, submitting: false })
    } catch (error) {
      if (!active()) return
      const message = error instanceof Error ? error.message : '提交失敗，請稍後再試。'
      this.setData({ submitting: false, submitError: message })
      wx.showToast({ title: message, icon: 'none' })
    }
  },
})
