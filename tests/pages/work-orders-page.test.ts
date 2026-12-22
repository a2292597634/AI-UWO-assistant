import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const listMine = vi.hoisted(() => vi.fn())
const countPending = vi.hoisted(() => vi.fn())
const pageMine = vi.hoisted(() => vi.fn())
const detail = vi.hoisted(() => vi.fn())
const appendSupplement = vi.hoisted(() => vi.fn())
const uploadScreenshots = vi.hoisted(() => vi.fn())
const navigateTo = vi.hoisted(() => vi.fn())

vi.mock('../../miniprogram/runtime/officer-error-report-service', async (original) => ({
  ...(await original<object>()),
  getOfficerErrorReportService: () => ({
    listMine,
    countPending,
    pageMine,
    detail,
    appendSupplement,
    uploadScreenshots,
  }),
}))
vi.mock('../../miniprogram/runtime/main-data-store', () => ({
  getCatalog: () => [{ id: 'officer_1', name: '測試航海士' }],
}))

interface TestPage {
  data: {
    loading: boolean
    loadError: string
    rows: Array<{
      reportId: string
      status: string
      statusLabel: string
      officerName: string
      reviewReply: string
      canSupplement: boolean
    }>
    supplementReportId: string
    supplementText: string
    supplementSourceUrl: string
    supplementTempPaths: string[]
    submittingSupplement: boolean
    adminReviewVisible: boolean
    adminReviewCount: number
    nextCursor: string | null
    supplementHidden: boolean
    supplementNeedsReview: boolean
  }
  setData(update: Record<string, unknown>): void
  loadReports(): Promise<void>
  checkAdminPermission(): Promise<void>
  onOpenSupplement(event: WechatMiniprogram.BaseEvent): void
  onSupplementInput(event: WechatMiniprogram.Input): void
  onSupplementSourceInput(event: WechatMiniprogram.Input): void
  onSubmitSupplement(): Promise<void>
  onAdminReview(): void
  onLoadMore(): Promise<void>
  onReadReport(event: WechatMiniprogram.BaseEvent): Promise<void>
  onConfirmSupplementVersion(): void
  onChooseSupplementScreenshots(): Promise<void>
  onCloseSupplement(): void
}

const report = (status: string, overrides: Record<string, unknown> = {}) => ({
  reportId: `report_${status}`,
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
  createdAt: '2026-09-13T01:00:00.000Z',
  updatedAt: '2026-09-13T02:00:00.000Z',
  ...overrides,
})

const loadPage = async (): Promise<TestPage> => {
  let page: TestPage | undefined
  vi.stubGlobal('wx', {
    setNavigationBarTitle: vi.fn(),
    navigateTo,
    showToast: vi.fn(),
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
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
  await import('../../miniprogram/subpkg-maintenance/pages/work-orders/index')
  return page!
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  pageMine
    .mockReset()
    .mockImplementation(async () => ({ items: await listMine(), nextCursor: null }))
  countPending.mockReset()
  detail.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('我的錯誤回報', () => {
  it('標記短暫空讀後，重新打開同一補件保留原稿、操作號及圖片', async () => {
    const page = (await loadPage()) as TestPage & { onShow(): void; onUnload(): void }
    let hide!: () => void, show!: () => void
    const area = new Map<string, string>()
    let blank = false
    const read = vi.fn((key: string) => (blank ? '' : area.get(key)))
    Object.assign(wx, {
      getStorageSync: read,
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
    listMine.mockResolvedValue([report('needsInfo')])
    await page.loadReports()
    page.onOpenSupplement(tap('report_needsInfo'))
    page.setData({ supplementText: '保存補件', supplementTempPaths: ['a.png'] })
    const marker = [...area.keys()]
    hide()
    blank = true
    show()
    page.onShow()
    await vi.waitFor(() => expect(page.data.loading).toBe(false))
    expect(page.data.supplementHidden).toBe(true)
    blank = false
    read
      .mockClear()
      .mockImplementationOnce((k) => area.get(k))
      .mockImplementationOnce(() => '')
    page.onOpenSupplement(tap('report_needsInfo'))
    expect(page.data).toMatchObject({
      supplementHidden: false,
      supplementText: '保存補件',
      supplementTempPaths: ['a.png'],
    })
    expect([...area.keys()]).toEqual(marker)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockImplementation(() => '')
    page.onSupplementInput({ detail: { value: '已編輯' } } as never)
    page.onSupplementSourceInput({ detail: { value: 'https://example.invalid/v2' } } as never)
    expect(page.data).toMatchObject({
      supplementText: '已編輯',
      supplementSourceUrl: 'https://example.invalid/v2',
    })
    read.mockImplementation((k) => area.get(k))
    page.onUnload()
  })
  it('第二張上傳失敗時明示保留圖文，下次成功再關閉補件表單', async () => {
    const page = await loadPage()
    listMine.mockResolvedValue([report('needsInfo')])
    await page.loadReports()
    page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
    page.setData({ supplementText: '請核對', supplementTempPaths: ['1.png', '2.png'] })
    uploadScreenshots
      .mockRejectedValueOnce(new Error('無回應'))
      .mockResolvedValueOnce(['cloud://1', 'cloud://2'])
    await page.onSubmitSupplement()
    expect(page.data).toMatchObject({
      supplementIssue: expect.stringContaining('已保留'),
      supplementText: '請核對',
      supplementTempPaths: ['1.png', '2.png'],
      submittingSupplement: false,
    })
    expect(appendSupplement).not.toHaveBeenCalled()
    appendSupplement.mockResolvedValueOnce(
      report('pending', { reportId: 'report_needsInfo', revision: 2 }),
    )
    await page.onSubmitSupplement()
    expect(page.data).toMatchObject({ supplementReportId: '', supplementIssue: '' })
  })
  const tap = (id: string) => ({ currentTarget: { dataset: { id } } }) as never
  it('按需載入個人證據與下一頁，重複請求不會重複行', async () => {
    const page = await loadPage()
    const a = report('pending'),
      b = report('needsInfo')
    const summary = ({
      reportId,
      officerId,
      status,
      revision,
      createdAt,
      updatedAt,
      errorTypes,
    }: typeof a) => ({ reportId, officerId, status, revision, createdAt, updatedAt, errorTypes })
    pageMine
      .mockResolvedValueOnce({ items: [summary(a)], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [summary(a), summary(b)], nextCursor: null })
    detail.mockResolvedValueOnce(a).mockResolvedValueOnce({ ...b, reviewReply: '補件' })
    await page.loadReports()
    expect(detail).toHaveBeenCalledExactlyOnceWith(a.reportId, false)
    await Promise.all([page.onLoadMore(), page.onLoadMore()])
    expect(pageMine).toHaveBeenCalledTimes(2)
    expect(pageMine).toHaveBeenLastCalledWith('next')
    expect(page.data.rows.map((r) => r.reportId)).toEqual([a.reportId, b.reportId])
    expect(page.data.rows[1]).toMatchObject({ loaded: false, canSupplement: false })
    await page.onReadReport(tap(b.reportId))
    expect(page.data.rows[1]).toMatchObject({
      loaded: true,
      canSupplement: true,
      reviewReply: '補件',
    })
    expect(page.data.nextCursor).toBeNull()
  })

  it('補充成功回執遺失，按原圖原文重試共用進度與操作號，改文另起操作', async () => {
    const page = await loadPage()
    listMine.mockResolvedValue([report('needsInfo')])
    uploadScreenshots.mockResolvedValue(['cloud://x'])
    appendSupplement.mockRejectedValue(new Error('未收到'))
    await page.loadReports()
    page.onOpenSupplement(tap('report_needsInfo'))
    page.setData({ supplementTempPaths: ['x.png'] })
    await page.onSubmitSupplement()
    await page.onSubmitSupplement()
    expect(uploadScreenshots.mock.calls[0]![1]).toMatchObject({ operationId: expect.any(String) })
    expect(uploadScreenshots.mock.calls[1]![1]).toBe(uploadScreenshots.mock.calls[0]![1])
    const first = appendSupplement.mock.calls[0]![0]
    expect(first.operationId).toEqual(expect.any(String))
    expect(appendSupplement.mock.calls[1]![0]).toEqual(first)
    page.setData({ supplementText: '新增說明' })
    await page.onSubmitSupplement()
    expect(appendSupplement.mock.calls[2]![0].operationId).not.toBe(first.operationId)
  })

  it('補充選圖取消、拒絕存取及關閉重開相同工單，不把上次遲到的圖片放入新表單', async () => {
    const page = await loadPage()
    listMine.mockResolvedValue([report('needsInfo')])
    await page.loadReports()
    page.onOpenSupplement(tap('report_needsInfo'))
    let pick!: (v: unknown) => void
    Object.assign(wx, {
      chooseMedia: vi
        .fn()
        .mockRejectedValueOnce({ errMsg: 'chooseMedia:fail cancel' })
        .mockRejectedValueOnce({ errMsg: 'chooseMedia:fail auth deny' })
        .mockImplementationOnce(
          () =>
            new Promise((yes) => {
              pick = yes
            }),
        ),
    })
    await page.onChooseSupplementScreenshots()
    expect(wx.showToast).not.toHaveBeenCalled()
    await page.onChooseSupplementScreenshots()
    expect(wx.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('權限') }),
    )
    const old = page.onChooseSupplementScreenshots()
    page.onCloseSupplement()
    page.onOpenSupplement(tap('report_needsInfo'))
    pick({ tempFiles: [{ tempFilePath: 'stale.png' }] })
    await old
    expect(page.data.supplementTempPaths).toEqual([])
  })

  it('換號拿到相同回報編號也不能解鎖他人補充，原號回來仍保有原稿', async () => {
    const page = (await loadPage()) as TestPage & { onShow(): void; onUnload(): void }
    let hide!: () => void, show!: () => void
    let area = new Map<string, string>()
    const initial = area
    Object.assign(wx, {
      getStorageSync: (k: string) => area.get(k),
      setStorageSync: (k: string, v: string) => area.set(k, v),
      removeStorageSync: (k: string) => area.delete(k),
      onAppHide: (cb: () => void) => {
        hide = cb
      },
      onAppShow: (cb: () => void) => {
        show = cb
      },
    })
    listMine.mockResolvedValue([report('needsInfo')])
    page.onShow()
    await vi.waitFor(() => expect(page.data.rows).toHaveLength(1))
    page.onOpenSupplement(tap('report_needsInfo'))
    page.setData({ supplementText: '甲的資料' })
    hide()
    area = new Map()
    show()
    page.onShow()
    await vi.waitFor(() => expect(page.data.loading).toBe(false))
    expect(page.data.supplementHidden).toBe(true)
    await page.onSubmitSupplement()
    expect(uploadScreenshots).not.toHaveBeenCalled()
    hide()
    area = initial
    show()
    page.onShow()
    await vi.waitFor(() => expect(page.data.supplementHidden).toBe(false))
    expect(page.data.supplementText).toBe('甲的資料')
    page.onUnload()
    expect(initial.size).toBe(0)
  })

  it('編輯中另一位管理員更新補件要求，先確認版本再送出', async () => {
    const page = await loadPage()
    listMine
      .mockResolvedValueOnce([report('needsInfo')])
      .mockResolvedValueOnce([
        report('needsInfo', { revision: 2, updatedAt: 'new', reviewReply: '新要求' }),
      ])
    await page.loadReports()
    page.onOpenSupplement(tap('report_needsInfo'))
    page.setData({ supplementText: '保留' })
    await page.loadReports()
    expect(page.data.supplementNeedsReview).toBe(true)
    await page.onSubmitSupplement()
    expect(uploadScreenshots).not.toHaveBeenCalled()
    page.onConfirmSupplementVersion()
    uploadScreenshots.mockResolvedValue([])
    appendSupplement.mockResolvedValue(
      report('pending', { reportId: 'report_needsInfo', revision: 3 }),
    )
    await page.onSubmitSupplement()
    expect(appendSupplement).toHaveBeenCalledWith(
      expect.objectContaining({ revision: 2, updatedAt: 'new', text: '保留' }),
    )
  })
  it.each([
    { text: '僅文字', sourceUrl: '', paths: [], screenshots: [] },
    { text: '', sourceUrl: 'https://example.invalid/source', paths: [], screenshots: [] },
    { text: '', sourceUrl: '', paths: ['/tmp/evidence.png'], screenshots: ['cloud://evidence'] },
  ])(
    '補充可以只提供 $text $sourceUrl $paths 任一證據',
    async ({ text, sourceUrl, paths, screenshots }) => {
      listMine.mockResolvedValue([report('needsInfo')])
      uploadScreenshots.mockResolvedValue(screenshots)
      appendSupplement.mockResolvedValue(
        report('pending', { reportId: 'report_needsInfo', revision: 2 }),
      )
      const page = await loadPage()
      await page.loadReports()
      page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
      page.setData({
        supplementText: text,
        supplementSourceUrl: sourceUrl,
        supplementTempPaths: paths,
      })
      await page.onSubmitSupplement()
      expect(appendSupplement).toHaveBeenCalledWith(
        expect.objectContaining({ text, sourceUrl, screenshotFileIds: screenshots }),
      )
      expect(page.data.rows[0]).toMatchObject({ status: 'pending', canSupplement: false })
      expect(page.data.supplementReportId).toBe('')
    },
  )

  it('文字與網址皆為空白且無圖時保留編輯並拒絕提交', async () => {
    listMine.mockResolvedValue([report('needsInfo')])
    const page = await loadPage()
    await page.loadReports()
    page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
    page.setData({ supplementText: '  ', supplementSourceUrl: ' \n ' })
    await page.onSubmitSupplement()
    expect(appendSupplement).not.toHaveBeenCalled()
    expect(uploadScreenshots).not.toHaveBeenCalled()
    expect(page.data.supplementReportId).toBe('report_needsInfo')
    expect(page.data).toMatchObject({
      supplementContentError: '請填寫補充內容、貼上來源網址或添加截圖。',
    })
    page.onSupplementInput({ detail: { value: '證據文字' } } as never)
    expect(page.data).toMatchObject({ supplementContentError: '' })
  })

  it('網址不合法時在欄位提示，修正後才可上傳，送出期間不可重複提交', async () => {
    listMine.mockResolvedValue([report('needsInfo')])
    const page = await loadPage()
    await page.loadReports()
    page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
    page.onSupplementSourceInput({ detail: { value: 'invalid-url' } } as never)
    await page.onSubmitSupplement()
    expect(uploadScreenshots).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({
      supplementSourceError: '請貼上使用 HTTP 或 HTTPS 的完整網址。',
    })
    page.onSupplementSourceInput({ detail: { value: 'https://example.invalid/source' } } as never)
    expect(page.data).toMatchObject({ supplementSourceError: '' })
    uploadScreenshots.mockResolvedValue([])
    appendSupplement.mockResolvedValue(report('pending', { reportId: 'report_needsInfo' }))
    await Promise.all([page.onSubmitSupplement(), page.onSubmitSupplement()])
    expect(appendSupplement).toHaveBeenCalledOnce()
  })

  it('服務端拒絕無效補充時保留草稿與 needsInfo 狀態', async () => {
    listMine.mockResolvedValue([report('needsInfo')])
    uploadScreenshots.mockResolvedValue([])
    appendSupplement.mockRejectedValue(new Error('補充資料格式無效'))
    const page = await loadPage()
    await page.loadReports()
    page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
    page.setData({ supplementText: '文字', supplementSourceUrl: 'https://example.invalid/source' })
    await page.onSubmitSupplement()
    expect(page.data.rows[0]?.status).toBe('needsInfo')
    expect(page.data.supplementSourceUrl).toBe('https://example.invalid/source')
    expect(page.data.supplementReportId).toBe('report_needsInfo')
    expect(page.data.submittingSupplement).toBe(false)
    expect(wx.showToast).toHaveBeenCalledWith({ title: '補充資料格式無效', icon: 'none' })
  })
  it('顯示五種文字狀態、管理員回覆、空列表與重試入口', () => {
    const wxml = readFileSync(
      resolve(__dirname, '../../miniprogram/subpkg-maintenance/pages/work-orders/index.wxml'),
      'utf8',
    )
    expect(wxml).toContain('我的回報')
    expect(wxml).toContain('待確認')
    expect(wxml).toContain('需要補充')
    expect(wxml).toContain('已採納')
    expect(wxml).toContain('已修正')
    expect(wxml).toContain('不採納')
    expect(wxml).toContain('管理員回覆')
    expect(wxml).toContain('目前尚無錯誤回報')
    expect(wxml).toContain('onRetry')
  })

  it('載入目前帳號的回報並把航海士 ID 轉為名稱', async () => {
    listMine.mockResolvedValue([
      report('pending'),
      report('needsInfo', { reviewReply: '請提供技能畫面' }),
      report('accepted'),
      report('fixed'),
      report('rejected'),
    ])
    const page = await loadPage()
    await page.loadReports()
    expect(listMine).toHaveBeenCalledOnce()
    expect(page.data.rows.map(({ statusLabel }) => statusLabel)).toEqual([
      '待確認',
      '需要補充',
      '已採納',
      '已修正',
      '不採納',
    ])
    expect(page.data.rows[0]?.officerName).toBe('測試航海士')
    expect(page.data.rows[1]).toMatchObject({ reviewReply: '請提供技能畫面', canSupplement: true })
    expect(page.data.rows[3]?.canSupplement).toBe(false)
  })

  it('載入失敗時保留可重試錯誤', async () => {
    listMine.mockRejectedValue(new Error('失敗'))
    const page = await loadPage()
    await page.loadReports()
    expect(page.data.loading).toBe(false)
    expect(page.data.loadError).toContain('重試')
  })

  it('只有 needsInfo 能追加內容，成功後以服務端記錄替換並回到待確認', async () => {
    listMine.mockResolvedValue([report('needsInfo')])
    uploadScreenshots.mockResolvedValue([])
    appendSupplement.mockResolvedValue(
      report('pending', { reportId: 'report_needsInfo', revision: 2 }),
    )
    const page = await loadPage()
    await page.loadReports()
    page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
    page.onSupplementInput({ detail: { value: '補充技能截圖說明' } } as never)
    await page.onSubmitSupplement()
    expect(appendSupplement).toHaveBeenCalledWith(
      expect.objectContaining({
        reportId: 'report_needsInfo',
        revision: 1,
        text: '補充技能截圖說明',
      }),
    )
    expect(page.data.rows[0]).toMatchObject({ status: 'pending', statusLabel: '待確認' })
    expect(page.data.supplementReportId).toBe('')
  })

  it('管理員權限探測只控制審核入口', async () => {
    countPending.mockResolvedValue(101)
    const page = await loadPage()
    await page.checkAdminPermission()
    expect(countPending).toHaveBeenCalledOnce()
    expect(page.data.adminReviewCount).toBe(101)
    expect(page.data.adminReviewVisible).toBe(true)
    page.onAdminReview()
    expect(navigateTo).toHaveBeenCalledWith({
      url: '/subpkg-maintenance/pages/work-order-review/index',
    })
  })
})

it('切回前台先隔離工單和補充，A 的遲到查詢不得覆蓋 B 或重新顯示管理入口', async () => {
  const page = (await loadPage()) as TestPage & { onShow(): void; onUnload(): void }
  const account = new Map<string, unknown>()
  Object.assign(wx, {
    getStorageSync: (k: string) => account.get(k),
    setStorageSync: (k: string, v: unknown) => account.set(k, v),
    removeStorageSync: (k: string) => account.delete(k),
  })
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
  listMine.mockResolvedValueOnce([report('needsInfo')])
  countPending.mockResolvedValueOnce(1)
  page.onShow()
  await vi.waitFor(() => expect(page.data.adminReviewVisible).toBe(true))
  page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
  page.setData({ supplementText: '未提交文字' })
  let finish!: (x: unknown) => void, authorize!: (x: unknown) => void
  listMine
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r
        }),
    )
    .mockResolvedValueOnce([report('fixed')])
  countPending
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          authorize = r
        }),
    )
    .mockRejectedValueOnce(Error('不允許'))
  page.onShow()
  hide()
  show()
  page.onShow()
  expect(page.data.rows).toEqual([])
  expect(page.data.adminReviewVisible).toBe(false)
  expect(page.data).toMatchObject({ supplementHidden: true })
  await vi.waitFor(() => expect(page.data.rows[0]?.status).toBe('fixed'))
  finish([report('needsInfo')])
  authorize(1)
  await Promise.resolve()
  expect(page.data.adminReviewVisible).toBe(false)
  expect(page.data.rows[0]?.status).toBe('fixed')
  expect(page.data).toMatchObject({ supplementHidden: true })
  hide()
  show()
  listMine.mockResolvedValueOnce([report('needsInfo')])
  page.onShow()
  await vi.waitFor(() =>
    expect(page.data).toMatchObject({ supplementHidden: false, supplementText: '未提交文字' }),
  )
  page.onUnload()
})
it('離開目前前台時上傳尚未返回，不得再接續發出補充寫入', async () => {
  const page = (await loadPage()) as TestPage & { onShow(): void }
  let hide = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: vi.fn(),
  })
  listMine.mockResolvedValueOnce([report('needsInfo')])
  countPending.mockResolvedValueOnce(0)
  page.onShow()
  await vi.waitFor(() => expect(page.data.rows.length).toBe(1))
  page.onOpenSupplement({ currentTarget: { dataset: { id: 'report_needsInfo' } } } as never)
  page.setData({ supplementText: '資料' })
  let finish!: (x: unknown) => void
  uploadScreenshots.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = r
      }),
  )
  const pending = page.onSubmitSupplement()
  hide()
  finish([])
  await pending
  expect(appendSupplement).not.toHaveBeenCalled()
  expect(page.data.supplementText).toBe('資料')
})
