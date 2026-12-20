import { foreground, inVisit, markLocalOperation, type Visit } from '../../runtime/foreground'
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
  disposed: false,
  editorVisit: undefined as Visit | undefined,
  editorMarker: undefined as ReturnType<typeof markLocalOperation>,
  pendingReport: null as {
    signature: string
    operationId: string
    screenshotFileIds?: readonly string[]
  } | null,
  data: {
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

  async loadOfficerIdentity(officerId: string) {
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
    if (!this.editorVisit || inVisit(this.editorVisit)) return
    const locked = !this.editorMarker?.matches()
    // 僅原儲存區可繼續編輯，提交則必須由玩家再次確認。舊回包不能接續送件。
    if (!locked) this.editorVisit = foreground()
    this.setData({
      editorLocked: locked,
      submitting: false,
      ...(this.data.submitting ? { submitError: '請核對回報進度，確認後再提交。' } : {}),
    })
  },
  onUnload() {
    this.disposed = true
    this.editorMarker?.release()
    this.identityVersion++
  },

  onOfficerSearchInput(event: WechatMiniprogram.Input) {
    const officerQuery = String(event.detail.value ?? '')
    this.setData({
      officerQuery,
      errorAnchor: '',
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'officerId'),
      officerCandidates: searchOfficerReportOptions(this.data.officerOptions, officerQuery),
    })
  },

  async onOfficerCandidateTap(event: WechatMiniprogram.BaseEvent) {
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
    const value = String(event.detail.value ?? '')
    this.setData({
      'draft.description': value,
      errorAnchor: '',
      descriptionCount: value.length,
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'description'),
    })
  },

  onCorrectionInput(event: WechatMiniprogram.Input) {
    const value = String(event.detail.value ?? '')
    this.setData({
      'draft.suggestedCorrection': value,
      errorAnchor: '',
      correctionCount: value.length,
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'suggestedCorrection'),
    })
  },

  onSourceUrlInput(event: WechatMiniprogram.Input) {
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
    this.setData({
      evidenceExpanded: !this.data.evidenceExpanded,
      evidenceSummary: evidenceSummary(
        this.data.draft.sourceUrl,
        this.data.screenshotTempPaths.length,
      ),
    })
  },

  async onChooseScreenshots() {
    const remaining = 3 - this.data.screenshotTempPaths.length
    if (remaining <= 0) return
    const result = await wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
    })
    if (this.disposed || this.data.editorLocked) return
    const screenshotTempPaths = this.data.screenshotTempPaths.concat(
      result.tempFiles.map(({ tempFilePath }) => tempFilePath),
    )
    this.setData({
      screenshotTempPaths,
      evidenceSummary: evidenceSummary(this.data.draft.sourceUrl, screenshotTempPaths.length),
      fieldErrors: withoutFieldError(this.data.fieldErrors, 'screenshotFileIds'),
    })
  },

  onRemoveScreenshot(event: WechatMiniprogram.BaseEvent) {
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
    if (
      this.disposed ||
      this.data.submitting ||
      this.data.editorLocked ||
      (this.editorVisit && !inVisit(this.editorVisit))
    )
      return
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
      const signature = JSON.stringify([draft, screenshotTempPaths])
      if (this.pendingReport?.signature !== signature) {
        this.pendingReport = {
          signature,
          operationId: `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
        }
      }
      const attempt = this.pendingReport
      const uploaded =
        attempt.screenshotFileIds ?? (await service.uploadScreenshots(screenshotTempPaths))
      if (!active()) return
      attempt.screenshotFileIds = uploaded
      const report = await service.createReport({
        ...draft,
        screenshotFileIds: attempt.screenshotFileIds,
        operationId: attempt.operationId,
      })
      if (!active()) return
      this.setData({ submittedReportId: report.reportId, submitting: false })
    } catch (error) {
      if (!active()) return
      const message = error instanceof Error ? error.message : '提交失敗，請稍後再試。'
      this.setData({ submitting: false, submitError: message })
      wx.showToast({ title: message, icon: 'none' })
    }
  },
})
