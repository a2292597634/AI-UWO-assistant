import { createRequire } from 'node:module'
import { it, expect, afterEach, vi } from 'vitest'
import {
  listAnnouncements,
  getAnnouncement,
} from '../../miniprogram/runtime/game-announcements-service'
const { seed } = createRequire(import.meta.url)(
  '../../cloudfunctions/game-announcements-sync/static.js',
)
const id = '1796885370428028800'
const now = Date.UTC(2026, 11, 27)
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
async function setup() {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const files = new Map<string, unknown>()
  const put = async (path: string, value: unknown) => {
    files.set(path, value)
  }
  const rows = Array.from({ length: 21 }, (_, i) => ({
    id: String(BigInt(id) + BigInt(i)),
    title: '公告 ' + i,
    publishedAt: now - i * 60000,
    body: [{ type: 'text', text: i === 0 ? '內容Ａ＋Ｂ' : '普通' }],
  }))
  await seed({ put }, rows, now)
  const urls: string[] = []
  const cloud = vi.fn(() => {
    throw Error('公告正文不應用訂閱、資料庫或任意雲函數')
  })
  type Options = { name: string; data: { action: string; file: string } }
  const request = vi.fn(
    async ({
      name,
      data,
    }: Options): Promise<{ result: { ok: boolean; data?: unknown; code?: string } }> => {
      if (name !== 'game-announcements' || data.action !== 'snapshot') return cloud()
      expect(Object.keys(data).sort()).toEqual(['action', 'file'])
      urls.push(data.file)
      const file = files.get(data.file)
      return {
        result: file
          ? { ok: true, data: structuredClone(file) }
          : { ok: false, code: 'UNAVAILABLE' },
      }
    },
  )
  vi.stubGlobal('wx', {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    cloud: { init: vi.fn(), callFunction: request },
  })
  return { files, urls, cloud, rows, request }
}
it('以離線遷移工具實際格式讀取，列表分頁、查看、全文搜尋限固定只讀轉發；新鮮版本不重抓', async () => {
  const f = await setup()
  const page = await listAnnouncements('', null)
  expect(page.items).toHaveLength(20)
  expect(page.items[0].id).toBe(id)
  expect((await listAnnouncements('', page.nextCursor)).items).toHaveLength(1)
  expect(f.urls).toHaveLength(2)
  expect(f.urls[0]).toBe('version.json')
  expect(f.urls[1]).toMatch(/^list-/)
  expect((await getAnnouncement(id)).body).toEqual(f.rows[0].body)
  expect(f.urls[2]).toMatch(/^articles\//)
  expect((await listAnnouncements('a+b', null)).items.map((r) => r.id)).toEqual([id])
  expect(f.urls[3]).toMatch(/^search-/)
  await listAnnouncements('正文', null)
  vi.setSystemTime(now + 900000)
  await listAnnouncements('', null)
  await listAnnouncements('', null, true)
  expect(f.urls.slice(4)).toEqual(['version.json', 'version.json'])
  expect(f.cloud).not.toHaveBeenCalled()
})
it('版本不可用時一般閱讀才可標示舊版，分享直達不可回退；惡意路徑永遠不請求', async () => {
  const f = await setup()
  f.files.delete('version.json')
  expect((await listAnnouncements('', null)).staleAt).toBe(now)
  await expect(getAnnouncement(id, true)).rejects.toThrow()
  await expect(getAnnouncement('../a', true)).rejects.toThrow()
  expect(f.urls.every((p) => !p.includes('..'))).toBe(true)
  expect(f.cloud).not.toHaveBeenCalled()
})
it('撤回後不以舊版復活；損壞的正文或指向任意路徑的版本均拒收', async () => {
  const f = await setup()
  const pointer = f.files.get('version.json') as { withdrawn: string[]; current: string }
  pointer.withdrawn = [id]
  await expect(getAnnouncement(id, true)).rejects.toMatchObject({ reason: 'missing' })
  expect(f.urls.every((p) => !p.startsWith('articles/'))).toBe(true)
  pointer.withdrawn = []
  const path = [...f.files.keys()].find((k) => k.startsWith('articles/' + id))!
  f.files.set(path, { ...f.rows[1] })
  await expect(getAnnouncement(id, true)).rejects.toThrow()
  pointer.current = '../a'
  await expect(getAnnouncement(id, true)).rejects.toThrow()
  expect(f.urls.every((p) => !p.includes('..'))).toBe(true)
})

it('已核實撤回即時作廢；清單載入失敗後普通讀取也不得取回舊版', async () => {
  const f = await setup()
  await listAnnouncements('', null)
  const h = f.files.get('version.json') as { withdrawn: string[]; current: string }
  h.withdrawn = [id]
  h.current = 'f'.repeat(64)
  await expect(listAnnouncements('', null, true)).rejects.toThrow()
  await expect(getAnnouncement(id)).rejects.toThrow()
  expect(f.urls.some((path) => path.startsWith('articles/'))).toBe(false)
})
it('同一個慢頭檔的所有等待者都服從新請求結果', async () => {
  const f = await setup()
  let release!: () => void
  const prior = structuredClone(f.files.get('version.json'))
  f.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ result: { ok: true, data: prior } })
      }),
  )
  const first = listAnnouncements('', null),
    second = listAnnouncements('', null)
  await Promise.resolve()
  const h = f.files.get('version.json') as { withdrawn: string[] }
  h.withdrawn = [id]
  await listAnnouncements('', null, true)
  release()
  expect((await Promise.allSettled([first, second])).map((r) => r.status)).toEqual([
    'rejected',
    'rejected',
  ])
})
it.each(['article', 'search'])('慢回包在撤回之後不再返回舊資料 %s', async (action) => {
  const f = await setup()
  await listAnnouncements('', null)
  let release!: () => void
  const wait = new Promise<void>((resolve) =>
    f.request.mockImplementationOnce(
      ({ data }) =>
        new Promise((finish) => {
          const doc = f.files.get(data.file)
          release = () => finish({ result: { ok: true, data: doc } })
          resolve()
        }),
    ),
  )
  const job = action === 'article' ? getAnnouncement(id) : listAnnouncements('公告', null)
  await wait
  const h = f.files.get('version.json') as { withdrawn: string[] }
  h.withdrawn = [id]
  await listAnnouncements('', null, true)
  release()
  await expect(job).rejects.toThrow()
})

it('制碼明確撤稿時立刻清掉對應目錄、屏蔽舊網址與尚在下載的正文', async () => {
  const f = await setup()
  const service = await import('../../miniprogram/runtime/game-announcements-service')
  Object.assign(wx.cloud, {
    init: vi.fn(),
    callFunction: (input: Parameters<typeof f.request>[0]) =>
      input.data.action === 'shareCode'
        ? Promise.resolve({ result: { ok: false, code: 'NOT_FOUND' } })
        : f.request(input),
  })
  await listAnnouncements('', null)
  let resume!: () => void
  const started = new Promise<void>((resolve) =>
    f.request.mockImplementationOnce(
      ({ data }) =>
        new Promise((finish) => {
          const doc = f.files.get(data.file)
          resume = () => finish({ result: { ok: true, data: doc } })
          resolve()
        }),
    ),
  )
  const late = getAnnouncement(id)
  await started
  const onMissing = vi.fn()
  await expect(
    service.getShareCode({ target: 'announcement', id }, onMissing),
  ).rejects.toMatchObject({ reason: 'missing' })
  expect(onMissing).toHaveBeenCalledWith(expect.objectContaining({ reason: 'missing' }))
  resume()
  await expect(late).rejects.toThrow()
  expect((await listAnnouncements('', null)).items.some((row) => row.id === id)).toBe(false)
  await expect(getAnnouncement(id)).rejects.toMatchObject({ reason: 'missing' })
})
it('完整清單更新會通知離線閱讀層，就算目前搜尋沒有命中', async () => {
  await setup()
  const service = await import('../../miniprogram/runtime/game-announcements-service')
  const notify = vi.fn()
  const stop = service.subscribeAnnouncementCatalog(notify)
  expect((await listAnnouncements('未曾出現', null)).items).toEqual([])
  expect(notify).toHaveBeenCalledOnce()
  expect(notify.mock.calls[0][0]).toHaveLength(21)
  stop()
})

it('舊號與無法核對新端身分時不請求公告函數', async () => {
  const f = await setup()
  Object.assign(wx, {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wx8f961bcd8b26996a' } }),
  })
  await expect(listAnnouncements('', null)).rejects.toMatchObject({ reason: 'denied' })
  Object.assign(wx, { getAccountInfoSync: undefined })
  await expect(listAnnouncements('', null)).rejects.toMatchObject({ reason: 'denied' })
  expect(f.request).not.toHaveBeenCalled()
})

it('目錄仍新鮮但文章已撤回時，清掉目錄並阻止同一輪重新打開', async () => {
  const f = await setup()
  await listAnnouncements('', null)
  f.request.mockResolvedValueOnce({ result: { ok: false, code: 'WITHDRAWN' } })
  await expect(getAnnouncement(id)).rejects.toMatchObject({ reason: 'missing' })
  expect((await listAnnouncements('', null)).items.some((item) => item.id === id)).toBe(false)
  await expect(getAnnouncement(id)).rejects.toMatchObject({ reason: 'missing' })
})
it('目錄仍新鮮但正文版本已落後時重新核對一次，不當成永久撤回', async () => {
  const f = await setup()
  await listAnnouncements('', null)
  f.request.mockResolvedValueOnce({ result: { ok: false, code: 'REPLACED' } })
  expect((await getAnnouncement(id)).id).toBe(id)
  f.request.mockResolvedValue({ result: { ok: false, code: 'REPLACED' } })
  await expect(getAnnouncement(id)).rejects.toThrow()
  expect(f.request.mock.calls.length).toBeLessThan(10)
})

it('搜尋檔的舊清單已被替換時限次重核撤稿，再回首頁也不能顯示撤稿', async () => {
  const f = await setup()
  await listAnnouncements('', null)
  const h = f.files.get('version.json') as { withdrawn: string[] }
  h.withdrawn = [id]
  f.request.mockResolvedValueOnce({ result: { ok: false, code: 'REPLACED' } })
  const result = await listAnnouncements('公告', null)
  expect(result.items.some((item) => item.id === id)).toBe(false)
  expect((await listAnnouncements('', null)).items.some((item) => item.id === id)).toBe(false)
  expect(f.urls.filter((path) => path === 'version.json')).toHaveLength(2)
})
it('首次微信初始化永不完成時，直接閱讀和強制刷新都在限時後返回', async () => {
  await setup()
  Object.assign(wx.cloud, { init: () => new Promise(() => {}) })
  const { initializeCloudConnection } =
    await import('../../miniprogram/runtime/shared-cloud-client')
  void initializeCloudConnection()
  const jobs = Promise.allSettled([listAnnouncements('', null, true), getAnnouncement(id, true)])
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  await vi.advanceTimersByTimeAsync(12500)
  expect((await jobs).map((value) => value.status)).toEqual(['rejected', 'rejected'])
})

it('已載入目錄後才收到撤稿，活躍閱讀層仍回覆 missing，禁止單頁展示舊預覽', async () => {
  const f = await setup()
  const { announcements } = await import('../../miniprogram/subpkg-game-announcements/reading')
  const reader = announcements()
  await listAnnouncements('', null)
  f.request.mockResolvedValueOnce({ result: { ok: false, code: 'WITHDRAWN' } })
  await expect(reader.detail(id)).rejects.toMatchObject({ reason: 'missing' })
})
