import { createRequire } from 'node:module'
import { it, expect, vi } from 'vitest'
const req = createRequire(import.meta.url)
const root = '../../cloudfunctions/game-announcements-sync/'
const id = '1796885370428028800'
const old = '1796885370428028801'
const midnight = Date.parse('2026-12-22T00:00:00+08:00')
const at = (h: number, m: number) => midnight + (60 * h + m) * 60000
function fixture() {
  const clock = vi.spyOn(Date, 'now')
  const cloud = {
    init: vi.fn(),
    database: vi.fn(() => ({ collection: () => ({}) })),
    getWXContext: () => ({
      SOURCE: 'wx_trigger',
      APPID: 'wxd0bc7afdc9cd334a',
      ENV: 'uwo-staging-d4guwh8hyd3932655',
    }),
  }
  const marks = new Map([
    [id, '5天前'],
    [old, ''],
  ])
  const readOfficialList = vi.fn(async (observe?: (key: string, label: string) => void) => {
    for (const [key, label] of marks) observe?.(key, label)
    return { ids: [...marks.keys()], missingPages: [] as number[] }
  })
  const readOfficialArticle = vi.fn(async (key: string) => ({
    id: key,
    publishedAt: midnight - 86400000,
  }))
  const syncAnnouncements = vi.fn(async ({ readList }) => ({
    failed: [],
    saved: 0,
    skipped: (await readList()).ids.length,
  }))
  const output: Record<string, (ev: object, ctx: object) => Promise<{ ok: boolean }>> = {}
  const local = createRequire(req.resolve(root + 'index.js'))
  new Function(
    'exports',
    'require',
    req('node:fs').readFileSync(req.resolve(root + 'index.js'), 'utf8'),
  )(output, (p: string) => {
    if (p === 'wx-server-sdk') return cloud
    if (p === './source') return { readOfficialList, readOfficialArticle }
    if (p === './sync') return { syncAnnouncements }
    return local(p)
  })
  const run = (h: number, m: number) => {
    clock.mockReturnValue(at(h, m))
    return output.main(
      {
        Type: 'timer',
        TriggerName: 'game-announcements-every-10-minutes',
        Time: new Date(at(h, m)).toISOString(),
      },
      { request_id: 'test', function_name: 'game-announcements-sync', time_limit_in_ms: 60000 },
    )
  }
  return { run, cloud, readOfficialArticle, readOfficialList, syncAnnouncements, marks }
}
it('夜間即使舊排程抵達也不探查官網或取得資料庫。白天無新文時 64 輪只保留 8 次例行核對', async () => {
  const f = fixture()
  for (let h = 0; h < 24; h++)
    for (let m = 0; m < 60; m += 15) {
      expect((await f.run(h, m)).ok).toBe(true)
      if (h < 8) {
        expect(f.readOfficialList).not.toHaveBeenCalled()
        expect(f.cloud.database).not.toHaveBeenCalled()
      }
    }
  expect(f.readOfficialList).toHaveBeenCalledTimes(64)
  expect(f.syncAnnouncements).toHaveBeenCalledTimes(8)
})
it('白天非整點新公告、置頂新文和時間無法判斷的公告都能交給原採集程序', async () => {
  const f = fixture()
  f.marks.set(id, '剛剛')
  f.readOfficialArticle.mockImplementation(async (key) => ({
    id: key,
    publishedAt: key === id ? at(8, 14) : midnight - 86400000,
  }))
  await f.run(8, 15)
  f.marks.set(id, '')
  await f.run(8, 30)
  f.readOfficialArticle.mockRejectedValue(Error('官網暫時失敗'))
  await f.run(23, 45)
  expect(f.syncAnnouncements).toHaveBeenCalledTimes(3)
  expect(f.readOfficialList).toHaveBeenCalledTimes(3)
})

it('官網列表暫時失敗只重試一次，重試時清除半份舊列表的時間，不因失敗誤查庫', async () => {
  const f = fixture()
  f.readOfficialList.mockImplementationOnce(async (observe) => {
    observe?.(id, '5天前')
    throw Error('列表暫時失敗')
  })
  f.marks.set(id, '')
  f.readOfficialArticle.mockImplementation(async (key) => ({
    id: key,
    publishedAt: key === id ? at(12, 25) : midnight - 86400000,
  }))
  await f.run(12, 30)
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.syncAnnouncements).toHaveBeenCalledTimes(1)
  const failed = fixture()
  failed.readOfficialList.mockRejectedValue(Error('列表不可用'))
  await expect(failed.run(9, 15)).rejects.toThrow('列表不可用')
  expect(failed.readOfficialList).toHaveBeenCalledTimes(2)
  expect(failed.cloud.database).not.toHaveBeenCalled()
})
it('頁面缺失時只補取一次，完整舊列表不需要查庫', async () => {
  const f = fixture()
  f.readOfficialList.mockResolvedValueOnce({ ids: [], missingPages: [1] })
  await f.run(18, 15)
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.syncAnnouncements).not.toHaveBeenCalled()
})

it('一篇置頂正文讀取失敗時，額外輪次只核對這篇，不連帶重讀其他過期公告', async () => {
  const f = fixture()
  f.readOfficialArticle.mockRejectedValue(Error('短暫無法取得正文'))
  await f.run(14, 45)
  const [{ readList }] = f.syncAnnouncements.mock.calls[0]
  expect((await readList()).ids).toEqual([old])
})
it('已確認為舊文的置頂公告與新文章並存時，僅核對新文章', async () => {
  const f = fixture()
  f.marks.set(id, '5分鐘前')
  f.readOfficialArticle.mockImplementation(async (key) => ({
    id: key,
    publishedAt: key === id ? at(16, 10) : midnight - 86400000,
  }))
  await f.run(16, 15)
  const [{ readList }] = f.syncAnnouncements.mock.calls[0]
  expect((await readList()).ids).toEqual([id])
})

it('第二頁遇到短暫斷線，保留已成功的首頁，只重試失敗頁面', async () => {
  const src = req(root + 'source.js')
  const get = vi.spyOn(globalThis, 'fetch')
  let first = 0,
    second = 0
  get.mockImplementation(async (url) => {
    const pageOne = String(url).endsWith('/1')
    if (pageOne) first++
    else if (++second === 1) throw Error('連線短暫中斷')
    const key = pageOne ? id : old
    return new Response(
      '<a class="bbs-detail-link" data-status="NORMAL" data-bbs-id="notice_tw" article-id="' +
        key +
        '" href="/tw/bbsCmn/detail/' +
        key +
        '"><p class="ago">3天前</p></a>',
      { headers: { 'content-type': 'text/html' } },
    )
  })
  try {
    const result = await src.readOfficialList(() => {})
    expect(Array.isArray(result) ? result : result.ids).toEqual([id, old])
    expect([first, second]).toEqual([1, 2])
  } finally {
    get.mockRestore()
  }
})
