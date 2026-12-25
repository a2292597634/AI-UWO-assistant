import { createRequire } from 'node:module'
import { it, expect, vi } from 'vitest'
const req = createRequire(import.meta.url)
const root = '../../cloudfunctions/game-announcements-sync/'
const id = '1796885370428028800'
const old = '1796885370428028801'
const midnight = Date.parse('2026-12-22T00:00:00+08:00')
const at = (h: number, m: number) => midnight + (60 * h + m) * 60000

// 每次執行重建入口，僅保留官網及雲資料，模擬排程每輪都冷啟動。
const local = createRequire(req.resolve(root + 'index.js'))
const entry = req('node:fs').readFileSync(req.resolve(root + 'index.js'), 'utf8')
type Article = { id: string; title: string; publishedAt: number; body: unknown[] }
type Stored = Omit<Article, 'id'> & {
  _id: string
  contentRevision: string
  firstSeenAt: number
  checkedAt: number
}
function fixture(legacyHandler = false, realSource = false) {
  const clock = vi.spyOn(Date, 'now')
  const articles = new Map<string, Article>()
  const records = new Map<string, Stored>()
  const publish = (key: string, publishedAt: number, title = '公告') =>
    articles.set(key, { id: key, title, publishedAt, body: [] })
  const marks = new Map<string, string>()
  const readOfficialList = vi.fn(async (observe: (key: string, label: string) => void) => {
    for (const key of articles.keys()) observe(key, marks.get(key) ?? '')
    return { ids: [...articles.keys()], missingPages: [] as number[] }
  })
  const readOfficialArticle = vi.fn(async (key: string) => articles.get(key))
  const get = vi.fn(async (key: string) => ({ data: records.get(key) ?? null }))
  const write = vi.fn(async (data: Stored) => {
    records.set(data._id, data)
    return { _id: data._id }
  })
  const add = vi.fn(async ({ data }: { data: Stored }) => {
    if (records.has(data._id)) throw Error('重複編號')
    return write(data)
  })
  const query = vi.fn(async (ids: string[]) => ({ data: ids.flatMap((k) => records.get(k) ?? []) }))
  const collection = vi.fn((name: string) => {
    expect(name).toBe('game_announcements')
    return {
      add,
      where: ({ _id }: { _id: string[] }) => ({
        field: () => ({ limit: () => ({ get: () => query(_id) }) }),
      }),
      doc: (key: string) => ({
        get: () => get(key),
        set: ({ data }: { data: Stored }) => write({ ...data, _id: key }),
      }),
    }
  })
  const db = {
    command: { in: (x: string[]) => x },
    collection,
    runTransaction: (fn: (tx: object) => unknown) => fn({ collection }),
  }
  const database = vi.fn(() => db)
  const cloud = {
    init: vi.fn(),
    database,
    getWXContext: () => ({
      SOURCE: 'wx_trigger',
      APPID: 'wxd0bc7afdc9cd334a',
      ENV: 'uwo-staging-d4guwh8hyd3932655',
    }),
  }
  const run = (time: number, scheduled = time, limit: number | string = 60000) => {
    clock.mockReturnValue(time)
    const out: Record<
      string,
      (e: object, c: object) => Promise<{ ok: boolean; failed: string[]; saved: number }>
    > = {}
    new Function('exports', 'require', entry)(out, (path: string) =>
      path === './handler' && legacyHandler
        ? { createHandler: (_cloud: unknown, call: () => Promise<unknown>) => () => call() }
        : path === 'wx-server-sdk'
          ? cloud
          : path === './source' && !realSource
            ? { readOfficialList, readOfficialArticle }
            : local(path),
    )
    return out.main(
      {
        Type: 'timer',
        TriggerName: 'game-announcements-every-10-minutes',
        Time: new Date(scheduled).toISOString(),
      },
      { request_id: 'test', function_name: 'game-announcements-sync', time_limit_in_ms: limit },
    )
  }
  return {
    run,
    readOfficialArticle,
    readOfficialList,
    records,
    articles,
    marks,
    publish,
    query,
    get,
    write,
    add,
    database,
  }
}
it('每次都重啟，全天無新文時只在 08:00 開庫一次，其他 63 輪及夜間均不開庫', async () => {
  const f = fixture()
  f.publish(old, midnight - 86400000)
  for (let n = 0; n < 96; n++) {
    const before = f.database.mock.calls.length
    expect((await f.run(at(0, 15 * n))).ok).toBe(true)
    if (n !== 32) expect(f.database.mock.calls.length).toBe(before)
  }
  expect(f.readOfficialList).toHaveBeenCalledTimes(64)
  expect(f.query).toHaveBeenCalledTimes(1)
  expect(f.records.size).toBe(1)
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

it('同分鐘多篇新文只歸屬一輪。10:15 發布的文章歸 10:30，下一輪重啟也不再查已入庫的文章', async () => {
  const f = fixture()
  f.publish(id, at(10, 7))
  f.publish(old, at(10, 15))
  f.publish('1796885370428028802', at(10, 7))
  expect((await f.run(at(10, 15) + 3200)).saved).toBe(2)
  expect(f.records.has(old)).toBe(false)
  expect((await f.run(at(10, 30))).saved).toBe(1)
  expect(f.query).not.toHaveBeenCalled()
  expect(f.get).not.toHaveBeenCalled()
  const calls = f.database.mock.calls.length
  for (let m = 45; m <= 135; m += 15) await f.run(at(10, m))
  expect(f.database).toHaveBeenCalledTimes(calls)
  expect(f.write).toHaveBeenCalledTimes(3)
})

it('早上八點核對兩頁全部 26 篇，不因原有 24 篇上限漏掉後兩篇；不重寫舊文，補收夜間公告、修復改稿，八點本分鐘歸下一輪', async () => {
  const f = fixture()
  const keys = Array.from({ length: 26 }, (_, i) => String(BigInt(id) + BigInt(i)))
  for (const key of keys) f.publish(key, midnight - 90000000)
  expect((await f.run(at(8, 0))).saved).toBe(26)
  const stamp = f.records.get(keys[25])?.firstSeenAt
  f.publish(keys[25], midnight - 90000000, '更正')
  const late = '1796885370428028898'
  const exact = '1796885370428028899'
  f.publish(late, at(24, 3))
  f.publish(exact, at(32, 0))
  expect((await f.run(at(32, 0) + 750)).saved).toBe(2)
  expect(f.records.get(keys[25])).toMatchObject({ title: '更正', firstSeenAt: stamp })
  expect(f.records.has(late)).toBe(true)
  expect(f.records.has(exact)).toBe(false)
  expect((await f.run(at(32, 15))).saved).toBe(1)
  expect(f.query).toHaveBeenCalledTimes(2)
  expect(f.write).toHaveBeenCalledTimes(29)
})

it('日間重複觸發不能覆蓋已入庫正文；入庫失敗當輪重試，已有的同 ID 不能再寫入', async () => {
  const f = fixture()
  f.publish(id, at(9, 58))
  f.add.mockRejectedValueOnce(new Error('臨時無法寫入'))
  expect((await f.run(at(10, 0))).saved).toBe(1)
  f.publish(id, at(9, 58), '當日改稿')
  expect(await f.run(at(10, 0) + 3000)).toMatchObject({ saved: 0, failed: [] })
  expect(f.write).toHaveBeenCalledTimes(1)
  expect(f.records.get(id)?.title).toBe('公告')
  const n = f.database.mock.calls.length
  await f.run(at(10, 15))
  expect(f.database).toHaveBeenCalledTimes(n)
})
it('寫入回覆丟失後只核實該筆，不蓋掉首見時間或再寫一次', async () => {
  const f = fixture()
  f.publish(id, at(14, 42))
  f.add.mockImplementationOnce(async ({ data }) => {
    await f.write(data)
    throw Error('已提交但回應遺失')
  })
  expect((await f.run(at(14, 45))).failed).toEqual([])
  expect(f.add).toHaveBeenCalledTimes(1)
  expect(f.records.get(id)?.firstSeenAt).toBe(at(14, 45))
})
it('官網時間暫時讀不到先重試；持續不明也不開庫，次日 08:00 補收', async () => {
  const f = fixture()
  f.publish(id, at(19, 7))
  f.readOfficialArticle.mockRejectedValueOnce(new Error('逾時'))
  expect((await f.run(at(19, 15))).saved).toBe(1)
  f.publish(old, at(19, 17))
  f.readOfficialArticle.mockRejectedValue(new Error('逾時'))
  const n = f.database.mock.calls.length
  expect((await f.run(at(19, 30))).failed).toContain(old)
  expect(f.database).toHaveBeenCalledTimes(n)
  f.readOfficialArticle.mockImplementation(async (key) => f.articles.get(key))
  expect((await f.run(at(32, 0))).saved).toBe(1)
  expect(f.records.has(old)).toBe(true)
})

it('事件跨過下一刻才送達時仍歸原輪，午夜與夜間事件均不讀取官網，末輪納入 23:45 當分鐘可見公告', async () => {
  const f = fixture()
  f.publish(id, at(9, 1))
  await f.run(at(9, 31), at(9, 15))
  expect(f.records.has(id)).toBe(true)
  f.publish(old, at(23, 45))
  expect((await f.run(at(23, 45) + 1500)).saved).toBe(1)
  const before = f.readOfficialList.mock.calls.length
  await f.run(at(24, 0), at(23, 45))
  await f.run(at(32, 1), at(31, 45))
  expect(f.readOfficialList).toHaveBeenCalledTimes(before)
})
it('失去首頁不拿孤立次頁查庫；頁面缺漏或日期不確定不應提前建立連線', async () => {
  const f = fixture()
  f.readOfficialList.mockResolvedValue({ ids: [id], missingPages: [1] })
  const result = await f.run(at(15, 0))
  expect(result.ok).toBe(false)
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.readOfficialArticle).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
it('兩次列表都失敗則保留錯誤，不建立資料庫；只有一頁失敗時可復原', async () => {
  const f = fixture()
  f.publish(id, at(14, 11))
  f.readOfficialList.mockRejectedValueOnce(Error('暫時失敗'))
  expect((await f.run(at(14, 15))).saved).toBe(1)
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  f.readOfficialList.mockRejectedValue(Error('列表不可用'))
  await expect(f.run(at(14, 30))).rejects.toThrow('列表不可用')
  expect(f.readOfficialList).toHaveBeenCalledTimes(4)
  expect(f.database).toHaveBeenCalledTimes(1)
})

it('時間不足時先保護已收錄資料，標明未確認項，不能繼續無限重試或將未檢查說成成功', async () => {
  const f = fixture()
  for (let n = 0; n < 12; n++) f.publish(String(BigInt(id) + BigInt(n)), at(7, 50))
  const time = at(8, 0)
  f.readOfficialArticle.mockImplementation(async (key) => {
    vi.mocked(Date.now).mockReturnValue(time + 58500)
    return f.articles.get(key)
  })
  const result = await f.run(time)
  expect(result.ok).toBe(false)
  expect(result).toMatchObject({ deferred: 12, failed: [], saved: 0, skipped: 0 })
  expect(f.readOfficialArticle.mock.calls.length).toBeLessThan(12)
  expect(f.write).not.toHaveBeenCalled()
})

it('有效的小時標記可以直接判舊；置頂無日期且正文持續不可讀時保留失敗，不開庫', async () => {
  const f = fixture()
  f.publish(old, at(9, 0))
  f.marks.set(old, '3小時前')
  expect(await f.run(at(12, 0))).toMatchObject({ ok: true, probeOnly: true })
  expect(f.readOfficialArticle).not.toHaveBeenCalled()
  f.marks.clear()
  f.readOfficialArticle.mockRejectedValue(Error('無網路'))
  expect(await f.run(at(12, 15))).toMatchObject({ ok: false, probeOnly: true, failed: [old] })
  expect(f.database).not.toHaveBeenCalled()
})

it('逾時漏跑或回填舊時間的公告，日間不為舊時間重查庫，次日八點補回；重試失敗不能改壞已收錄版本', async () => {
  const f = fixture()
  f.publish(id, at(10, 7))
  await f.run(at(10, 30))
  expect(f.database).not.toHaveBeenCalled()
  f.query.mockRejectedValueOnce(Error('暫時不可用'))
  expect((await f.run(at(32, 0))).saved).toBe(1)
  const before = f.records.get(id)
  f.publish(id, at(10, 7), '新版本')
  f.write.mockRejectedValue(Error('寫入失敗'))
  expect(await f.run(at(56, 0))).toMatchObject({ ok: false, failed: [id] })
  expect(f.records.get(id)).toEqual(before)
})
it('單次日間時段超過四篇也要找出所有新文，舊文的資料庫版本不會被讀取', async () => {
  const f = fixture()
  const keys = Array.from({ length: 15 }, (_, n) => String(BigInt(id) + BigInt(n)))
  keys.forEach((key, n) => f.publish(key, n < 8 ? at(9, 58) : at(9, 44)))
  expect((await f.run(at(10, 0))).saved).toBe(8)
  expect(f.query).not.toHaveBeenCalled()
  expect(f.get).not.toHaveBeenCalled()
  expect((await f.run(at(10, 15))).saved).toBe(0)
  expect(f.database).toHaveBeenCalledTimes(1)
})

it('舊入口沒有傳入截止時間，仍依晨間與日間規則運作', async () => {
  const f = fixture(true)
  f.publish(id, at(7, 1))
  await f.run(at(8, 0))
  await f.run(at(10, 0))
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.query).toHaveBeenCalledOnce()
})
it('不足一輪列表的預留時間時不向官網或資料庫發起請求', async () => {
  const f = fixture()
  const start = at(9, 0)
  expect(await f.run(start, start, 10000)).toMatchObject({ ok: false, deferred: 1 })
  expect(f.readOfficialList).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
it.each([true, false])(
  '兩種列表格式在本輪預算不足時停止開新正文，並於次日完整核對續辦 %s',
  async (legacy) => {
    const { syncAnnouncements, articleRecord } = req(root + 'sync.js')
    const { createHandler } = req(root + 'handler.js')
    const ids = Array.from({ length: 24 }, (_, i) => String(BigInt(id) + BigInt(i)))
    let time = at(12, 0)
    const base = time
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
    const records = new Map()
    const readArticle = vi.fn(async (id: string) => ({ id }))
    const run = createHandler(
      { getWXContext: () => ({ SOURCE: 'wx_trigger', APPID: 'wxd0bc7afdc9cd334a' }) },
      async (deadline: number) =>
        syncAnnouncements({
          deadline,
          readList: async () => (legacy ? ids : { ids, missingPages: [] }),
          readFreshness: async () => records,
          readArticle,
          upsert: async (article: { id: string }) => {
            time = Math.max(time, base + 50500)
            records.set(article.id, articleRecord(article, time).contentRevision)
            return true
          },
        }),
    )
    const call = () =>
      run(
        {
          Type: 'timer',
          TriggerName: 'game-announcements-every-10-minutes',
          Time: new Date(time).toISOString(),
        },
        {
          function_name: 'game-announcements-sync',
          request_id: 'fixture',
          time_limit_in_ms: 60000,
        },
      )
    try {
      const first = await call()
      expect(first).toMatchObject({ ok: false, saved: 4, deferred: 20 })
      expect(readArticle).toHaveBeenCalledTimes(4)
      time = base + 86400000
      expect(await call()).toMatchObject({ ok: true, saved: 20 })
      expect(records.size).toBe(24)
      expect(readArticle).toHaveBeenCalledTimes(28)
    } finally {
      clock.mockRestore()
    }
  },
)
it('同樣的異常在正文和交易階段分別記錄，不記錄原始錯誤', async () => {
  const warn = vi.fn()
  const { syncAnnouncements } = req(root + 'sync.js')
  const fail = () => {
    throw Error('private failure')
  }
  const result = await syncAnnouncements({
    readList: async () => [id, old],
    readFreshness: async () => new Map(),
    readArticle: async (key: string) => (key === id ? fail() : { id: key }),
    upsert: fail,
    log: { warn },
  })
  expect(result.failed).toEqual([id, old])
  expect(warn).toHaveBeenCalledWith('公告同步失敗', id, 'article')
  expect(warn).toHaveBeenCalledWith('公告同步失敗', old, 'upsert')
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private failure')
})

it.each([8, 12])('第 %i 時慢正文只剩 3999 毫秒不再開始交易，延期不算成功或失敗', async (hour) => {
  const f = fixture(),
    start = at(hour, 0)
  f.publish(id, start - 60000)
  f.readOfficialArticle.mockImplementation(async (key) => {
    vi.mocked(Date.now).mockReturnValue(start + 56001)
    return f.articles.get(key)
  })
  expect(await f.run(start)).toMatchObject({
    ok: false,
    saved: 0,
    failed: [],
    deferred: 1,
    skipped: 0,
  })
  expect(f.write).not.toHaveBeenCalled()
  expect(f.add).not.toHaveBeenCalled()
})
it('兩輪列表重試後僅完成 12 筆，最後一批不得在預留時間內開始寫入', async () => {
  const f = fixture(),
    base = at(8, 0)
  const ids = Array.from({ length: 24 }, (_, n) => String(BigInt(id) + BigInt(n)))
  for (const key of ids) f.publish(key, base - 60000)
  let elapsed = 0,
    round = 0
  f.readOfficialList.mockImplementation(async () => {
    elapsed += 13900 + (round ? 700 : 0)
    vi.mocked(Date.now).mockImplementation(() => base + elapsed)
    return { ids, missingPages: round++ ? [] : [2] }
  })
  f.readOfficialArticle.mockImplementation(async (key) => {
    const n = ids.indexOf(key)
    if ([0, 4, 8].includes(n)) elapsed += 6500
    if (n === 12) elapsed += 8000
    return f.articles.get(key)
  })
  const result = await f.run(base)
  expect(elapsed).toBe(56000)
  expect(result).toMatchObject({ ok: false, saved: 12, deferred: 12, failed: [], skipped: 0 })
  expect(f.write).toHaveBeenCalledTimes(12)
})
it('日間失敗只記錄編號和階段，不輸出私人錯誤訊息', async () => {
  const f = fixture(),
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  f.publish(id, at(10, 9))
  f.publish(old, at(10, 9))
  f.readOfficialArticle.mockImplementation(async (key) => {
    if (key === id) throw Error('sensitive')
    return f.articles.get(key)
  })
  f.add.mockRejectedValue(Error('sensitive'))
  const res = await f.run(at(10, 15))
  expect(res.failed).toEqual([id, old])
  expect(warn).toHaveBeenCalledWith('公告同步失敗', id, 'article')
  expect(warn).toHaveBeenCalledWith('公告同步失敗', old, 'upsert')
  expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive')
})

it('晨間交易讀取後只剩 3999 毫秒不再開始寫入，沒有送出的交易可在次日補核', async () => {
  const f = fixture()
  const start = at(8, 0)
  f.publish(id, start - 60000)
  f.get.mockImplementationOnce(async () => {
    vi.mocked(Date.now).mockReturnValue(start + 56001)
    return { data: null }
  })
  expect(await f.run(start)).toMatchObject({ ok: false, deferred: 1, failed: [], saved: 0 })
  expect(f.write).not.toHaveBeenCalled()
  expect((await f.run(at(32, 0))).saved).toBe(1)
})
it('晨間交易已送出時等候結果，回覆跨過預留界線仍只寫一次', async () => {
  const f = fixture()
  const start = at(8, 0)
  f.publish(id, start - 60000)
  f.write.mockImplementationOnce(async (data) => {
    vi.mocked(Date.now).mockReturnValue(start + 58000)
    f.records.set(data._id, data)
    return { _id: data._id }
  })
  expect(await f.run(start)).toMatchObject({ ok: true, failed: [], saved: 1 })
  expect(f.write).toHaveBeenCalledTimes(1)
})
it('日間缺頁即使舊入口也不能回報完整，不因補頁恢復兩小時查庫', async () => {
  const f = fixture(true)
  f.publish(id, at(7, 10))
  f.readOfficialList.mockResolvedValue({ ids: [id], missingPages: [2] })
  expect(await f.run(at(10, 0))).toMatchObject({ ok: false, missingPages: [2], probeOnly: true })
  expect(f.database).not.toHaveBeenCalled()
})

it.each([true, false])('入口相容模式 %s 收到字串形式的短時限不能發起請求', async (legacy) => {
  const f = fixture(legacy)
  const start = at(10, 15)
  expect(await f.run(start, start, '10000')).toMatchObject({ ok: false, deferred: 1 })
  expect(f.readOfficialList).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
it('晨間讀庫前正好耗盡預留時間，應回報延期而非拋出內部記號', async () => {
  const f = fixture(),
    start = at(8, 0)
  f.readOfficialList.mockImplementationOnce(async () => {
    vi.mocked(Date.now)
      .mockReturnValueOnce(start + 49499)
      .mockReturnValue(start + 49500)
    return { ids: [id, old], missingPages: [] }
  })
  expect(await f.run(start)).toMatchObject({ ok: false, deferred: 2, failed: [] })
  expect(f.query).not.toHaveBeenCalled()
})
it('日間初始化資料庫跨過預留界線時不再呼叫 add', async () => {
  const f = fixture(),
    start = at(9, 0)
  f.publish(id, start - 60000)
  const init = f.database.getMockImplementation()!
  f.database.mockImplementationOnce(() => {
    vi.mocked(Date.now).mockReturnValue(start + 56000)
    return init()
  })
  expect(await f.run(start)).toMatchObject({ ok: false, deferred: 1, saved: 0, failed: [] })
  expect(f.add).not.toHaveBeenCalled()
})

const pageHtml = (key: string, label = '3天前') =>
  '<a class="bbs-detail-link" data-status="NORMAL" data-bbs-id="notice_tw" article-id="' +
  key +
  '" href="/tw/bbsCmn/detail/' +
  key +
  '"><span class="ago">' +
  label +
  '</span></a>'

function html(text: string, status = 200) {
  return new Response(text, { status, headers: { 'content-type': 'text/html' } })
}

it('首頁明確拒絕時停止兩層重試，不用次頁開庫，回報哪一頁被拒絕', async () => {
  const f = fixture(false, true)
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      String(url).endsWith('/1') ? html('private message', 403) : html(pageHtml(old)),
    )
  try {
    const result = await f.run(at(8, 0))
    expect(requests).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ ok: false, missingPages: [1], deniedPages: [1] })
    expect(JSON.stringify(result)).not.toContain('private message')
    expect(f.database).not.toHaveBeenCalled()
  } finally {
    requests.mockRestore()
  }
})

it('次頁被拒時保留首頁新文，記錄原定時點，不能將部分成功當作完整', async () => {
  const f = fixture(false, true)
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).endsWith('/2')) return html('', 403)
    if (String(url).endsWith('/1')) return html(pageHtml(id, ''))
    return html(
      '<input id="article-id" value="' +
        id +
        '"><p id="title">測試公告</p><div class="date">2026.12.22 星期二 13:40 (UTC + 9)</div><div class="content ql-editor">正文</div>',
    )
  })
  try {
    const scheduled = at(12, 45)
    const result = await f.run(scheduled + 180000, scheduled)
    expect(f.records.has(id)).toBe(true)
    expect(requests).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({
      ok: false,
      saved: 1,
      missingPages: [2],
      deniedPages: [2],
      scheduledAt: scheduled,
    })
  } finally {
    requests.mockRestore()
  }
})

it('置頂正文被拒時不再重試，不漏記單篇原因，不洩露回應內容', async () => {
  const f = fixture(false, true)
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url) =>
      String(url).includes('/detail/') ? html('secret', 403) : html(pageHtml(id, '')),
    )
  try {
    const result = await f.run(at(11, 15))
    expect(requests).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ ok: false, failed: [id], deniedArticles: [id], probeOnly: true })
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(f.database).not.toHaveBeenCalled()
  } finally {
    requests.mockRestore()
  }
})

it('已核實首發時間的兩篇無日期舊置頂僅在晨間核對，新置頂及明示近期的項目照常確認', async () => {
  const f = fixture()
  const pins = ['1757986656829029738', '1761810727906002495']
  for (const key of pins) f.publish(key, at(7, 0))
  f.publish(id, at(11, 7))
  expect((await f.run(at(11, 15))).saved).toBe(1)
  expect(f.readOfficialArticle.mock.calls.map(([key]) => key)).toEqual([id])
  f.marks.set(pins[0], '5分鐘前')
  f.readOfficialArticle.mockClear()
  await f.run(at(11, 30))
  expect(f.readOfficialArticle).toHaveBeenCalledWith(pins[0])
  expect(f.query).not.toHaveBeenCalled()
  expect((await f.run(at(32, 0))).saved).toBe(2)
  for (const key of pins) expect(f.records.has(key)).toBe(true)
})

it('08:00 官網拒絕後重啟，08:15 只收本輪新文，次日晨間才補漏，重複補核不改寫', async () => {
  const f = fixture()
  f.publish(old, at(7, 57))
  const refused = { ids: [] as string[], missingPages: [1], deniedPages: [1] }
  f.readOfficialList.mockResolvedValueOnce(refused)
  expect(await f.run(at(8, 0))).toMatchObject({ ok: false, missingPages: [1] })
  f.publish(id, at(8, 6))
  expect(await f.run(at(8, 15))).toMatchObject({ ok: true, saved: 1 })
  expect(f.records.has(old)).toBe(false)
  expect(f.query).not.toHaveBeenCalled()
  expect((await f.run(at(32, 0))).saved).toBe(1)
  expect((await f.run(at(32, 0))).saved).toBe(0)
  expect(f.write).toHaveBeenCalledTimes(2)
})
