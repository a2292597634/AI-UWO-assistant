import { createRequire } from 'node:module'
import { it, expect, afterEach, vi } from 'vitest'
import {
  listAnnouncements,
  getAnnouncement,
} from '../../miniprogram/runtime/game-announcements-service'
const { seed } = createRequire(import.meta.url)(
  '../../cloudfunctions/game-announcements-sync/static.js',
)
const origin = 'https://uwo-staging-d4guwh8hyd3932655.storage.tcloudbase.com/announcements/v1/'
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
    throw Error('公開公告不得呼叫雲函數')
  })
  const request = vi.fn(
    ({
      url,
      method,
      success,
    }: {
      url: string
      method: string
      success: (res: unknown) => void
    }) => {
      expect(url.startsWith(origin)).toBe(true)
      expect(method).toBe('GET')
      const path = url.slice(origin.length).split('?')[0]
      urls.push(path)
      const data = files.get(path)
      success({ statusCode: data ? 200 : 503, data: structuredClone(data) })
    },
  )
  vi.stubGlobal('wx', {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    request,
    cloud: { callFunction: cloud },
  })
  return { files, urls, cloud, rows, request }
}
it('以離線遷移工具實際格式讀取，列表分頁、查看、全文搜尋都不讀雲函數；新鮮版本不重抓', async () => {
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
  f.request.mockImplementationOnce(({ success }) => {
    release = () => success({ statusCode: 200, data: prior })
  })
  const first = listAnnouncements('', null),
    second = listAnnouncements('', null)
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
    f.request.mockImplementationOnce(({ url, success }) => {
      const doc = f.files.get(url.slice(origin.length))
      release = () => success({ statusCode: 200, data: doc })
      resolve()
    }),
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
    callFunction: async () => ({ result: { ok: false, code: 'NOT_FOUND' } }),
  })
  await listAnnouncements('', null)
  let resume!: () => void
  const started = new Promise<void>((resolve) =>
    f.request.mockImplementationOnce(({ url, success }) => {
      resume = () => success({ statusCode: 200, data: f.files.get(url.slice(origin.length)) })
      resolve()
    }),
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

it('舊號與無法核對新端身分時不請求公告儲存域名', async () => {
  const f = await setup()
  Object.assign(wx, {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wx8f961bcd8b26996a' } }),
  })
  await expect(listAnnouncements('', null)).rejects.toMatchObject({ reason: 'denied' })
  Object.assign(wx, { getAccountInfoSync: undefined })
  await expect(listAnnouncements('', null)).rejects.toMatchObject({ reason: 'denied' })
  expect(f.request).not.toHaveBeenCalled()
})
