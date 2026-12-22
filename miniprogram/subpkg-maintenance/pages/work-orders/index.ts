import type {
  OfficerErrorReport,
  OfficerErrorReportStatus,
  OfficerErrorType,
  ReportSummary,
} from '../../../contracts/officer-error-report'
import {
  getOfficerErrorReportService,
  OfficerErrorReportError,
} from '../../../runtime/officer-error-report-service'
import { chooseReportImages, ReportEdit } from '../../../runtime/report-edit'
import { foreground, inVisit, markLocalOperation, type Visit } from '../../../runtime/foreground'
import { retryCloudInitialization } from '../../../runtime/shared-cloud-client'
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

interface ReportRow extends ReportSummary {
  readonly loaded: boolean
  readonly description: string
  readonly suggestedCorrection: string
  readonly officerName: string
  readonly statusLabel: string
  readonly errorTypeText: string
  readonly canSupplement: boolean
  readonly reviewReply: string
}

const presentReport = (
  report: OfficerErrorReport | ReportSummary,
  officerNames: ReadonlyMap<string, string>,
): ReportRow => ({
  ...report,
  officerName: officerNames.get(report.officerId) ?? report.officerId,
  statusLabel: STATUS_LABELS[report.status],
  errorTypeText: report.errorTypes.map((type) => TYPE_LABELS[type]).join('、'),
  loaded: 'description' in report,
  description: 'description' in report ? report.description : '',
  suggestedCorrection: 'suggestedCorrection' in report ? report.suggestedCorrection : '',
  canSupplement: 'description' in report && report.status === 'needsInfo',
  reviewReply: 'reviewReply' in report ? (report.reviewReply?.trim() ?? '') : '',
})

Page({
  lastVisit: undefined as Visit | undefined,
  disposed: false,
  edit: undefined as ReportEdit | undefined,
  supplementMarker: undefined as ReturnType<typeof markLocalOperation>,
  supplementVisit: undefined as Visit | undefined,
  base: undefined as { revision: number; updatedAt: string } | undefined,
  data: {
    rows: [] as ReportRow[],
    nextCursor: null as string | null,
    supplementNeedsReview: false,
    supplementIssue: '',
    supplementLatestReply: '',
    choosing: false,
    loading: false,
    loadError: '',
    adminReviewVisible: false,
    adminReviewCount: 0,
    checkingAdmin: false,
    supplementHidden: false,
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

  hidden: false,
  readEpoch: 0,
  currentRead(visit: Visit) {
    const epoch = this.readEpoch
    return () => !this.disposed && !this.hidden && epoch === this.readEpoch && inVisit(visit)
  },

  onHide() {
    // 頁面跳轉不一定觸發應用退到背景。讓原先的讀取與權限查詢失效，保留未送出的草稿。
    this.hidden = true
    this.readEpoch++
    this.reconnecting = false
  },

  onShow() {
    if (this.hidden) {
      this.hidden = false
      this.setData({
        loading: false,
        checkingAdmin: false,
        adminReviewVisible: false,
        adminReviewCount: 0,
      })
    }
    if (this.lastVisit && !inVisit(this.lastVisit)) {
      // 保留尚未送出的編輯，雲端確認仍可補充同一張工單後才再顯示。
      this.setData({
        rows: [],
        nextCursor: null,
        adminReviewVisible: false,
        adminReviewCount: 0,
        loading: false,
        checkingAdmin: false,
        supplementHidden: true,
        submittingSupplement: false,
      })
    }
    this.lastVisit = foreground()
    void this.loadReports()
    void this.checkAdminPermission()
  },

  onUnload() {
    this.disposed = true
    this.endEdit()
  },

  endEdit() {
    this.supplementMarker?.release()
    this.supplementMarker = undefined
    this.supplementVisit = undefined
    this.edit = undefined
    this.base = undefined
  },

  sameEditor() {
    return (
      !this.disposed &&
      !!this.edit &&
      !!this.supplementVisit &&
      (this.supplementMarker ? this.supplementMarker.matches() : inVisit(this.supplementVisit))
    )
  },

  async loadReports(more = false) {
    const visit = foreground()
    const current = this.currentRead(visit)
    if (!current() || this.data.loading || this.data.submittingSupplement) return
    this.lastVisit = visit
    this.setData({ loading: true, loadError: '' })
    try {
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      const service = getOfficerErrorReportService()
      const page =
        more && this.data.nextCursor
          ? await service.pageMine(this.data.nextCursor)
          : await service.pageMine()
      if (!current()) return
      const rows = more ? [...this.data.rows] : []
      const seen = new Set(rows.map((row) => row.reportId))
      for (const item of page.items)
        if (!seen.has(item.reportId)) {
          rows.push(presentReport(item, names))
          seen.add(item.reportId)
        }
      const editing = this.sameEditor() ? this.data.supplementReportId : ''
      if (!more) {
        const id = editing && (seen.has(editing) || page.nextCursor) ? editing : rows[0]?.reportId
        const index = rows.findIndex((r) => r.reportId === id)
        if (id && !rows[index]?.loaded) {
          const detail = await service.detail(id, false)
          if (!current()) return
          const row = presentReport(detail, names)
          if (index < 0) rows.unshift(row)
          else rows[index] = row
        }
      }
      const editingRow = rows.find((r) => r.reportId === editing)
      const show =
        !!editingRow?.canSupplement && this.sameEditor() && editing === this.data.supplementReportId
      this.setData({
        rows,
        nextCursor: page.nextCursor,
        supplementHidden: !!this.data.supplementReportId && !show,
        supplementNeedsReview:
          show &&
          (editingRow.revision !== this.base?.revision ||
            editingRow.updatedAt !== this.base?.updatedAt),
        supplementLatestReply: show ? editingRow.reviewReply : '',
      })
    } catch (error) {
      if (!current()) return
      this.setData({
        loadError:
          error instanceof OfficerErrorReportError ? error.message : '回報列表載入失敗，請重試',
      })
    } finally {
      if (current()) this.setData({ loading: false })
    }
  },

  async onLoadMore() {
    if (!this.data.nextCursor || this.data.loading) return
    await this.loadReports(true)
  },

  async onReadReport(event: WechatMiniprogram.BaseEvent) {
    const visit = foreground()
    const current = this.currentRead(visit)
    const id = String(event.currentTarget.dataset['id'] ?? '')
    if (
      !current() ||
      this.data.loading ||
      this.data.submittingSupplement ||
      !this.data.rows.some((row) => row.reportId === id)
    )
      return
    this.setData({ loading: true, loadError: '' })
    try {
      const detail = await getOfficerErrorReportService().detail(id, false)
      if (!current()) return
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      this.setData({
        rows: this.data.rows.map((row) =>
          row.reportId === id ? presentReport(detail, names) : row,
        ),
      })
    } catch {
      if (current()) this.setData({ loadError: '回報詳情載入失敗，請重試' })
    } finally {
      if (current()) this.setData({ loading: false })
    }
  },

  async checkAdminPermission() {
    if (this.data.checkingAdmin) return
    const visit = foreground()
    const current = this.currentRead(visit)
    if (!current()) return
    this.setData({ checkingAdmin: true })
    try {
      const count = await getOfficerErrorReportService().countPending()
      if (current()) this.setData({ adminReviewVisible: true, adminReviewCount: count })
    } catch {
      if (current()) this.setData({ adminReviewVisible: false, adminReviewCount: 0 })
    } finally {
      if (current()) this.setData({ checkingAdmin: false })
    }
  },

  reconnecting: false,
  async onRetry() {
    if (this.reconnecting || this.data.loading || this.disposed) return
    const visit = foreground()
    const current = this.currentRead(visit)
    if (!current() || (this.lastVisit && !inVisit(this.lastVisit))) return
    const epoch = this.readEpoch
    this.reconnecting = true
    try {
      await retryCloudInitialization()
    } catch {
      if (current()) this.setData({ loadError: '雲端連線尚未恢復，請核對網路後再試。' })
      return
    } finally {
      if (epoch === this.readEpoch) this.reconnecting = false
    }
    if (!current()) return
    // 權限查詢另有去重，不影響列表再次重試。
    void this.checkAdminPermission()
    await this.loadReports()
  },

  onNewReport() {
    wx.navigateTo({ url: '/pages/officer-editor/index' })
  },

  onAdminReview() {
    if (!this.data.adminReviewVisible) return
    wx.navigateTo({ url: '/subpkg-maintenance/pages/work-order-review/index' })
  },

  onOpenSupplement(event: WechatMiniprogram.BaseEvent) {
    if (
      this.disposed ||
      this.data.submittingSupplement ||
      this.data.loading ||
      !foreground().visible ||
      (this.lastVisit && !inVisit(this.lastVisit))
    )
      return
    const reportId = String(event.currentTarget.dataset['id'] ?? '')
    const row = this.data.rows.find((item) => item.reportId === reportId)
    if (!row?.canSupplement) return
    const identity = this.supplementMarker?.status()
    if (identity === 'unavailable') {
      this.setData({ loadError: '暫時無法核對補件草稿，請重試載入。' })
      return
    }
    if (
      reportId === this.data.supplementReportId &&
      this.edit &&
      (identity === 'same' || (!identity && this.supplementVisit && inVisit(this.supplementVisit)))
    ) {
      this.setData({
        supplementHidden: false,
        supplementLatestReply: row.reviewReply,
        supplementNeedsReview:
          this.base?.revision !== row.revision || this.base.updatedAt !== row.updatedAt,
      })
      return
    }
    this.endEdit()
    this.edit = new ReportEdit()
    this.supplementVisit = foreground()
    this.supplementMarker = markLocalOperation('report-supplement')
    this.base = { revision: row.revision, updatedAt: row.updatedAt }
    this.setData({
      choosing: false,
      supplementNeedsReview: false,
      supplementLatestReply: row.reviewReply,
      supplementIssue: '',
      supplementHidden: false,
      supplementReportId: reportId,
      supplementContentError: '',
      supplementSourceError: '',
      focusedSupplementField: '',
      supplementText: '',
      supplementSourceUrl: '',
      supplementTempPaths: [],
    })
  },

  onConfirmSupplementVersion() {
    const row = this.data.rows.find((item) => item.reportId === this.data.supplementReportId)
    if (
      !this.sameEditor() ||
      !row?.canSupplement ||
      this.data.loading ||
      this.data.supplementHidden ||
      this.data.submittingSupplement
    )
      return
    this.base = { revision: row.revision, updatedAt: row.updatedAt }
    this.setData({ supplementNeedsReview: false })
  },

  onCloseSupplement() {
    if (this.data.submittingSupplement) return
    this.endEdit()
    this.setData({
      supplementReportId: '',
      supplementTempPaths: [],
      focusedSupplementField: '',
      supplementText: '',
      supplementSourceUrl: '',
      supplementLatestReply: '',
      choosing: false,
    })
  },

  noop() {},

  editingVisible() {
    return (
      !!this.edit &&
      !this.disposed &&
      !this.data.submittingSupplement &&
      !this.data.supplementHidden &&
      !!this.lastVisit &&
      inVisit(this.lastVisit)
    )
  },

  onSupplementInput(event: WechatMiniprogram.Input) {
    if (!this.editingVisible()) return
    this.setData({ supplementText: event.detail.value, supplementContentError: '' })
  },

  onSupplementSourceInput(event: WechatMiniprogram.Input) {
    if (!this.editingVisible()) return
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
    const edit = this.edit
    if (
      !edit ||
      !this.sameEditor() ||
      this.data.supplementHidden ||
      this.data.submittingSupplement ||
      this.data.choosing
    )
      return
    const remaining = 3 - this.data.supplementTempPaths.length
    if (remaining <= 0) return
    const current = () => edit === this.edit && this.sameEditor() && !this.data.submittingSupplement
    this.setData({ choosing: true })
    try {
      const paths = await chooseReportImages(remaining, current)
      if (!current() || !paths.length) return
      this.setData({
        supplementContentError: '',
        supplementTempPaths: this.data.supplementTempPaths.concat(paths),
      })
    } finally {
      if (!this.disposed && this.edit === edit) this.setData({ choosing: false })
    }
  },

  onRemoveSupplementScreenshot(event: WechatMiniprogram.BaseEvent) {
    if (
      this.data.submittingSupplement ||
      this.data.choosing ||
      this.data.supplementHidden ||
      !this.sameEditor()
    )
      return
    const index = Number(event.currentTarget.dataset['index'])
    this.setData({
      supplementTempPaths: this.data.supplementTempPaths.filter(
        (_, itemIndex) => itemIndex !== index,
      ),
    })
  },

  async onSubmitSupplement() {
    const edit = this.edit
    if (
      !edit ||
      this.data.loading ||
      this.data.choosing ||
      this.data.submittingSupplement ||
      this.data.supplementHidden ||
      this.data.supplementNeedsReview ||
      !this.sameEditor()
    )
      return
    const visit = foreground()
    const active = () => !this.disposed && inVisit(visit) && this.edit === edit
    const currentEdit = () => active() && this.sameEditor()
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
    if (
      !current?.canSupplement ||
      this.base?.revision !== current.revision ||
      this.base?.updatedAt !== current.updatedAt
    )
      return

    this.setData({ submittingSupplement: true, focusedSupplementField: '', supplementIssue: '' })
    let submitted = false
    wx.showLoading({ title: '正在提交', mask: true })
    try {
      const service = getOfficerErrorReportService()
      const screenshotFileIds = await service.uploadScreenshots(
        [...this.data.supplementTempPaths],
        edit.uploads,
        currentEdit,
      )
      if (!currentEdit()) return
      const submission = {
        reportId: current.reportId,
        revision: current.revision,
        updatedAt: current.updatedAt,
        text,
        sourceUrl,
        screenshotFileIds,
      }
      submitted = true
      const updated = await service.appendSupplement({
        ...submission,
        operationId: edit.operationFor(submission),
      })
      if (!currentEdit()) return
      const names = new Map(getCatalog().map(({ id, name }) => [id, name]))
      this.setData({
        rows: this.data.rows.map((row) =>
          row.reportId === updated.reportId ? presentReport(updated, names) : row,
        ),
        submittingSupplement: false,
        supplementReportId: '',
        supplementLatestReply: '',
        supplementText: '',
        supplementSourceUrl: '',
        supplementTempPaths: [],
      })
      this.endEdit()
      wx.showToast({ title: '補充資料已提交', icon: 'success' })
    } catch (error) {
      if (!active()) return
      this.setData({
        supplementIssue: submitted
          ? '已保留補充內容，請核對回報進度後再試。'
          : '已保留圖文，請重試上傳。',
      })
      if (error instanceof OfficerErrorReportError && error.code === 'conflict') {
        this.setData({ submittingSupplement: false })
        await this.loadReports()
      }
      wx.showToast({
        title: error instanceof Error ? error.message : '提交失敗，請稍後再試',
        icon: 'none',
      })
    } finally {
      wx.hideLoading()
      if (active())
        this.setData({
          submittingSupplement: false,
          supplementHidden: !this.sameEditor() || this.data.supplementHidden,
        })
    }
  },
})
