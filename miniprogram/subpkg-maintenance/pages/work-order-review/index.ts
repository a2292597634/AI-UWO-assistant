import type {
  OfficerErrorReport,
  OfficerErrorReportStatus,
  ReportSummary,
} from '../../../contracts/officer-error-report'
import {
  getOfficerErrorReportService,
  OfficerErrorReportError,
} from '../../../runtime/officer-error-report-service'
import { markLocalOperation, foreground, inVisit, type Visit } from '../../../runtime/foreground'
import { getCatalog } from '../../../runtime/main-data-store'
import { buildErrorReportEvidence } from '../../../presenters/officer-error-report-presenter'
import type { ErrorReportEvidence } from '../../../presenters/officer-error-report-presenter'

const STATUS_LABELS: Readonly<Record<OfficerErrorReportStatus, string>> = {
  pending: '待確認',
  needsInfo: '需要補充',
  accepted: '已採納',
  fixed: '已修正',
  rejected: '不採納',
}

interface ReplyDraft {
  revision: number
  updatedAt: string
  reply: string
  dataset: string
  conflict: boolean
}
interface AdminReport extends ReportSummary {
  readonly loaded: boolean
  readonly officerName: string
  readonly statusLabel: string
  readonly evidence: readonly ErrorReportEvidence[]
  readonly reviewReply: string | null
  readonly fixedDatasetVersion: string | null
  readonly suggestedCorrection: string
}
interface ReplyComparison {
  originalRevision: number
  latestRevision: number
  latestReply: string
  latestDataset: string
  canMerge: boolean
}
const emptyEditor = () => ({
  selectedReportId: '',
  reviewReply: '',
  datasetVersion: '',
  reviewReplyError: '',
  datasetVersionError: '',
  focusedField: '',
  comparison: null as ReplyComparison | null,
})

const present = (
  report: ReportSummary | OfficerErrorReport,
  names: ReadonlyMap<string, string>,
): AdminReport => {
  const detail = 'description' in report ? report : undefined
  return {
    ...report,
    loaded: !!detail,
    officerName: names.get(report.officerId) ?? report.officerId,
    statusLabel: STATUS_LABELS[report.status],
    evidence: detail ? buildErrorReportEvidence(detail) : [],
    reviewReply: detail?.reviewReply ?? null,
    fixedDatasetVersion: detail?.fixedDatasetVersion ?? null,
    suggestedCorrection: detail?.suggestedCorrection ?? '',
  }
}

const screenshots = (row: AdminReport) =>
  row.evidence.flatMap((item) => [...item.screenshotFileIds])
const needsRefresh = (row: AdminReport) =>
  screenshots(row).some((id) => id.startsWith('https:') || id.includes('/officer-error-reports/'))

Page({
  previewVersion: 0,
  lastVisit: undefined as Visit | undefined,
  disposed: false,
  editorMarker: undefined as ReturnType<typeof markLocalOperation>,
  drafts: undefined as Map<string, ReplyDraft> | undefined,
  listRequestVersion: 0,
  data: {
    statusTabs: [
      { id: 'pending', label: '待確認' },
      { id: 'needsInfo', label: '需要補充' },
      { id: 'accepted', label: '已採納' },
      { id: 'fixed', label: '已修正' },
      { id: 'rejected', label: '不採納' },
    ],
    activeStatus: 'pending' as OfficerErrorReportStatus,
    reports: [] as AdminReport[],
    ...emptyEditor(),
    nextCursor: null as string | null,
    loading: false,
    actionLoading: false,
    loadError: '',
    reviewForbidden: false,
    evidenceImageErrors: {} as Record<string, boolean>,
  },

  onLoad() {
    wx.setNavigationBarTitle({ title: '錯誤回報審核' })
    void this.loadReports()
  },

  rememberDraft(force = false) {
    const row = this.selectedReport()
    if (!row?.loaded) return
    const old = this.drafts?.get(row.reportId)
    const reply = this.data.reviewReply,
      dataset = this.data.datasetVersion
    if (
      !old &&
      !force &&
      reply === (row.reviewReply ?? '') &&
      dataset === (row.fixedDatasetVersion ?? '')
    )
      return
    this.drafts ??= new Map<string, ReplyDraft>()
    this.drafts.set(row.reportId, {
      reply,
      dataset,
      revision: old?.revision ?? row.revision,
      updatedAt: old?.updatedAt ?? row.updatedAt,
      conflict: force || !!old?.conflict,
    })
  },

  showEditor(row: AdminReport) {
    if (!row.loaded) return
    if (!this.editorMarker) this.editorMarker = markLocalOperation('report-edit')
    const draft = this.drafts?.get(row.reportId)
    const changed = draft && (draft.revision !== row.revision || draft.updatedAt !== row.updatedAt)
    this.setData({
      selectedReportId: row.reportId,
      reviewReplyError: '',
      datasetVersionError: '',
      focusedField: '',
      reviewReply: draft?.reply ?? row.reviewReply ?? '',
      datasetVersion: draft?.dataset ?? row.fixedDatasetVersion ?? '',
      comparison:
        draft && (draft.conflict || changed)
          ? {
              originalRevision: draft.revision,
              latestRevision: row.revision,
              latestReply: row.reviewReply ?? '',
              latestDataset: row.fixedDatasetVersion ?? '',
              canMerge: row.revision > draft.revision,
            }
          : null,
    })
  },

  onConfirmMerge() {
    const current = this.selectedReport()
    if (
      !current ||
      this.data.actionLoading ||
      this.data.loading ||
      !this.data.comparison?.canMerge ||
      this.data.comparison.latestRevision !== current.revision ||
      !this.canEdit()
    )
      return
    this.drafts?.delete(current.reportId)
    this.setData({ comparison: null })
    this.rememberDraft()
  },

  onShow() {
    if (!this.lastVisit || inVisit(this.lastVisit)) return
    this.rememberDraft()
    const resume = this.data.selectedReportId
    const identity = this.editorMarker?.status()
    if (!identity || identity === 'different') {
      this.drafts = undefined
      this.editorMarker?.release()
      this.editorMarker = undefined
    }
    this.setData({
      ...emptyEditor(),
      reports: [],
      nextCursor: null,
      actionLoading: false,
      evidenceImageErrors: {},
    })
    if (identity === 'unavailable') {
      this.listRequestVersion++
      this.setData({ loading: false, loadError: '暫時無法核對原草稿，請重試載入。' })
      return
    }
    void this.loadReports(false, resume)
  },

  handleLoadError(error: unknown) {
    const reviewForbidden =
      error instanceof OfficerErrorReportError &&
      (error.code === 'forbidden' || error.code === 'unauthenticated')
    if (reviewForbidden) {
      this.drafts = undefined
      this.editorMarker?.release()
      this.editorMarker = undefined
    }
    this.setData({
      loadError: error instanceof Error ? error.message : '審核列表載入失敗，請重試',
      reviewForbidden,
      ...(reviewForbidden
        ? { ...emptyEditor(), reports: [], nextCursor: null, evidenceImageErrors: {} }
        : {}),
    })
  },

  async loadReports(more = false, resume = '') {
    const visit = foreground()
    if (!visit.visible || this.disposed) return
    const identity = this.editorMarker?.status()
    if (identity === 'unavailable') {
      this.setData({ loadError: '暫時無法核對原草稿，請重試載入。' })
      return
    }
    if (identity === 'different') {
      this.editorMarker = undefined
      this.drafts = undefined
      this.setData({ ...emptyEditor(), reports: [], nextCursor: null, evidenceImageErrors: {} })
    }
    this.lastVisit = visit
    this.rememberDraft()
    const requestedStatus = this.data.activeStatus
    const requestVersion = ++this.listRequestVersion
    const isCurrent = () =>
      !this.disposed &&
      inVisit(visit) &&
      requestVersion === this.listRequestVersion &&
      requestedStatus === this.data.activeStatus
    const selected = this.data.selectedReportId
    const cursor = more ? this.data.nextCursor : null
    this.setData({ loading: true, loadError: '', reviewForbidden: false })
    try {
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      const service = getOfficerErrorReportService()
      const page = cursor
        ? await service.pageAdmin(requestedStatus, cursor)
        : await service.pageAdmin(requestedStatus)
      if (!isCurrent()) return
      const reports = more ? [...this.data.reports] : []
      const seen = new Set(reports.map((r) => r.reportId))
      for (const item of page.items)
        if (!seen.has(item.reportId)) {
          reports.push(present(item, names))
          seen.add(item.reportId)
        }
      // 首次只展開一筆。衝突重讀指定工單時，即使它已不在第一頁也要核對。
      if (!more) {
        const target = selected || resume
        const index = Math.max(
          0,
          reports.findIndex((r) => r.reportId === target),
        )
        const row = reports[index]
        if (row && !row.loaded) {
          const detail = await service.detail(row.reportId, true)
          if (!isCurrent()) return
          if (detail.status === requestedStatus) reports[index] = present(detail, names)
          else reports.splice(index, 1)
        }
        if (target && !seen.has(target) && this.drafts?.has(target)) {
          const detail = await service.detail(target, true)
          if (!isCurrent()) return
          if (detail.status === requestedStatus) reports.unshift(present(detail, names))
        }
      }
      this.setData({ reports, nextCursor: page.nextCursor })
      if (!more) {
        const row = reports.find((r) => r.reportId === (selected || resume))
        const draft = row && this.drafts?.get(row.reportId)
        const canResume =
          draft &&
          draft.revision === row?.revision &&
          draft.updatedAt === row.updatedAt &&
          this.editorMarker?.matches()
        if (row?.loaded && (selected || canResume)) this.showEditor(row)
        else this.setData(emptyEditor())
      }
    } catch (error) {
      if (isCurrent()) this.handleLoadError(error)
    } finally {
      if (isCurrent()) this.setData({ loading: false })
    }
  },

  async onLoadMore() {
    if (!this.data.nextCursor || this.data.loading || this.data.actionLoading) return
    await this.loadReports(true)
  },

  onUnload() {
    this.disposed = true
    this.editorMarker?.release()
    this.drafts = undefined
    this.listRequestVersion++
  },

  onStatusTap(event: WechatMiniprogram.BaseEvent) {
    if (this.data.actionLoading) return
    const status = String(event.currentTarget.dataset['status']) as OfficerErrorReportStatus
    if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, status)) return
    this.rememberDraft()
    this.setData({
      ...emptyEditor(),
      activeStatus: status,
      reports: [],
      evidenceImageErrors: {},
      nextCursor: null,
    })
    void this.loadReports()
  },

  onRetry() {
    void this.loadReports()
  },

  onReturnToMyReports() {
    const route = 'subpkg-maintenance/pages/work-orders/index'
    const history = getCurrentPages().slice(0, -1)
    const index = history.map((page) => page.route).lastIndexOf(route)
    if (index >= 0) {
      wx.navigateBack({ delta: history.length - index })
      return
    }
    wx.redirectTo({ url: '/' + route })
  },

  async onPreviewEvidence(event: WechatMiniprogram.BaseEvent) {
    const reportId = String(event.currentTarget.dataset['reportId'] ?? '')
    const fileId = String(event.currentTarget.dataset['fileId'] ?? '')
    const report = this.data.reports.find((item) => item.reportId === reportId)
    if (!report || !this.canEdit() || this.data.loading || this.data.actionLoading) return
    let files = screenshots(report)
    const position = files.indexOf(fileId)
    if (position < 0) return
    const sequence = ++this.previewVersion
    if (needsRefresh(report)) {
      const version = this.listRequestVersion
      const active = () =>
        sequence === this.previewVersion &&
        version === this.listRequestVersion &&
        this.canEdit() &&
        !this.data.actionLoading &&
        !this.data.loading
      try {
        const detail = await getOfficerErrorReportService().detail(reportId, true)
        if (!active()) return
        // 短鏈會改變，只能在同一版本內按原證據順序取回點擊的圖片。
        if (
          detail.reportId !== reportId ||
          detail.revision !== report.revision ||
          detail.updatedAt !== report.updatedAt ||
          detail.status !== report.status
        ) {
          wx.showToast({ title: '回報已更新，請重新選取', icon: 'none' })
          return
        }
        const row = present(detail, new Map(getCatalog().map(({ id, name }) => [id, name])))
        files = screenshots(row)
        this.setData({
          reports: this.data.reports.map((item) => (item.reportId === reportId ? row : item)),
          evidenceImageErrors: {},
        })
      } catch (error) {
        if (active()) this.handleLoadError(error)
        return
      }
    }
    const current = files[position]
    if (!current) return
    wx.previewImage({
      current,
      urls: [...new Set(files)],
      fail: () => wx.showToast({ title: '圖片預覽失敗，請稍後再試', icon: 'none' }),
    })
  },

  onEvidenceImageError(event: WechatMiniprogram.BaseEvent) {
    const fileId = String(event.currentTarget.dataset['fileId'] ?? '')
    if (
      !this.data.reports.some((report) =>
        report.evidence.some((item) => item.screenshotFileIds.includes(fileId)),
      )
    )
      return
    this.setData({ evidenceImageErrors: { ...this.data.evidenceImageErrors, [fileId]: true } })
  },

  editingVisible() {
    return (
      !this.disposed && !!this.lastVisit && inVisit(this.lastVisit) && !this.data.reviewForbidden
    )
  },

  canEdit() {
    return this.editingVisible() && (!this.editorMarker || this.editorMarker.matches())
  },

  async onSelectReport(event: WechatMiniprogram.BaseEvent) {
    if (this.data.actionLoading || this.data.loading || !this.canEdit()) return
    const reportId = String(event.currentTarget.dataset['id'] ?? '')
    const report = this.data.reports.find((r) => r.reportId === reportId)
    if (!report) return
    this.rememberDraft()
    this.previewVersion++
    if (report.loaded && !needsRefresh(report)) {
      this.showEditor(report)
      return
    }
    const visit = foreground()
    const version = ++this.listRequestVersion
    const active = () => !this.disposed && inVisit(visit) && version === this.listRequestVersion
    const sameEditor = reportId === this.data.selectedReportId
    this.setData({ ...(sameEditor ? {} : emptyEditor()), loading: true, loadError: '' })
    try {
      const detail = await getOfficerErrorReportService().detail(reportId, true)
      if (!active()) return
      if (detail.reportId !== reportId || detail.status !== this.data.activeStatus) {
        this.setData({
          ...emptyEditor(),
          reports: this.data.reports.filter((r) => r.reportId !== reportId),
          loadError: '此回報已轉至其他狀態，請重新載入。',
        })
        return
      }
      const row = present(detail, new Map(getCatalog().map(({ id, name }) => [id, name])))
      this.setData({
        reports: this.data.reports.map((r) => (r.reportId === reportId ? row : r)),
        evidenceImageErrors: {},
      })
      this.showEditor(row)
    } catch (error) {
      if (active()) this.handleLoadError(error)
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },

  onReviewReplyInput(event: WechatMiniprogram.Input) {
    if (
      this.data.actionLoading ||
      this.data.loading ||
      !this.editingVisible() ||
      !this.data.selectedReportId
    )
      return
    this.setData({ reviewReply: event.detail.value, reviewReplyError: '' })
  },

  onDatasetVersionInput(event: WechatMiniprogram.Input) {
    if (
      this.data.actionLoading ||
      this.data.loading ||
      !this.editingVisible() ||
      !this.data.selectedReportId
    )
      return
    this.setData({ datasetVersion: event.detail.value, datasetVersionError: '' })
  },

  onFieldBlur(event: WechatMiniprogram.BaseEvent) {
    if (this.data.focusedField === event.currentTarget.dataset['field']) {
      this.setData({ focusedField: '' })
    }
  },

  selectedReport(): AdminReport | undefined {
    return this.data.reports.find(({ reportId }) => reportId === this.data.selectedReportId)
  },

  async executeAction(action: 'requestInfo' | 'accept' | 'reject' | 'markFixed'): Promise<void> {
    if (this.data.actionLoading || this.data.loading || this.data.comparison || !this.canEdit())
      return
    const visit = foreground()
    const current = () => !this.disposed && inVisit(visit)
    const report = this.selectedReport()
    if (!report?.loaded) return
    this.previewVersion++
    const draft = this.drafts?.get(report.reportId)
    if (
      draft &&
      (draft.conflict || draft.revision !== report.revision || draft.updatedAt !== report.updatedAt)
    ) {
      this.showEditor(report)
      return
    }
    const reply = this.data.reviewReply.trim()
    if ((action === 'requestInfo' || action === 'reject') && !reply) {
      this.setData({
        reviewReplyError:
          action === 'requestInfo' ? '請說明需要補充哪些資料。' : '請填寫不採納的原因。',
        focusedField: 'reviewReply',
      })
      return
    }
    const datasetVersion = this.data.datasetVersion.trim()
    if (action === 'markFixed' && !datasetVersion) {
      this.setData({
        datasetVersionError: '請輸入包含這次修正的資料版本。',
        focusedField: 'datasetVersion',
      })
      return
    }

    this.setData({
      actionLoading: true,
      reviewReplyError: '',
      datasetVersionError: '',
      focusedField: '',
    })
    wx.showLoading({ title: '正在處理', mask: true })
    const version = {
      reportId: report.reportId,
      revision: report.revision,
      updatedAt: report.updatedAt,
    }
    try {
      const service = getOfficerErrorReportService()
      let updated: OfficerErrorReport
      if (action === 'requestInfo') updated = await service.requestInfo({ ...version, reply })
      else if (action === 'accept') updated = await service.accept({ ...version, reply })
      else if (action === 'reject') updated = await service.reject({ ...version, reply })
      else updated = await service.markFixed({ ...version, datasetVersion, reply })

      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      if (!current()) return
      const reports =
        updated.status === this.data.activeStatus
          ? this.data.reports.map((item) =>
              item.reportId === updated.reportId ? present(updated, names) : item,
            )
          : this.data.reports.filter(({ reportId }) => reportId !== updated.reportId)
      this.drafts?.delete(report.reportId)
      this.setData({ reports, ...emptyEditor() })
      wx.showToast({ title: '處理完成', icon: 'success' })
    } catch (error) {
      if (!current()) return
      if (error instanceof OfficerErrorReportError && error.code === 'conflict') {
        this.rememberDraft(true)
        this.showEditor(report)
        wx.showToast({ title: '回報已更新，正在重新載入', icon: 'none' })
        await this.loadReports()
      } else if (
        error instanceof OfficerErrorReportError &&
        (error.code === 'forbidden' || error.code === 'unauthenticated')
      ) {
        this.handleLoadError(error)
      } else {
        wx.showToast({ title: error instanceof Error ? error.message : '操作失敗', icon: 'none' })
      }
    } finally {
      wx.hideLoading()
      if (current()) this.setData({ actionLoading: false })
    }
  },

  onRequestInfo() {
    return this.executeAction('requestInfo')
  },
  onAccept() {
    return this.executeAction('accept')
  },
  onReject() {
    return this.executeAction('reject')
  },
  onMarkFixed() {
    return this.executeAction('markFixed')
  },
})
