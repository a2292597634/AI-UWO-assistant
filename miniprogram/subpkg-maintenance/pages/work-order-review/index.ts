import type {
  OfficerErrorReport,
  OfficerErrorReportStatus,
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

interface AdminReport extends OfficerErrorReport {
  readonly officerName: string
  readonly statusLabel: string
  readonly evidence: readonly ErrorReportEvidence[]
}

const present = (report: OfficerErrorReport, names: ReadonlyMap<string, string>): AdminReport => ({
  ...report,
  officerName: names.get(report.officerId) ?? report.officerId,
  statusLabel: STATUS_LABELS[report.status],
  evidence: buildErrorReportEvidence(report),
})

Page({
  lastVisit: undefined as Visit | undefined,
  disposed: false,
  editorMarker: undefined as ReturnType<typeof markLocalOperation>,
  heldReply: undefined as
    { id: string; revision: number; updatedAt: string; reply: string; dataset: string } | undefined,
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
    selectedReportId: '',
    reviewReply: '',
    datasetVersion: '',
    reviewReplyError: '',
    datasetVersionError: '',
    focusedField: '',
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

  onShow() {
    if (!this.lastVisit || inVisit(this.lastVisit)) return
    const selected = this.selectedReport()
    if (
      selected &&
      !this.data.actionLoading &&
      (this.data.reviewReply !== (selected.reviewReply ?? '') ||
        this.data.datasetVersion !== (selected.fixedDatasetVersion ?? ''))
    ) {
      this.heldReply = {
        id: selected.reportId,
        revision: selected.revision,
        updatedAt: selected.updatedAt,
        reply: this.data.reviewReply,
        dataset: this.data.datasetVersion,
      }
    }
    this.setData({
      reports: [],
      selectedReportId: '',
      reviewReply: '',
      datasetVersion: '',
      actionLoading: false,
      evidenceImageErrors: {},
    })
    void this.loadReports()
  },
  async loadReports() {
    const visit = foreground()
    this.lastVisit = visit
    const requestedStatus = this.data.activeStatus
    const requestVersion = ++this.listRequestVersion
    const isCurrent = () =>
      !this.disposed &&
      inVisit(visit) &&
      requestVersion === this.listRequestVersion &&
      requestedStatus === this.data.activeStatus
    this.setData({ loading: true, loadError: '', reviewForbidden: false })
    try {
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      const records = await getOfficerErrorReportService().listAdmin(requestedStatus)
      if (!isCurrent()) return
      const reports = records.map((record) => present(record, names))
      let selectedReportId = reports.some(({ reportId }) => reportId === this.data.selectedReportId)
        ? this.data.selectedReportId
        : ''
      const draft = this.heldReply
      const canRestore =
        draft &&
        this.editorMarker?.matches() &&
        reports.some(
          (row) =>
            row.reportId === draft.id &&
            row.revision === draft.revision &&
            row.updatedAt === draft.updatedAt,
        )
      if (draft && canRestore) {
        selectedReportId = draft.id
        this.heldReply = undefined
      } else if (draft) {
        wx.showToast?.({ title: '原回報或身分未核實，暫不恢復編輯', icon: 'none' })
      }
      this.setData({
        reports,
        selectedReportId,
        ...(draft && canRestore ? { reviewReply: draft.reply, datasetVersion: draft.dataset } : {}),
        ...(selectedReportId
          ? {}
          : { reviewReplyError: '', datasetVersionError: '', focusedField: '' }),
      })
    } catch (error) {
      if (!isCurrent()) return
      const reviewForbidden = error instanceof OfficerErrorReportError && error.code === 'forbidden'
      this.setData({
        loadError: error instanceof Error ? error.message : '審核列表載入失敗，請重試',
        reviewForbidden,
        ...(reviewForbidden && {
          reports: [],
          selectedReportId: '',
          reviewReply: '',
          datasetVersion: '',
          evidenceImageErrors: {},
        }),
      })
    } finally {
      if (isCurrent()) this.setData({ loading: false })
    }
  },

  onUnload() {
    this.disposed = true
    this.editorMarker?.release()
    this.heldReply = undefined
    this.listRequestVersion += 1
  },

  onStatusTap(event: WechatMiniprogram.BaseEvent) {
    const status = String(event.currentTarget.dataset['status']) as OfficerErrorReportStatus
    if (!Object.prototype.hasOwnProperty.call(STATUS_LABELS, status)) return
    this.setData({
      activeStatus: status,
      reviewReplyError: '',
      datasetVersionError: '',
      focusedField: '',
      reports: [],
      evidenceImageErrors: {},
      selectedReportId: '',
      reviewReply: '',
      datasetVersion: '',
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

  onPreviewEvidence(event: WechatMiniprogram.BaseEvent) {
    const reportId = String(event.currentTarget.dataset['reportId'] ?? '')
    const fileId = String(event.currentTarget.dataset['fileId'] ?? '')
    const report = this.data.reports.find((item) => item.reportId === reportId)
    if (!report) return
    const urls = [...new Set(report.evidence.flatMap((item) => [...item.screenshotFileIds]))]
    if (!urls.includes(fileId)) return
    wx.previewImage({
      current: fileId,
      urls,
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

  onSelectReport(event: WechatMiniprogram.BaseEvent) {
    const reportId = String(event.currentTarget.dataset['id'] ?? '')
    const report = this.data.reports.find((item) => item.reportId === reportId)
    if (!report) return
    this.heldReply = undefined
    this.editorMarker?.release()
    this.editorMarker = markLocalOperation('report-edit')
    this.setData({
      selectedReportId: reportId,
      reviewReplyError: '',
      datasetVersionError: '',
      focusedField: '',
      reviewReply: report.reviewReply ?? '',
      datasetVersion: report.fixedDatasetVersion ?? '',
    })
  },

  onReviewReplyInput(event: WechatMiniprogram.Input) {
    this.setData({ reviewReply: event.detail.value, reviewReplyError: '' })
  },

  onDatasetVersionInput(event: WechatMiniprogram.Input) {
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
    if (this.data.actionLoading) return
    const visit = foreground()
    const current = () => !this.disposed && inVisit(visit)
    const report = this.selectedReport()
    if (!report) return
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
      this.setData({ reports, selectedReportId: '', reviewReply: '', datasetVersion: '' })
      wx.showToast({ title: '處理完成', icon: 'success' })
    } catch (error) {
      if (!current()) return
      if (error instanceof OfficerErrorReportError && error.code === 'conflict') {
        wx.showToast({ title: '回報已更新，正在重新載入', icon: 'none' })
        await this.loadReports()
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
