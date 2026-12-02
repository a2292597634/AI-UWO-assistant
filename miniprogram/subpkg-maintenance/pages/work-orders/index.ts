import type {
  OfficerErrorReport,
  OfficerErrorReportStatus,
  OfficerErrorType,
} from '../../../contracts/officer-error-report'
import {
  getOfficerErrorReportService,
  OfficerErrorReportError,
} from '../../../runtime/officer-error-report-service'
import { getCatalog } from '../../../runtime/main-data-store'

const STATUS_LABELS: Readonly<Record<OfficerErrorReportStatus, string>> = {
  pending: '待確認',
  needsInfo: '需要補充',
  accepted: '已採納',
  fixed: '已修正',
  rejected: '不採納',
}

const TYPE_LABELS: Readonly<Record<OfficerErrorType, string>> = {
  basic: '基本資料',
  skill: '技能資料',
  skillLevel: '技能／解鎖等級',
  recruitment: '招募資訊',
  portrait: '頭像圖片',
  text: '文字錯誤',
  other: '其他',
}

interface ReportRow extends OfficerErrorReport {
  readonly officerName: string
  readonly statusLabel: string
  readonly errorTypeText: string
  readonly canSupplement: boolean
  readonly reviewReply: string
}

const presentReport = (
  report: OfficerErrorReport,
  officerNames: ReadonlyMap<string, string>,
): ReportRow => ({
  ...report,
  officerName: officerNames.get(report.officerId) ?? report.officerId,
  statusLabel: STATUS_LABELS[report.status],
  errorTypeText: report.errorTypes.map((type) => TYPE_LABELS[type]).join('、'),
  canSupplement: report.status === 'needsInfo',
  reviewReply: report.reviewReply?.trim() ?? '',
})

Page({
  data: {
    rows: [] as ReportRow[],
    loading: false,
    loadError: '',
    adminReviewVisible: false,
    adminReviewCount: 0,
    checkingAdmin: false,
    supplementReportId: '',
    supplementText: '',
    supplementSourceUrl: '',
    supplementTempPaths: [] as string[],
    supplementContentError: '',
    supplementSourceError: '',
    focusedSupplementField: '',
    submittingSupplement: false,
  },

  onLoad() {
    wx.setNavigationBarTitle({ title: '我的回報' })
  },

  onShow() {
    void this.loadReports()
    void this.checkAdminPermission()
  },

  async loadReports() {
    if (this.data.loading) return
    this.setData({ loading: true, loadError: '' })
    try {
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      const records = await getOfficerErrorReportService().listMine()
      this.setData({ rows: records.map((record) => presentReport(record, names)) })
    } catch (error) {
      this.setData({
        loadError:
          error instanceof OfficerErrorReportError ? error.message : '回報列表載入失敗，請重試',
      })
    } finally {
      this.setData({ loading: false })
    }
  },

  async checkAdminPermission() {
    if (this.data.checkingAdmin) return
    this.setData({ checkingAdmin: true })
    try {
      const records = await getOfficerErrorReportService().listAdmin('pending')
      this.setData({ adminReviewVisible: true, adminReviewCount: records.length })
    } catch {
      this.setData({ adminReviewVisible: false, adminReviewCount: 0 })
    } finally {
      this.setData({ checkingAdmin: false })
    }
  },

  onRetry() {
    void this.loadReports()
  },

  onNewReport() {
    wx.navigateTo({ url: '/pages/officer-editor/index' })
  },

  onAdminReview() {
    if (!this.data.adminReviewVisible) return
    wx.navigateTo({ url: '/subpkg-maintenance/pages/work-order-review/index' })
  },

  onOpenSupplement(event: WechatMiniprogram.BaseEvent) {
    if (this.data.submittingSupplement) return
    const reportId = String(event.currentTarget.dataset['id'] ?? '')
    const row = this.data.rows.find((item) => item.reportId === reportId)
    if (!row?.canSupplement) return
    this.setData({
      supplementReportId: reportId,
      supplementContentError: '',
      supplementSourceError: '',
      focusedSupplementField: '',
      supplementText: '',
      supplementSourceUrl: '',
      supplementTempPaths: [],
    })
  },

  onCloseSupplement() {
    if (this.data.submittingSupplement) return
    this.setData({ supplementReportId: '', supplementTempPaths: [], focusedSupplementField: '' })
  },

  noop() {},

  onSupplementInput(event: WechatMiniprogram.Input) {
    if (this.data.submittingSupplement) return
    this.setData({ supplementText: event.detail.value, supplementContentError: '' })
  },

  onSupplementSourceInput(event: WechatMiniprogram.Input) {
    if (this.data.submittingSupplement) return
    this.setData({
      supplementSourceUrl: event.detail.value,
      supplementSourceError: '',
      supplementContentError: '',
    })
  },

  onSupplementFieldBlur(event: WechatMiniprogram.BaseEvent) {
    if (this.data.focusedSupplementField === event.currentTarget.dataset['field']) {
      this.setData({ focusedSupplementField: '' })
    }
  },

  async onChooseSupplementScreenshots() {
    if (this.data.submittingSupplement) return
    const reportId = this.data.supplementReportId
    const remaining = 3 - this.data.supplementTempPaths.length
    if (remaining <= 0) return
    const result = await wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
    })
    if (
      !result.tempFiles.length ||
      this.data.submittingSupplement ||
      this.data.supplementReportId !== reportId
    )
      return
    this.setData({
      supplementContentError: '',
      supplementTempPaths: this.data.supplementTempPaths.concat(
        result.tempFiles.map(({ tempFilePath }) => tempFilePath),
      ),
    })
  },

  onRemoveSupplementScreenshot(event: WechatMiniprogram.BaseEvent) {
    if (this.data.submittingSupplement) return
    const index = Number(event.currentTarget.dataset['index'])
    this.setData({
      supplementTempPaths: this.data.supplementTempPaths.filter(
        (_, itemIndex) => itemIndex !== index,
      ),
    })
  },

  async onSubmitSupplement() {
    if (this.data.submittingSupplement) return
    const text = this.data.supplementText.trim()
    const sourceUrl = this.data.supplementSourceUrl.trim()
    const hasContent =
      text.length > 0 || sourceUrl.length > 0 || this.data.supplementTempPaths.length > 0
    if (!hasContent) {
      this.setData({
        supplementContentError: '請填寫補充內容、貼上來源網址或添加截圖。',
        focusedSupplementField: 'text',
      })
      return
    }
    // 與服務端的選填來源網址規則一致。
    if (sourceUrl && !/^https?:\/\/\S+$/i.test(sourceUrl)) {
      this.setData({
        supplementSourceError: '請貼上使用 HTTP 或 HTTPS 的完整網址。',
        focusedSupplementField: 'sourceUrl',
      })
      return
    }
    const current = this.data.rows.find(({ reportId }) => reportId === this.data.supplementReportId)
    if (!current?.canSupplement) return

    this.setData({ submittingSupplement: true, focusedSupplementField: '' })
    wx.showLoading({ title: '正在提交', mask: true })
    try {
      const service = getOfficerErrorReportService()
      const screenshotFileIds = await service.uploadScreenshots(this.data.supplementTempPaths)
      const updated = await service.appendSupplement({
        reportId: current.reportId,
        revision: current.revision,
        updatedAt: current.updatedAt,
        text,
        sourceUrl,
        screenshotFileIds,
      })
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      this.setData({
        rows: this.data.rows.map((row) =>
          row.reportId === updated.reportId ? presentReport(updated, names) : row,
        ),
        supplementReportId: '',
        supplementText: '',
        supplementSourceUrl: '',
        supplementTempPaths: [],
      })
      wx.showToast({ title: '補充資料已提交', icon: 'success' })
    } catch (error) {
      wx.showToast({
        title: error instanceof Error ? error.message : '提交失敗，請稍後再試',
        icon: 'none',
      })
    } finally {
      wx.hideLoading()
      this.setData({ submittingSupplement: false })
    }
  },
})
