import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const service = vi.hoisted(() => ({
  listAdmin: vi.fn(),
  pageAdmin: vi.fn(),
  detail: vi.fn(),
  requestInfo: vi.fn(),
  accept: vi.fn(),
  reject: vi.fn(),
  markFixed: vi.fn(),
}))
vi.mock('../../miniprogram/runtime/officer-error-report-service', async (original) => ({
  ...(await original<object>()),
  getOfficerErrorReportService: () => service,
}))
vi.mock('../../miniprogram/runtime/main-data-store', () => ({
  getCatalog: () => [{ id: 'officer_1', name: '測試航海士' }],
}))

interface TestPage {
  data: {
    activeStatus: string
    reports: Array<{
      reportId: string
      status: string
      statusLabel: string
      evidence: Array<{
        text: string
        sourceUrl: string
        screenshotFileIds: string[]
        isOriginal: boolean
      }>
    }>
    selectedReportId: string
    nextCursor: string | null
    comparison: { latestReply: string; latestRevision: number; originalRevision: number } | null
    reviewReply: string
    datasetVersion: string
    loading: boolean
    actionLoading: boolean
    loadError: string
    reviewForbidden: boolean
    evidenceImageErrors: Record<string, boolean>
  }
  setData(update: Record<string, unknown>): void
  loadReports(): Promise<void>
  onLoadMore(): Promise<void>
  onConfirmMerge(): void
  onReturnToMyReports(): void
  onStatusTap(event: WechatMiniprogram.BaseEvent): void
  onUnload(): void
  onPreviewEvidence(event: WechatMiniprogram.BaseEvent): void
  onEvidenceImageError(event: WechatMiniprogram.BaseEvent): void
  onSelectReport(event: WechatMiniprogram.BaseEvent): void
  onReviewReplyInput(event: WechatMiniprogram.Input): void
  onDatasetVersionInput(event: WechatMiniprogram.Input): void
  onRequestInfo(): Promise<void>
  onAccept(): Promise<void>
  onReject(): Promise<void>
  onMarkFixed(): Promise<void>
}

const report = (status = 'pending') => ({
  reportId: 'report_1',
  officerId: 'officer_1',
  errorTypes: ['skill'],
  description: '技能資料有誤',
  suggestedCorrection: '應改為正確技能',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
  status,
  reviewReply: null,
  fixedDatasetVersion: null,
  supplements: [],
  history: [],
  revision: 1,
  createdAt: 'created',
  updatedAt: 't1',
})

const loadPage = async (): Promise<TestPage> => {
  let page: TestPage | undefined
  vi.stubGlobal('wx', {
    setNavigationBarTitle: vi.fn(),
    showToast: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
    previewImage: vi.fn(),
    navigateBack: vi.fn(),
    redirectTo: vi.fn(),
  })
  vi.stubGlobal('Page', (definition: TestPage) => {
    page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(update) {
        Object.assign(this.data, update)
      },
    }
  })
  await import('../../miniprogram/subpkg-maintenance/pages/work-order-review/index')
  return page!
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  service.listAdmin.mockResolvedValue([report()])
  service.pageAdmin.mockImplementation(async (status) => ({
    items: await service.listAdmin(status),
    nextCursor: null,
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('管理員錯誤回報審核', () => {
  it('標記暫時讀不到時遮蔽但保留草稿，恢復可讀後重選同單取回', async () => {
    const page = (await loadPage()) as TestPage & { onShow(): void }
    let hide!: () => void, show!: () => void
    const area = new Map<string, string>()
    let blank = false
    Object.assign(wx, {
      getStorageSync: (k: string) => (blank ? '' : area.get(k)),
      getStorageInfoSync: () => ({ keys: [...area.keys()] }),
      setStorageSync: (k: string, v: string) => area.set(k, v),
      removeStorageSync: (k: string) => area.delete(k),
      onAppHide: (cb: () => void) => {
        hide = cb
      },
      onAppShow: (cb: () => void) => {
        show = cb
      },
    })
    await page.loadReports()
    page.onSelectReport(pick())
    page.onReviewReplyInput(type('保留草稿'))
    hide()
    blank = true
    show()
    page.onShow()
    await vi.waitFor(() => expect(page.data.loading).toBe(false))
    expect(page.data.reviewReply).toBe('')
    blank = false
    await page.loadReports()
    await page.onSelectReport(pick())
    expect(page.data.reviewReply).toBe('保留草稿')
    blank = true
    page.onReviewReplyInput(type('最新編輯'))
    page.onDatasetVersionInput(type('資料版本'))
    await page.onRequestInfo()
    expect(service.requestInfo).not.toHaveBeenCalled()
    blank = false
    service.requestInfo.mockResolvedValue({ ...report('needsInfo'), revision: 2 })
    await page.onRequestInfo()
    expect(service.requestInfo).toHaveBeenCalledWith(expect.objectContaining({ reply: '最新編輯' }))
    page.onUnload()
    expect(area.size).toBe(0)
  })
  const pick = (id = 'report_1') => ({ currentTarget: { dataset: { id } } }) as never
  const type = (value: string) => ({ detail: { value } }) as never
  it('兩人同時要求補件，第二次直接點擊不能覆蓋新回覆，核對合併後用最新版本', async () => {
    const { OfficerErrorReportError } =
      await import('../../miniprogram/runtime/officer-error-report-service')
    const current = { ...report('needsInfo'), reviewReply: '原文' }
    const latest = { ...current, revision: 2, updatedAt: 't2', reviewReply: '乙已回覆' }
    service.listAdmin.mockResolvedValueOnce([current]).mockResolvedValue([latest])
    service.detail.mockResolvedValue(latest)
    const page = await loadPage()
    page.setData({ activeStatus: 'needsInfo' })
    await page.loadReports()
    page.onSelectReport(pick())
    page.onReviewReplyInput(type('甲的草稿'))
    service.requestInfo
      .mockRejectedValueOnce(new OfficerErrorReportError('conflict', '已更新'))
      .mockResolvedValue({ ...latest, revision: 3 })
    await page.onRequestInfo()
    await page.onRequestInfo()
    await page.onAccept()
    expect(service.requestInfo).toHaveBeenCalledTimes(1)
    expect(service.accept).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({
      reviewReply: '甲的草稿',
      comparison: { originalRevision: 1, latestRevision: 2, latestReply: '乙已回覆' },
    })
    page.onSelectReport(pick())
    page.onReviewReplyInput(type('甲乙已合併'))
    await page.onRequestInfo()
    expect(service.requestInfo).toHaveBeenCalledTimes(1)
    page.onConfirmMerge()
    await page.onRequestInfo()
    expect(service.requestInfo).toHaveBeenLastCalledWith({
      reportId: 'report_1',
      revision: 2,
      updatedAt: 't2',
      reply: '甲乙已合併',
    })
    expect(page.data.selectedReportId).toBe('')
    expect(page.data.comparison).toBeNull()
  })

  it('切換工單或展開另一頁後仍保留各自的草稿與原版本，不會將舊稿套到新內容', async () => {
    const page = await loadPage()
    const a = report(),
      b = { ...report(), reportId: 'report_2', reviewReply: '乙的回覆' }
    service.pageAdmin
      .mockResolvedValueOnce({ items: [a], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [b], nextCursor: null })
    await page.loadReports()
    page.onSelectReport(pick())
    page.onReviewReplyInput(type('甲稿'))
    await page.onLoadMore()
    expect(service.pageAdmin).toHaveBeenLastCalledWith('pending', 'next')
    expect(page.data.reports).toHaveLength(2)
    page.onSelectReport(pick('report_2'))
    expect(page.data.reviewReply).toBe('乙的回覆')
    page.onReviewReplyInput(type('乙稿'))
    page.onSelectReport(pick())
    expect(page.data.reviewReply).toBe('甲稿')
    page.onSelectReport(pick('report_2'))
    expect(page.data.reviewReply).toBe('乙稿')
    service.pageAdmin.mockResolvedValueOnce({
      items: [{ ...b, revision: 3, updatedAt: 't2', reviewReply: '新版' }],
      nextCursor: null,
    })
    await page.loadReports()
    expect(page.data).toMatchObject({
      reviewReply: '乙稿',
      comparison: { latestReply: '新版', originalRevision: 1, latestRevision: 3 },
    })
    await page.onReject()
    expect(service.reject).not.toHaveBeenCalled()
  })

  it('只讀首筆與點選項的證據，失權時立即收起，未取得最新詳情時不能處理', async () => {
    const { OfficerErrorReportError } =
      await import('../../miniprogram/runtime/officer-error-report-service')
    const first = report()
    const second = { ...first, reportId: 'r2' }
    const summary = ({
      reportId,
      status,
      revision,
      updatedAt,
      officerId,
      errorTypes,
      createdAt,
    }: typeof first) => ({
      reportId,
      status,
      revision,
      updatedAt,
      officerId,
      errorTypes,
      createdAt,
    })
    service.pageAdmin.mockResolvedValueOnce({
      items: [summary(first), summary(second)],
      nextCursor: null,
    })
    service.detail
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new OfficerErrorReportError('forbidden', '權限失效'))
    const page = await loadPage()
    await page.loadReports()
    expect(service.detail).toHaveBeenCalledExactlyOnceWith('report_1', true)
    expect(page.data.reports[0]?.evidence).toHaveLength(1)
    await page.onSelectReport(pick('r2'))
    expect(page.data).toMatchObject({ reports: [], reviewForbidden: true, selectedReportId: '' })
    await page.onAccept()
    expect(service.accept).not.toHaveBeenCalled()
  })
  it('失去審核權限時收起審核資料，其他載入錯誤保留重試', async () => {
    const page = await loadPage()
    const { OfficerErrorReportError } =
      await import('../../miniprogram/runtime/officer-error-report-service')
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    service.listAdmin.mockRejectedValueOnce(
      new OfficerErrorReportError('forbidden', '只有白名單管理員可以執行此操作'),
    )
    await page.loadReports()
    expect(page.data).toMatchObject({
      reviewForbidden: true,
      reports: [],
      selectedReportId: '',
      loadError: '只有白名單管理員可以執行此操作',
    })
    service.listAdmin.mockRejectedValueOnce(new OfficerErrorReportError('network', '請稍後再試'))
    await page.loadReports()
    expect(page.data).toMatchObject({ reviewForbidden: false, loadError: '請稍後再試' })
  })

  it('返回既有的我的回報頁；從獨立入口進入時替換審核頁', async () => {
    const page = await loadPage()
    const mine = 'subpkg-maintenance/pages/work-orders/index'
    const review = 'subpkg-maintenance/pages/work-order-review/index'
    vi.stubGlobal('getCurrentPages', () => [{ route: mine }, { route: review }])
    page.onReturnToMyReports()
    expect(wx.navigateBack).toHaveBeenCalledWith({ delta: 1 })
    expect(wx.redirectTo).not.toHaveBeenCalled()
    vi.stubGlobal('getCurrentPages', () => [{ route: review }])
    page.onReturnToMyReports()
    expect(wx.redirectTo).toHaveBeenCalledWith({ url: '/' + mine })
  })

  it('原始與每次補充的每張圖片可預覽，非目前報告附件遭拒絕', async () => {
    const original = {
      ...report(),
      screenshotFileIds: ['cloud://original'],
      supplement: '原始补充',
      supplements: [
        {
          text: '補充一',
          sourceUrl: '',
          screenshotFileIds: ['cloud://one', 'cloud://two'],
          createdAt: 't2',
        },
        {
          text: '',
          sourceUrl: 'https://example.invalid/link',
          screenshotFileIds: ['cloud://three'],
          createdAt: 't3',
        },
      ],
    }
    const snapshot = structuredClone(original)
    service.listAdmin.mockResolvedValue([original])
    const page = await loadPage()
    await page.loadReports()
    expect(page.data.reports[0]?.evidence).toMatchObject([
      {
        text: '技能資料有誤\n\n原始补充',
        screenshotFileIds: ['cloud://original'],
        isOriginal: true,
      },
      { text: '補充一', screenshotFileIds: ['cloud://one', 'cloud://two'], isOriginal: false },
      {
        text: '',
        sourceUrl: 'https://example.invalid/link',
        screenshotFileIds: ['cloud://three'],
        isOriginal: false,
      },
    ])
    const urls = ['cloud://original', 'cloud://one', 'cloud://two', 'cloud://three']
    for (const fileId of urls) {
      page.onPreviewEvidence({
        currentTarget: { dataset: { reportId: 'report_1', fileId } },
      } as never)
      expect(wx.previewImage).toHaveBeenLastCalledWith(
        expect.objectContaining({ current: fileId, urls }),
      )
    }
    page.onPreviewEvidence({
      currentTarget: { dataset: { reportId: 'report_1', fileId: 'cloud://foreign' } },
    } as never)
    page.onPreviewEvidence({
      currentTarget: { dataset: { reportId: 'foreign', fileId: urls[0] } },
    } as never)
    expect(wx.previewImage).toHaveBeenCalledTimes(4)
    const options = vi.mocked(wx.previewImage).mock.calls[0]?.[0]
    options?.fail?.({ errMsg: '圖片無法開啟' })
    expect(wx.showToast).toHaveBeenCalledWith({ title: '圖片預覽失敗，請稍後再試', icon: 'none' })
    page.onEvidenceImageError({ currentTarget: { dataset: { fileId: urls[0] } } } as never)
    expect(page.data.evidenceImageErrors[urls[0]!]).toBe(true)
    page.onStatusTap({ currentTarget: { dataset: { status: 'fixed' } } } as never)
    page.onPreviewEvidence({
      currentTarget: { dataset: { reportId: 'report_1', fileId: urls[0] } },
    } as never)
    expect(wx.previewImage).toHaveBeenCalledTimes(4)
    expect(original).toEqual(snapshot)
  })
  it('重選和預覽重新驗權換短鏈，保留草稿，拒絕版本變動或切單後的晚回執', async () => {
    const signed = (n: number) => ({
      ...report(),
      screenshotFileIds: ['https://example.invalid/' + n],
    })
    service.listAdmin.mockResolvedValue([signed(0), { ...report(), reportId: 'report_2' }])
    service.detail
      .mockResolvedValueOnce(signed(1))
      .mockResolvedValueOnce(signed(2))
      .mockResolvedValueOnce(signed(3))
    const page = await loadPage()
    await page.loadReports()
    await page.onSelectReport(pick())
    page.onReviewReplyInput(type('甲稿'))
    await page.onSelectReport(pick())
    expect(page.data.reviewReply).toBe('甲稿')
    const preview = (n: number) =>
      page.onPreviewEvidence({
        currentTarget: {
          dataset: { reportId: 'report_1', fileId: 'https://example.invalid/' + n },
        },
      } as never)
    await preview(2)
    expect(wx.previewImage).toHaveBeenCalledWith(
      expect.objectContaining({ current: 'https://example.invalid/3' }),
    )
    expect(page.data).toMatchObject({ selectedReportId: 'report_1', reviewReply: '甲稿' })
    service.detail.mockResolvedValueOnce({ ...signed(4), revision: 2 })
    await preview(3)
    expect(wx.previewImage).toHaveBeenCalledTimes(1)
    expect(page.data).toMatchObject({ selectedReportId: 'report_1', reviewReply: '甲稿' })
    let resolve!: (value: unknown) => void
    service.detail.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      }),
    )
    const pending = preview(3)
    await page.onSelectReport(pick('report_2'))
    resolve(signed(5))
    await pending
    expect(wx.previewImage).toHaveBeenCalledTimes(1)
    expect(page.data.selectedReportId).toBe('report_2')
    expect(service.detail).toHaveBeenCalledTimes(5)
  })
  it('短鏈重選遇網路失敗保留原編輯，預覽撤權清掉全部資料', async () => {
    const signed = { ...report(), screenshotFileIds: ['https://example.invalid/old'] }
    service.listAdmin.mockResolvedValue([signed])
    const page = await loadPage()
    const { OfficerErrorReportError } =
      await import('../../miniprogram/runtime/officer-error-report-service')
    service.detail
      .mockResolvedValueOnce(signed)
      .mockRejectedValueOnce(new OfficerErrorReportError('network', '暫時失敗'))
      .mockRejectedValueOnce(new OfficerErrorReportError('forbidden', '權限失效'))
    await page.loadReports()
    await page.onSelectReport(pick())
    page.onReviewReplyInput(type('甲稿'))
    await page.onSelectReport(pick())
    expect(page.data).toMatchObject({ selectedReportId: 'report_1', reviewReply: '甲稿' })
    await page.onPreviewEvidence({
      currentTarget: { dataset: { reportId: 'report_1', fileId: signed.screenshotFileIds[0] } },
    } as never)
    expect(page.data).toMatchObject({
      reports: [],
      reviewForbidden: true,
      selectedReportId: '',
      reviewReply: '',
    })
    expect(wx.previewImage).not.toHaveBeenCalled()
  })
  const deferred = () => {
    let resolve!: (value: ReturnType<typeof report>[]) => void
    let reject!: (reason: Error) => void
    const promise = new Promise<ReturnType<typeof report>[]>((yes, no) => {
      resolve = yes
      reject = no
    })
    return { promise, resolve, reject }
  }
  const selectStatus = (page: TestPage, status: string) =>
    page.onStatusTap({ currentTarget: { dataset: { status } } } as never)

  it.each(['records', 'empty', 'error'])(
    '舊 pending 的 %s 回覆不得覆蓋最新 accepted',
    async (kind) => {
      const page = await loadPage()
      const pending = deferred()
      const accepted = deferred()
      service.listAdmin.mockReturnValueOnce(pending.promise).mockReturnValueOnce(accepted.promise)
      const old = page.loadReports()
      selectStatus(page, 'accepted')
      accepted.resolve([report('accepted')])
      await accepted.promise
      await Promise.resolve()
      if (kind === 'error') pending.reject(new Error('舊錯誤'))
      else pending.resolve(kind === 'empty' ? [] : [report()])
      await old
      expect(page.data.reports.map((item) => item.status)).toEqual(['accepted'])
      expect(page.data.loadError).toBe('')
      expect(page.data.loading).toBe(false)
    },
  )

  it('切換立即清列表與選擇，舊 finally 不清最新 loading，最新錯誤可重試', async () => {
    const page = await loadPage()
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    const old = deferred()
    const latest = deferred()
    service.listAdmin.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const first = page.loadReports()
    selectStatus(page, 'accepted')
    expect(page.data.reports).toEqual([])
    expect(page.data.selectedReportId).toBe('')
    old.resolve([])
    await first
    expect(page.data.loading).toBe(true)
    latest.reject(new Error('最新載入失敗'))
    await latest.promise.catch(() => {})
    await Promise.resolve()
    expect(page.data.loadError).toBe('最新載入失敗')
    service.listAdmin.mockResolvedValueOnce([report('accepted')])
    await page.loadReports()
    expect(page.data.reports[0]?.status).toBe('accepted')
    expect(page.data.loadError).toBe('')
  })

  it('切回同一狀態仍只採用最後請求且卸載後不更新任何資料', async () => {
    const page = await loadPage()
    const first = deferred()
    const second = deferred()
    service.listAdmin.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const request = page.loadReports()
    selectStatus(page, 'pending')
    first.resolve([report()])
    await request
    expect(page.data.reports).toEqual([])
    expect(page.data.loading).toBe(true)
    page.onUnload()
    const snapshot = structuredClone(page.data)
    second.reject(new Error('卸載後錯誤'))
    await second.promise.catch(() => {})
    await Promise.resolve()
    expect(page.data).toEqual(snapshot)
  })
  it('顯示各狀態篩選、原始回報與只處理不直接修改資料的提示', () => {
    const wxml = readFileSync(
      resolve(__dirname, '../../miniprogram/subpkg-maintenance/pages/work-order-review/index.wxml'),
      'utf8',
    )
    const ts = readFileSync(
      resolve(__dirname, '../../miniprogram/subpkg-maintenance/pages/work-order-review/index.ts'),
      'utf8',
    )
    expect(ts).toContain("pending: '待確認'")
    expect(ts).toContain("needsInfo: '需要補充'")
    expect(ts).toContain("accepted: '已採納'")
    expect(ts).toContain("fixed: '已修正'")
    expect(ts).toContain("rejected: '不採納'")
    expect(wxml).toContain('不會直接修改正式名鑑資料')
    expect(wxml).toContain('錯誤說明')
    expect(wxml).toContain('建議的正確內容')
    expect(wxml).toMatch(
      /wx:if="{{reviewForbidden}}"[^>]*bindtap="onReturnToMyReports">返回我的回報/,
    )
    expect(wxml).toMatch(/wx:elif="{{loadError}}"[^>]*bindtap="onRetry">重試載入/)
  })

  it('預設載入待確認並按服務端順序顯示', async () => {
    const page = await loadPage()
    await page.loadReports()
    expect(service.listAdmin).toHaveBeenCalledWith('pending')
    expect(page.data.reports[0]).toMatchObject({
      reportId: 'report_1',
      statusLabel: '待確認',
    })
  })

  it('要求補充與不採納都必填理由', async () => {
    const page = await loadPage()
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    await page.onRequestInfo()
    await page.onReject()
    expect(service.requestInfo).not.toHaveBeenCalled()
    expect(service.reject).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({ reviewReplyError: '請填寫不採納的原因。' })
    page.onReviewReplyInput({ detail: { value: '請補上來源畫面' } } as never)
    expect(page.data).toMatchObject({ reviewReplyError: '' })
    service.requestInfo.mockResolvedValue(report('needsInfo'))
    await page.onRequestInfo()
    expect(service.requestInfo).toHaveBeenCalledWith(
      expect.objectContaining({ reply: '請補上來源畫面', revision: 1, updatedAt: 't1' }),
    )
  })

  it('需要補充的回報再次要求補充保留完整證據並刷新版本', async () => {
    const previous = {
      ...report('needsInfo'),
      revision: 2,
      supplement: '原始補充',
      supplements: [
        { text: '補充內容', sourceUrl: '', screenshotFileIds: ['cloud://proof'], createdAt: 't1' },
      ],
    }
    service.listAdmin.mockResolvedValue([previous])
    const page = await loadPage()
    page.setData({ activeStatus: 'needsInfo' })
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    page.onReviewReplyInput({ detail: { value: '請補完整截圖' } } as never)
    service.requestInfo.mockResolvedValue({
      ...previous,
      reviewReply: '請補完整截圖',
      revision: 3,
      updatedAt: 't2',
    })
    await page.onRequestInfo()
    expect(service.requestInfo).toHaveBeenCalledWith({
      reportId: 'report_1',
      revision: 2,
      updatedAt: 't1',
      reply: '請補完整截圖',
    })
    expect(page.data.reports[0]).toMatchObject({
      status: 'needsInfo',
      revision: 3,
      updatedAt: 't2',
      evidence: [
        { text: '技能資料有誤\n\n原始補充' },
        { text: '補充內容', screenshotFileIds: ['cloud://proof'] },
      ],
    })
    expect(page.data.actionLoading).toBe(false)
    expect(page.data.selectedReportId).toBe('')
  })

  it('已修正必填資料版本，操作期間禁止重複提交', async () => {
    const page = await loadPage()
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    await page.onMarkFixed()
    expect(service.markFixed).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({ datasetVersionError: '請輸入包含這次修正的資料版本。' })
    page.onDatasetVersionInput({ detail: { value: '2026-09-13' } } as never)
    expect(page.data).toMatchObject({ datasetVersionError: '' })
    let resolveAction: ((value: unknown) => void) | undefined
    service.markFixed.mockReturnValue(new Promise((resolve) => (resolveAction = resolve)))
    const action = page.onMarkFixed()
    const duplicate = page.onMarkFixed()
    expect(service.markFixed).toHaveBeenCalledOnce()
    resolveAction?.(report('fixed'))
    await Promise.all([action, duplicate])
  })

  it('版本衝突時重新載入当前狀態', async () => {
    const { OfficerErrorReportError } =
      await import('../../miniprogram/runtime/officer-error-report-service')
    const page = await loadPage()
    await page.loadReports()
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    page.onReviewReplyInput({ detail: { value: '確認採納' } } as never)
    service.accept.mockRejectedValue(new OfficerErrorReportError('conflict', '回報已更新'))
    await page.onAccept()
    expect(service.listAdmin).toHaveBeenCalledTimes(2)
    expect(page.data.actionLoading).toBe(false)
  })
})

it('審核頁重新進前台，先遮蔽資料再核查管理權，不能沿用上次清單', async () => {
  const page = (await loadPage()) as TestPage & { onLoad(): void; onShow(): void }
  let hide = () => {},
    show = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: (cb: () => void) => {
      show = cb
    },
  })
  service.listAdmin.mockResolvedValueOnce([report()]).mockRejectedValueOnce(new Error('沒有管理權'))
  page.onLoad()
  page.onShow()
  await vi.waitFor(() => expect(page.data.reports).toHaveLength(1))
  expect(service.listAdmin).toHaveBeenCalledTimes(1)
  hide()
  show()
  page.onShow()
  expect(page.data.reports).toHaveLength(0)
  await vi.waitFor(() => expect(page.data.loadError).toBeTruthy())
  expect(service.listAdmin).toHaveBeenCalledTimes(2)
  page.onUnload()
})

it.each(['原使用者', '資料已更新', '切換儲存區'])(
  '管理員重新驗權，%s 時只恢復同一份同版本的未提交編輯',
  async (mode) => {
    const page = (await loadPage()) as TestPage & { onLoad(): void; onShow(): void }
    let hide = () => {},
      show = () => {},
      space = new Map<string, unknown>()
    Object.assign(wx, {
      onAppHide: (cb: () => void) => {
        hide = cb
      },
      onAppShow: (cb: () => void) => {
        show = cb
      },
      getStorageSync: (k: string) => space.get(k),
      setStorageSync: (k: string, v: unknown) => space.set(k, v),
      removeStorageSync: (k: string) => space.delete(k),
    })
    service.listAdmin
      .mockResolvedValueOnce([report()])
      .mockResolvedValueOnce([{ ...report(), revision: mode === '資料已更新' ? 2 : 1 }])
    page.onLoad()
    page.onShow()
    await vi.waitFor(() => expect(page.data.reports).toHaveLength(1))
    page.onSelectReport({ currentTarget: { dataset: { id: 'report_1' } } } as never)
    page.onReviewReplyInput({ detail: { value: '尚未送出' } } as never)
    page.onDatasetVersionInput({ detail: { value: 'v3' } } as never)
    hide()
    if (mode === '切換儲存區') space = new Map()
    show()
    page.onShow()
    expect(page.data.reviewReply).toBe('')
    await vi.waitFor(() => expect(page.data.reports).toHaveLength(1))
    if (mode === '原使用者')
      expect(page.data).toMatchObject({
        reviewReply: '尚未送出',
        datasetVersion: 'v3',
        selectedReportId: 'report_1',
      })
    else
      expect(page.data).toMatchObject({ reviewReply: '', datasetVersion: '', selectedReportId: '' })
    expect([...space.values()].join('')).not.toContain('尚未送出')
    page.onUnload()
  },
)
