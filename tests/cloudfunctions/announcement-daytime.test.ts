import { createRequire } from 'node:module'
import { it, expect, vi, afterEach } from 'vitest'
const req = createRequire(import.meta.url)
const root = '../../cloudfunctions/game-announcements-sync/'
const id = '1796885370428028800'
const old = '1796885370428028801'
const yearEndProduct = '1798685087060020291'
const newYearEvent = '1798685117475003897'
const existingEvent = '1797927571667019415'
const midnight = Date.parse('2026-12-22T00:00:00+08:00')
const at = (h: number, m: number) => midnight + (60 * h + m) * 60000
const local = createRequire(req.resolve(root + 'index.js'))
const entry = req('node:fs').readFileSync(req.resolve(root + 'index.js'), 'utf8')
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
// 每輪重新載入入口，只延續靜態儲存，不允許公告查庫。
function fixture(legacyHandler = false, realSource = false) {
  const clock = vi.spyOn(Date, 'now')
  const files = new Map<string, Buffer>()
  const articles = new Map<
    string,
    { id: string; title: string; publishedAt: number; body: unknown[] }
  >()
  const publish = (key: string, publishedAt: number, title = '公告') =>
    articles.set(key, { id: key, title, publishedAt, body: [{ type: 'text', text: '內文' }] })
  const readOfficialList = vi.fn(async () => ({
    ids: [...articles.keys()],
    missingPages: [] as number[],
  }))
  const readOfficialEvents = vi.fn(
    async (): Promise<{ ids: string[]; unavailable?: boolean; denied?: boolean }> => ({ ids: [] }),
  )
  const readOfficialArticle = vi.fn(async (key: string) => articles.get(key))
  const database = vi.fn(() => {
    throw Error('禁止查庫')
  })
  const bucket =
    'cloud://uwo-staging-d4guwh8hyd3932655.7577-uwo-staging-d4guwh8hyd3932655-1540784995/'
  const uploadFile = vi.fn(
    async ({ cloudPath, fileContent }: { cloudPath: string; fileContent: Buffer }) => {
      files.set(cloudPath, fileContent)
      return { fileID: bucket + cloudPath }
    },
  )
  const downloadFile = vi.fn(async ({ fileID }: { fileID: string }) => {
    const path = fileID.slice(bucket.length)
    if (!files.has(path)) throw Error('檔案不存在')
    return { fileContent: files.get(path) }
  })
  const cloud = {
    database,
    init: vi.fn(),
    uploadFile,
    downloadFile,
    getWXContext: () => ({
      SOURCE: 'wx_trigger',
      APPID: 'wxd0bc7afdc9cd334a',
      ENV: 'uwo-staging-d4guwh8hyd3932655',
    }),
  }
  const claim = vi.fn(async () => {})
  const directRead = vi.fn(async (path: string) => {
    const raw = files.get(path)
    if (!raw) throw Error('檔案不存在')
    return JSON.parse(raw.toString('utf8'))
  })
  const storage = local('./storage')
  const deliver = vi.fn(async () => ({ complete: true }))
  const initial = local('./static').seed(
    {
      put: async (path: string, data: unknown) => {
        files.set(
          path.startsWith('private/') ? 'announcement-' + path : 'announcements/v1/' + path,
          Buffer.from(JSON.stringify(data)),
        )
      },
    },
    [
      {
        id: old,
        title: '歷史',
        body: [{ type: 'text', text: '內文' }],
        publishedAt: midnight - 86400000,
      },
    ],
    midnight - 3600000,
  )
  const run = async (time: number, scheduled = time, limit: number | string = 60000) => {
    await initial
    clock.mockReturnValue(time)
    const out: Record<
      string,
      (e: object, c: object) => Promise<{ ok: boolean; saved: number; failed: string[] }>
    > = {}
    new Function('exports', 'require', entry)(out, (path: string) =>
      path === './handler' && legacyHandler
        ? { createHandler: (_cloud: unknown, call: () => Promise<unknown>) => () => call() }
        : path === 'wx-server-sdk'
          ? cloud
          : path === './storage'
            ? {
                ...storage,
                createStore: () => ({ ...storage.createStore(cloud, directRead), claim }),
              }
            : path === './source' && !realSource
              ? { readOfficialList, readOfficialArticle, readOfficialEvents }
              : path === './delivery'
                ? { deliverEvents: deliver }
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
  const records = {
    has: (key: string) =>
      [...files.keys()].some((path) => path.startsWith('announcements/v1/articles/' + key + '-')),
  }
  return {
    run,
    database,
    publish,
    readOfficialArticle,
    readOfficialEvents,
    readOfficialList,
    articles,
    files,
    records,
    claim,
    directRead,
    deliver,
    uploadFile,
    downloadFile,
  }
}
it('同一輪收錄公告欄與活動欄的新文，啟用前的活動不補收或投遞', async () => {
  const f = fixture(false, true)
  const published = '2026.12.31 星期四 16:00 (UTC + 9)'
  const now = Date.parse('2026-12-31T15:00:10+08:00')
  const link = (key: string, board: string) =>
    '<a class="bbs-detail-link" data-status="NORMAL" data-bbs-id="' +
    board +
    '" article-id="' +
    key +
    '" href="/tw/bbsCmn/detail/' +
    key +
    '">文章</a>'
  const requestedArticles: string[] = []
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname
    const headers = { 'content-type': 'text/html' }
    if (path.includes('/event_tw/'))
      return html(eventListHtml(link(newYearEvent, 'event_tw') + link(existingEvent, 'event_tw')))
    if (path.includes('/notice_tw/'))
      return new Response(link(yearEndProduct, 'notice_tw'), { headers })
    const key = path.split('/').pop()!
    requestedArticles.push(key)
    return new Response(
      '<input id="article-id" value="' +
        key +
        '"><p id="title">新公告</p><div class="date">' +
        published +
        '</div><div class="content ql-editor">正文</div>',
      { headers },
    )
  })
  try {
    expect(await f.run(now)).toMatchObject({ ok: true, saved: 2, failed: [] })
    expect(requestedArticles.sort()).toEqual([yearEndProduct, newYearEvent])
    expect(f.records.has(yearEndProduct)).toBe(true)
    expect(f.records.has(newYearEvent)).toBe(true)
    expect(f.records.has(existingEvent)).toBe(false)

    requestedArticles.length = 0
    f.claim.mockClear()
    expect(await f.run(now + 15 * 60000)).toMatchObject({ ok: true, saved: 0, probeOnly: true })
    expect(requestedArticles).toEqual([newYearEvent])
    expect(f.claim).not.toHaveBeenCalled()
    expect(f.database).not.toHaveBeenCalled()
    expect(f.deliver).not.toHaveBeenCalled()
  } finally {
    fetch.mockRestore()
  }
})
it('公告首頁缺失時仍可收錄活動，不採信孤立的公告次頁', async () => {
  const f = fixture()
  f.publish(id, at(10, 0), '次頁公告')
  f.publish(newYearEvent, at(10, 0), '新活動')
  f.readOfficialList.mockResolvedValue({ ids: [id], missingPages: [1] })
  f.readOfficialEvents.mockResolvedValue({ ids: [newYearEvent] })

  expect(await f.run(at(10, 15))).toMatchObject({ ok: false, saved: 1, missingPages: [1] })
  expect(f.records.has(newYearEvent)).toBe(true)
  expect(f.records.has(id)).toBe(false)
  expect(f.readOfficialEvents).toHaveBeenCalledTimes(1)
})

it('活動欄遭到拒絕時只標記活動來源缺漏，仍發布可信的公告', async () => {
  const f = fixture()
  f.publish(id, at(10, 0))
  f.readOfficialEvents.mockResolvedValue({ ids: [], unavailable: true, denied: true })

  expect(await f.run(at(10, 15))).toMatchObject({
    ok: false,
    eventListUnavailable: true,
    eventListDenied: true,
    saved: 1,
  })
  expect(f.records.has(id)).toBe(true)
  expect(f.readOfficialEvents).toHaveBeenCalledTimes(1)
})
it('冷啟動全天 64 輪含晨間，接入推送後同版、夜間都沒有資料庫讀寫及投遞', async () => {
  const f = fixture()
  vi.stubEnv('GAME_ANNOUNCEMENT_EVENTS_FROM', String(midnight))
  vi.stubEnv('GAME_ANNOUNCEMENT_TEMPLATE_ID', 'fixture-template-00000001')
  vi.stubEnv('GAME_ANNOUNCEMENT_TITLE_FIELD', 'thing1')
  vi.stubEnv('GAME_ANNOUNCEMENT_TIME_FIELD', 'time4')
  vi.stubEnv('GAME_ANNOUNCEMENT_MINIPROGRAM_STATE', 'developer')
  f.publish(old, midnight - 86400000, '歷史')
  for (let n = 0; n < 96; n++) expect((await f.run(at(0, 15 * n))).ok).toBe(true)
  expect(f.readOfficialList).toHaveBeenCalledTimes(64)
  expect(f.readOfficialArticle).toHaveBeenCalledTimes(64)
  expect(f.claim).not.toHaveBeenCalled()
  expect(f.downloadFile).not.toHaveBeenCalled()
  expect(f.directRead).toHaveBeenCalledTimes(128)
  expect(f.database).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.uploadFile).not.toHaveBeenCalled()
})
it('早上只捕捉漏文與夜間新文，下一輪只讀真正最新一篇，不重讀置頂歷史', async () => {
  const f = fixture()
  f.publish(old, midnight - 86400000, '置頂已改')
  const keys = Array.from({ length: 26 }, (_, i) => String(BigInt(id) + BigInt(i) + 2n))
  for (const [n, key] of keys.entries()) f.publish(key, at(2, n))
  expect(await f.run(at(8, 0))).toMatchObject({ ok: true, saved: 26 })
  expect(f.readOfficialArticle).toHaveBeenCalledTimes(26)
  f.readOfficialArticle.mockClear()
  expect((await f.run(at(8, 15))).saved).toBe(0)
  expect(f.readOfficialArticle.mock.calls).toEqual([[keys[keys.length - 1]]])
  expect(f.database).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})
it('同時多篇、漏排、遲到也依 ID 補收，最後一輪可含當分鐘；次日舊排程不可重放', async () => {
  const f = fixture()
  f.publish(id, at(23, 45))
  f.publish('1796885370428028802', at(23, 45))
  f.publish('1796885370428028803', at(22, 12))
  expect((await f.run(at(23, 46), at(23, 45))).saved).toBe(3)
  expect((await f.run(at(23, 47), at(23, 45))).saved).toBe(0)
  expect(await f.run(at(32, 1), at(23, 45))).toMatchObject({ quiet: true })
  expect(await f.run(at(24, 0))).toMatchObject({ quiet: true })
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.database).not.toHaveBeenCalled()
})
it('早上官網缺頁後，下輪日間即可補漏；暫時失敗延後有限重試，不承認缺頁為完整', async () => {
  const f = fixture()
  f.publish(id, at(3, 33))
  f.readOfficialList
    .mockResolvedValueOnce({ ids: [id], missingPages: [1] })
    .mockResolvedValueOnce({ ids: [], missingPages: [1] })
  expect((await f.run(at(8, 0))).ok).toBe(false)
  f.readOfficialArticle.mockRejectedValueOnce(Error('暫時中斷'))
  expect(await f.run(at(8, 15))).toMatchObject({ ok: true, saved: 1 })
  expect(f.readOfficialArticle).toHaveBeenCalledTimes(2)
  expect(f.database).not.toHaveBeenCalled()
})
it.each([true, false])('入口相容 %s，短時限不發起官網、資料庫或儲存請求', async (legacy) => {
  const f = fixture(legacy)
  expect(await f.run(at(8, 0), at(8, 0), '4000')).toMatchObject({ ok: false, deferred: 1 })
  expect(f.readOfficialList).not.toHaveBeenCalled()
  expect(f.downloadFile).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
it('基線缺失不重建，不以查庫補救', async () => {
  const f = fixture()
  await f.run(at(1, 0))
  f.files.clear()
  f.publish(id, at(10, 2))
  await expect(f.run(at(10, 15))).rejects.toThrow()
  expect(f.uploadFile).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
it('讀完正文只剩3999毫秒不啟動檔案寫入，保留延期', async () => {
  const f = fixture(),
    t = at(11, 0)
  f.publish(id, at(10, 45))
  f.readOfficialArticle.mockImplementation(async (key) => {
    vi.mocked(Date.now).mockReturnValue(t + 56001)
    return f.articles.get(key)
  })
  expect(await f.run(t)).toMatchObject({ ok: false, deferred: 1, saved: 0 })
  expect(f.uploadFile).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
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

it('失去首頁不拿孤立次頁查庫；頁面缺漏或日期不確定不應提前建立連線', async () => {
  const f = fixture()
  f.readOfficialList.mockResolvedValue({ ids: [id], missingPages: [1] })
  const result = await f.run(at(15, 0))
  expect(result.ok).toBe(false)
  expect(f.readOfficialList).toHaveBeenCalledTimes(2)
  expect(f.readOfficialArticle).not.toHaveBeenCalled()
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

const pageHtml = (key: string, label = '3天前') =>
  '<a class="bbs-detail-link" data-status="NORMAL" data-bbs-id="notice_tw" article-id="' +
  key +
  '" href="/tw/bbsCmn/detail/' +
  key +
  '"><span class="ago">' +
  label +
  '</span></a>'

const eventListHtml = (links = '') =>
  '<input id="bbsBbsId" value="event_tw"><div class="pane active"><ul class="image-board event">' +
  links +
  '</ul></div>'

function html(text: string, status = 200) {
  return new Response(text, { status, headers: { 'content-type': 'text/html' } })
}

it('首頁明確拒絕時停止兩層重試，不用次頁開庫，回報哪一頁被拒絕', async () => {
  const f = fixture(false, true)
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).includes('/event_tw/')) return html(eventListHtml())
    return String(url).endsWith('/1') ? html('private message', 403) : html(pageHtml(old))
  })
  try {
    const result = await f.run(at(8, 0))
    expect(requests).toHaveBeenCalledTimes(3)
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
    if (String(url).includes('/event_tw/')) return html(eventListHtml())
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
    expect(requests).toHaveBeenCalledTimes(4)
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
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).includes('/event_tw/')) return html(eventListHtml())
    return String(url).includes('/detail/') ? html('secret', 403) : html(pageHtml(id, ''))
  })
  try {
    const result = await f.run(at(11, 15))
    expect(requests).toHaveBeenCalledTimes(4)
    expect(result).toMatchObject({ ok: false, failed: [id], deniedArticles: [id], probeOnly: true })
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(f.database).not.toHaveBeenCalled()
  } finally {
    requests.mockRestore()
  }
})

it('官網新增後必先確認靜態檔已能開啟，延遲的檔案不進入訂閱；之後同版不再投遞', async () => {
  const f = fixture()
  vi.stubEnv('GAME_ANNOUNCEMENT_EVENTS_FROM', String(midnight))
  vi.stubEnv('GAME_ANNOUNCEMENT_TEMPLATE_ID', 'fixture-template-00000001')
  vi.stubEnv('GAME_ANNOUNCEMENT_TITLE_FIELD', 'thing1')
  vi.stubEnv('GAME_ANNOUNCEMENT_TIME_FIELD', 'time4')
  vi.stubEnv('GAME_ANNOUNCEMENT_MINIPROGRAM_STATE', 'developer')
  f.publish(id, at(9, 1))
  vi.stubEnv('TENCENTCLOUD_SECRETID', 'test-only')
  vi.stubEnv('TENCENTCLOUD_SECRETKEY', 'test-only')
  vi.stubEnv('TENCENTCLOUD_SESSIONTOKEN', 'test-only')
  let visible = false
  const calls = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname.slice(1)
    expect(path.startsWith('announcements/v1/')).toBe(true)
    const data = f.files.get(path)
    return new Response(data && visible ? String(data) : '{}', {
      status: data && visible ? 200 : 404,
    })
  })
  expect(await f.run(at(9, 15))).toMatchObject({ queued: 1, ok: false })
  expect(f.deliver).not.toHaveBeenCalled()
  visible = true
  expect(await f.run(at(9, 30))).toMatchObject({
    queued: 0,
    ok: true,
    probeOnly: false,
    deliveryBatches: 1,
  })
  expect(f.deliver).toHaveBeenCalledTimes(1)
  expect(calls).toHaveBeenCalledTimes(4)
  f.publish(id, at(9, 1), '更新維護時間')
  expect(await f.run(at(9, 45))).toMatchObject({ queued: 0, deliveryBatches: 1 })
  expect(f.deliver).toHaveBeenCalledTimes(2)
  f.publish(id, at(9, 1), '更新  維護時間')
  await f.run(at(10, 0))
  expect(await f.run(at(10, 15))).toMatchObject({ queued: 0, probeOnly: true, deliveryBatches: 0 })
  expect(f.deliver).toHaveBeenCalledTimes(2)
  expect(calls).toHaveBeenCalledTimes(7)
})
it('完整部署開關缺少模板時維持停用，禁止檔案讀回與訂閱投遞', async () => {
  const f = fixture()
  vi.stubEnv('GAME_ANNOUNCEMENT_EVENTS_FROM', String(midnight))
  vi.stubEnv('GAME_ANNOUNCEMENT_TEMPLATE_ID', '')
  const calls = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('不連網'))
  f.publish(id, at(9, 5))
  expect(await f.run(at(9, 15))).toMatchObject({ queued: 0, ok: true })
  expect(calls).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.database).not.toHaveBeenCalled()
})
