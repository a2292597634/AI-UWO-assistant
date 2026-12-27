import { afterEach, describe, it, expect, vi } from 'vitest'

const staticList = vi.hoisted(() =>
  vi.fn<(keyword: string, cursor: unknown, force: boolean) => Promise<unknown>>(),
)
vi.mock('../../miniprogram/runtime/game-announcements-service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../miniprogram/runtime/game-announcements-service')
  >()),
  listAnnouncements: staticList,
}))
type PageInstance = {
  data: Record<string, unknown>
  onShow(): void
  onRetry(): Promise<void>
  onSearch(): void
  onHide(): void
  onUnload(): void
  setData(data: object): void
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})
const create = async (name: string, permanent = false) => {
  const init = vi
    .fn()
    .mockRejectedValueOnce(permanent ? { code: 'DENIED' } : { code: 'ETIMEDOUT' })
    .mockResolvedValue(undefined)
  const requests: string[] = []
  const uploadFile = vi.fn()
  staticList
    .mockReset()
    .mockRejectedValueOnce(Error('靜態讀取離線'))
    .mockImplementation(async () => {
      requests.push('list')
      return { items: [], nextCursor: null }
    })
  vi.stubGlobal('wx', {
    cloud: {
      init,
      uploadFile,
      callFunction: async ({ data }: { data: { action: string } }) => {
        requests.push(data.action)
        if (data.action === 'pageMyReports')
          return { result: { ok: true, data: { items: [], nextCursor: null } } }
        if (data.action === 'countPendingReports')
          return { result: { ok: true, data: { count: 3 } } }
        throw Error('未預期的業務')
      },
    },
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    getStorageSync: () => '',
    setStorageSync: vi.fn(),
    removeStorageSync: vi.fn(),
  })
  let launch!: () => void, page!: PageInstance
  vi.stubGlobal('App', (a: { onLaunch: () => void }) => {
    launch = a.onLaunch
  })
  vi.stubGlobal('Page', (p: PageInstance) => {
    page = {
      ...p,
      data: structuredClone(p.data),
      setData(changes) {
        Object.assign(this.data, changes)
      },
    }
  })
  await import('../../miniprogram/app')
  launch()
  if (name === 'mine') await import('../../miniprogram/subpkg-maintenance/pages/work-orders/index')
  else await import('../../miniprogram/subpkg-game-announcements/pages/list/index')
  page.onShow()
  const field = name === 'mine' ? 'loadError' : 'error'
  await vi.waitFor(() => expect(page.data[field]).toBeTruthy())
  expect(requests).toEqual([])
  expect(init).toHaveBeenCalledOnce()
  return { page, init, requests, field, uploadFile }
}
describe('玩家點按後才重建同一環境的連線', () => {
  it('同一微信實例的本機儲存區更換後不能沿用舊公告、失敗冷卻或延遲回包', async () => {
    const { init, page, requests } = await create('news')
    const { announcements } = await import('../../miniprogram/subpkg-game-announcements/reading')
    const before = announcements()
    await page.onRetry()
    expect(requests).toEqual(['list'])
    await before.list('', null)
    expect(requests).toEqual(['list'])
    expect(init).toHaveBeenCalledOnce()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: string[] = []
    staticList.mockImplementation(async (keyword) => {
      calls.push(keyword)
      if (keyword === '舊請求') await pending
      if (keyword === '冷卻中' && calls.length === 1) throw Error('暫時中斷')
      return { items: [], nextCursor: null }
    })
    await expect(before.list('冷卻中', null)).rejects.toBeDefined()
    const late = before.list('舊請求', null)
    await vi.waitFor(() => expect(calls).toContain('舊請求'))
    const store = vi.fn()
    Object.assign(wx, { getStorageSync: () => '', setStorageSync: store })
    const current = announcements()
    release()
    await expect(late).rejects.toThrow('失效')
    expect(store).not.toHaveBeenCalled()
    expect(current.listEpoch).not.toBe(before.listEpoch)
    await current.list('', null)
    await current.list('冷卻中', null)
    expect(calls).toEqual(['冷卻中', '舊請求', '', '冷卻中'])
    await expect(before.list('', null)).rejects.toThrow('失效')
    page.onUnload()
  })

  it('更換本機存取方法後返回公告列表，舊結果即使仍新鮮也須重讀', async () => {
    const { page, requests } = await create('news')
    await page.onRetry()
    expect(requests).toEqual(['list'])
    page.onHide()
    Object.assign(wx, { getStorageSync: () => '' })
    page.onShow()
    await vi.waitFor(() => expect(requests.filter((v) => v === 'list')).toHaveLength(2))
    page.onUnload()
  })

  it('靜態列表隱藏後重試不發請求', async () => {
    const { page, init } = await create('news')
    page.onHide()
    await page.onRetry()
    expect(staticList).toHaveBeenCalledOnce()
    expect(init).toHaveBeenCalledOnce()
    page.onUnload()
  })
  it.each(['mine'])('%s 頁面進入背景但未卸載，遲到的初始化不能開始查詢', async (name) => {
    const { page, init, requests } = await create(name)
    let done!: () => void
    init.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          done = resolve
        }),
    )
    const task = page.onRetry()
    page.onHide()
    done()
    await task
    expect(requests).toEqual([])
    page.onUnload()
  })

  it('權限查詢未完成仍可重讀失敗的列表，返回頁面後不採用前次的管理員資格', async () => {
    const { page } = await create('mine')
    let release!: () => void
    let permissions = 0,
      reads = 0
    const old = new Promise<void>((resolve) => {
      release = resolve
    })
    Object.assign(wx.cloud, {
      callFunction: async ({ data }: { data: { action: string } }) => {
        if (data.action === 'countPendingReports') {
          if (++permissions === 1) {
            await old
            return { result: { ok: true, data: { count: 5 } } }
          }
          throw Error('拒絕')
        }
        if (data.action === 'pageMyReports') {
          if (++reads === 1) throw Error('第一次列表失敗')
          return { result: { ok: true, data: { items: [], nextCursor: null } } }
        }
        throw Error('未預期請求')
      },
    })
    const task = page.onRetry()
    await vi.waitFor(() => expect(reads).toBe(1))
    await vi.waitFor(() => expect(page.data.loadError).toBeTruthy())
    try {
      await page.onRetry()
      expect(reads).toBe(2)
      expect(permissions).toBe(1)
      page.onHide()
      page.onShow()
      await vi.waitFor(() => expect(permissions).toBe(2))
    } finally {
      release()
      await task
    }
    await vi.waitFor(() => expect(page.data.checkingAdmin).toBe(false))
    expect(page.data.adminReviewVisible).toBe(false)
    page.onUnload()
  })

  it.each(['mine', 'news'])('%s 初始暫時失敗，手動重試只刷新本頁讀取', async (name) => {
    const { page, init, requests, field, uploadFile } = await create(name)
    await Promise.all([page.onRetry(), page.onRetry()])
    await vi.waitFor(() => expect(page.data[field]).toBe(''))
    expect(init).toHaveBeenCalledTimes(name === 'mine' ? 2 : 1)
    if (name === 'news') expect(staticList).toHaveBeenLastCalledWith('', null, true)
    expect(requests.sort()).toEqual(
      name === 'mine' ? ['countPendingReports', 'pageMyReports'] : ['list'],
    )
    expect(uploadFile).not.toHaveBeenCalled()
    page.onUnload()
  })
  it('初次重試的舊公告仍在途，新搜尋失敗時可立即重試當前關鍵字', async () => {
    const { page } = await create('news')
    let release!: () => void
    const old = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: string[] = []
    staticList.mockImplementation(async (keyword) => {
      calls.push(keyword)
      if (calls.length === 1) await old
      if (calls.length === 2) throw Error('搜尋失敗')
      return { items: [], nextCursor: null }
    })
    const task = page.onRetry()
    try {
      await vi.waitFor(() => expect(calls).toEqual(['']))
      page.setData({ keyword: '維護' })
      page.onSearch()
      await vi.waitFor(() => expect(page.data.error).toBeTruthy())
      await page.onRetry()
      expect(calls).toEqual(['', '維護', '維護'])
    } finally {
      release()
      await task
      page.onUnload()
    }
  })
  it('永久錯誤不因點擊重試而重新初始化或發出業務', async () => {
    const { page, init, requests, field } = await create('mine', true)
    await page.onRetry()
    expect(init).toHaveBeenCalledOnce()
    expect(page.data[field]).toBeTruthy()
    expect(requests).toEqual([])
    page.onUnload()
  })
  it('離開原頁後才完成初始化，不再讀取原頁內容', async () => {
    const { page, init, requests } = await create('mine')
    let done!: () => void
    init.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          done = resolve
        }),
    )
    const pending = page.onRetry()
    page.onUnload()
    done()
    await pending
    expect(requests).toEqual([])
  })
})
