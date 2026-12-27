import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const source = load('../../cloudfunctions/game-announcements-sync/source.js')
const sync = () => load('../../cloudfunctions/game-announcements-sync/sync.js')
const api = () => load('../../cloudfunctions/game-announcements/service.js')
const recentId = '1796885370428028800'
const olderId = '1796798380990030709'
const image = 'https://static-bbs.line.games/qa/floor/bbs/article/20261209/article_123_A.png'

const articleLink = (id: string, board = 'notice_tw') =>
  `<a class="bbs-detail-link" href="/tw/bbsCmn/detail/${id}" article-id="${id}" data-status="NORMAL" data-bbs-id="${board}">標題</a>`
const article = (id: string, body: string) => `<section>
  <input id="article-id" value="${id}"><p id="title">維護 &amp; 更新</p>
  <div class="date">2026.12.09 星期三 15:40 (UTC + 9)</div>
  <div class="content ql-editor">${body}</div>
</section>`

describe('官方公告採集', () => {
  it.each([
    [true, false, [2]],
    [false, true, [1]],
    [false, false, [1, 2]],
    [true, true, []],
  ] as const)(
    '首頁 %s、次頁 %s 時保留可信首頁並在下輪復原，不用孤立次頁消耗授權',
    async (firstOK, secondOK, missing) => {
      const records = new Map<
        string,
        {
          contentRevision: string
          checkedAt: number
          firstSeenAt: number
          publishedAt: number
          title: string
        }
      >()
      const baseline = Date.parse('2026-12-09T06:45:00Z')
      let recovered = false
      const fetch = vi.fn(async (url: string) => {
        if (url.includes('bbsCmn/detail/')) {
          const id = url.split('/').pop()!
          const html = article(id, '<p>公告正文</p>')
          return new Response(id === olderId ? html.replace('12.09', '12.01') : html, {
            headers: { 'content-type': 'text/html' },
          })
        }
        const first = url.endsWith('/1')
        const ok = recovered || (first ? firstOK : secondOK)
        return new Response(
          ok
            ? first
              ? articleLink(recentId)
              : articleLink(recentId) + articleLink(olderId)
            : 'server unavailable',
          { status: ok ? 200 : 503, headers: { 'content-type': 'text/html' } },
        )
      })
      vi.stubGlobal('fetch', fetch)
      const log = { warn: vi.fn() }
      const run = (now: number) =>
        sync().syncAnnouncements({
          now,
          readList: source.readOfficialList,
          readArticle: source.readOfficialArticle,
          log,
          readFreshness: async () =>
            new Map([...records].map(([id, v]) => [id, v.contentRevision])),
          upsert: async ({ id, ...content }: { id: string }, time: number) => {
            records.set(id, sync().articleRecord(content, time, records.get(id)))
            return true
          },
        })
      try {
        const partial = await run(baseline)
        expect(partial.missingPages).toEqual(missing)
        expect(partial.saved).toBe(firstOK ? (secondOK ? 2 : 1) : 0)
        expect(records.has(recentId)).toBe(firstOK)
        expect(log.warn).toHaveBeenCalledTimes(missing.length)
        if (!firstOK)
          expect(fetch.mock.calls.some(([url]) => url.includes('bbsCmn/detail/'))).toBe(false)
        recovered = true
        const next = await run(baseline + 7200_000)
        expect(next.missingPages).toEqual([])
        expect(records.size).toBe(2)
        expect(next.saved + partial.saved).toBe(2)
        expect(records.get(recentId)?.firstSeenAt).toBe(firstOK ? baseline : baseline + 7200_000)
        const { selectAnnouncement } = load(
          '../../cloudfunctions/game-announcements-sync/delivery-worker.js',
        )
        expect(selectAnnouncement([records.get(olderId)], baseline - 600000)).toBeUndefined()
        await run(baseline + 16_200_000)
        expect(records.get(recentId)?.firstSeenAt).toBe(firstOK ? baseline : baseline + 7200_000)
      } finally {
        vi.unstubAllGlobals()
      }
    },
  )
  it('只採用繁中公告欄的有效 ID，置頂和列表重複只保留一筆', () => {
    const list = articleLink(olderId) + articleLink(recentId) + articleLink(olderId)
    expect(source.parseList(list + articleLink('1796021559246014623', 'originnote_tw'))).toEqual([
      olderId,
      recentId,
    ])
  })

  it('保留官方絕對時間、圖文順序、表格與可搜尋的行內文字', () => {
    const html = article(
      recentId,
      `<h2>臨時<strong>維護</strong></h2><p><img src="${image}"></p><table><tr><td>補償</td></tr></table>`,
    )
    const actual = source.parseArticle(html, recentId)
    expect(actual).toMatchObject({
      title: '維護 & 更新',
      publishedAt: Date.parse('2026-12-09T06:40:00Z'),
      searchText: '維護 & 更新 臨時維護 補償',
    })
    expect(actual.body.map((node: { name: string }) => node.name)).toEqual(['h2', 'p', 'table'])
    expect(actual.body[1].children[0].attrs.src).toBe(image)
  })

  it('只接收正文圖片與白名單樣式，無絕對時間時拒絕入庫', () => {
    const html = article(
      recentId,
      '<p style="text-align:center;background-image:none">正文<img src="https://example.invalid/a.png"></p>',
    )
    expect(source.parseArticle(html, recentId).body[0]).toEqual({
      name: 'p',
      attrs: { style: 'text-align:center' },
      children: [{ type: 'text', text: '正文' }],
    })
    expect(() => source.parseArticle(html.replace('15:40', ''), recentId)).toThrow()
  })

  it('單篇失敗時繼續寫入其他資料，版本未變的公告不重寫', async () => {
    const saved: string[] = []
    const cache = new Map([
      [olderId, sync().articleRecord({ id: olderId, title: '測試' }, 1700).contentRevision],
    ])
    const brokenId = '1796021559246014623'
    const result = await sync().syncAnnouncements({
      now: 1800,
      readList: async () => [olderId, recentId, brokenId],
      readFreshness: async () => cache,
      readArticle: async (id: string) => {
        if (id === brokenId) throw new Error('來源暫不可用')
        return { id, title: '測試' }
      },
      upsert: async ({ id }: { id: string }) => {
        saved.push(id)
        return true
      },
    })
    expect(saved).toEqual([recentId])
    expect(result).toMatchObject({ saved: 1, failed: [brokenId], skipped: 1 })
  })
})

describe('分享碼', () => {
  it('只為兩個配隊入口和存在的公告生成正式版碼，禁止自訂路徑和場景', async () => {
    const calls: unknown[] = []
    const handler = api().createService({
      detail: async (id: string) => (id === recentId ? { _id: id } : null),
      createCode: async (options: unknown) => {
        calls.push(options)
        return Buffer.from([255, 216, 255, 224, 0, 1, 255, 217])
      },
    })
    const code = (params: object) =>
      handler({ action: 'shareCode', userInfo: { appId: 'untrusted' }, ...params })
    for (const bad of [
      { target: 'other' },
      { target: 'constructor' },
      { target: 'battle', page: 'a' },
      { target: 'adventure', scene: 'x' },
      { target: 'announcement', id: olderId },
      { target: 'announcement', id: 1 },
    ]) {
      expect((await code(bad)).ok).toBe(false)
    }
    expect(calls).toEqual([])
    for (const target of ['adventure', 'battle', 'announcement']) {
      const result = await code(target === 'announcement' ? { target, id: recentId } : { target })
      expect(result).toEqual({ ok: true, data: { base64: '/9j/4AAB/9k=' } })
    }
    const config = { width: 430, envVersion: 'release', checkPath: true }
    expect(calls).toEqual([
      { ...config, page: 'pages/adventure-fleet/index', scene: 'adventure' },
      { ...config, page: 'subpkg-fleet/pages/index/index', scene: 'battle' },
      { ...config, page: 'subpkg-game-announcements/pages/detail/index', scene: recentId },
    ])
  })
})

describe('公告查詢', () => {
  it('以合法游標分頁，將搜尋關鍵字轉成規範化的常值', async () => {
    let request
    const rows = Array.from({ length: 21 }, (_, i) => ({
      _id: String(1796885370428028800n - BigInt(i)),
      title: `公告 ${i}`,
      publishedAt: 1000 - i,
    }))
    const handler = api().createService({
      list: async (query: unknown) => {
        request = query
        return rows
      },
    })
    const result = await handler({
      action: 'list',
      keyword: '  ＰＡＳＳ+  ',
      cursor: { id: recentId, publishedAt: 2000 },
    })
    expect(request).toEqual({
      searchPattern: 'pass\\+',
      cursor: { id: recentId, publishedAt: 2000 },
      limit: 21,
    })
    expect(result.data.items).toHaveLength(20)
    expect(result.data.nextCursor).toEqual({ id: rows[19]._id, publishedAt: 981 })
  })

  it('拒絕未知操作和不合法公告 ID', async () => {
    const handler = api().createService({})
    await expect(handler({ action: 'sync' })).resolves.toMatchObject({ ok: false })
    await expect(handler({ action: 'detail', id: 10 })).resolves.toMatchObject({ ok: false })
  })
})

describe('遊戲公告雲函數邊界', () => {
  it('新端原生身分可查詢，舊端轉發和管理側調用均拒絕', async () => {
    const platform = {
      APPID: 'wxd0bc7afdc9cd334a',
      ENV: 'uwo-staging-d4guwh8hyd3932655',
      SOURCE: 'wx_devtools',
      OPENID: 'fixture-owner',
    }
    const call = (identity: object) =>
      api().createAnnouncementHandler({ list: async () => [] }, () => identity)({ action: 'list' })
    await expect(call(platform)).resolves.toMatchObject({ ok: true })
    await expect(call({ ...platform, FROM_APPID: 'wx8f961bcd8b26996a' })).resolves.toEqual({
      ok: false,
      code: 'FORBIDDEN',
    })
    await expect(call({ ...platform, SOURCE: 'scf' })).resolves.toEqual({
      ok: false,
      code: 'FORBIDDEN',
    })
    await expect(call({ ...platform, APPID: 'wx8f961bcd8b26996a' })).resolves.toMatchObject({
      ok: false,
    })
  })

  it('三個公告雲函數的 npm 部署包不依賴倉庫根目錄', () => {
    for (const directory of [
      'game-announcements',
      'game-announcements-sync',
      'game-announcement-subscriptions',
    ]) {
      const manifest = load('../../cloudfunctions/' + directory + '/package.json')
      const lock = load('../../cloudfunctions/' + directory + '/package-lock.json')
      expect(Object.values(manifest.dependencies)).not.toContain('file:../..')
      expect(lock.packages['../..']).toBeUndefined()
      expect(lock.packages['node_modules/uwo-assistant']).toBeUndefined()
      expect(lock.packages[''].dependencies).toEqual(manifest.dependencies)
    }
  })
})

describe('採集與查詢共用的公告內容版本', () => {
  const record = {
    title: '更新',
    publishedAt: 200,
    body: [{ name: 'p', children: [{ type: 'text', text: '正文' }] }],
    searchText: '更新 正文',
  }
  it('不重設 firstSeenAt，檢查時間移動或物件欄位順序改變時版本不變，改稿才變', () => {
    const { articleRecord } = sync()
    const first = articleRecord(record, 1000, null)
    expect(first).toMatchObject({
      ...record,
      checkedAt: 1000,
      firstSeenAt: 1000,
      contentRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    const updated = articleRecord(
      { ...record, body: [{ children: [{ text: '正文', type: 'text' }], name: 'p' }] },
      2000,
      first,
    )
    expect(updated).toMatchObject({
      contentRevision: first.contentRevision,
      checkedAt: 2000,
      firstSeenAt: 1000,
    })
    for (const diff of [
      { title: '改標題' },
      { publishedAt: 188 },
      { body: [{ type: 'text', text: '已改稿' }] },
    ]) {
      const next = articleRecord({ ...record, ...diff }, 3000, updated)
      expect(next.contentRevision).not.toBe(first.contentRevision)
      expect(next.firstSeenAt).toBe(1000)
    }
    expect(articleRecord(record, 3500, { firstSeenAt: 980, checkedAt: 2100 })).toMatchObject({
      firstSeenAt: 980,
      contentRevision: first.contentRevision,
    })
  })
  it('頁面清單與正文同一版，舊記錄不虛構版號，游標和既有欄位不受影響', async () => {
    const { articleRecord } = sync()
    const first = { ...articleRecord(record, 1000, null), _id: recentId }
    const list = [
      first,
      { ...record, _id: olderId },
      { ...record, _id: '1796021559246014623', contentRevision: '?' },
    ]
    const run = api().createService({ list: async () => list, detail: async () => first })
    const results = (await run({ action: 'list' })).data
    expect(results.items[0]).toEqual({
      id: recentId,
      title: record.title,
      publishedAt: 200,
      contentRevision: first.contentRevision,
    })
    expect(results.items[1]).toEqual({ id: olderId, title: record.title, publishedAt: 200 })
    expect(results.items[2]).not.toHaveProperty('contentRevision')
    expect((await run({ action: 'detail', id: recentId })).data).toEqual({
      ...results.items[0],
      body: record.body,
    })
    expect(results.nextCursor).toBeNull()
  })
})

describe('微信新端制碼的請求邊界', () => {
  const platform = {
    APPID: 'wxd0bc7afdc9cd334a',
    ENV: 'uwo-staging-d4guwh8hyd3932655',
    SOURCE: 'wx_devtools',
    OPENID: 'fixture-owner',
  }
  const context = { userInfo: { appId: 'untrusted' }, tcbContext: { scene: 'untrusted' } }

  it.each(['battle', 'adventure', 'announcement'])(
    '微信附加平台欄位時仍只為固定 %s 入口制碼',
    async (target) => {
      const calls: unknown[] = []
      const run = api().createAnnouncementHandler(
        {
          detail: async (id: string) => (id === recentId ? { _id: id } : null),
          createCode: async (options: unknown) => {
            calls.push(options)
            return Buffer.from([255, 216, 255, 224, 0, 1, 255, 217])
          },
        },
        () => platform,
      )
      const article = target === 'announcement'
      const request = {
        action: 'shareCode',
        target,
        ...(article ? { id: recentId } : {}),
        ...context,
      }
      expect(await run(request)).toEqual({ ok: true, data: { base64: '/9j/4AAB/9k=' } })
      expect(calls).toEqual([
        expect.objectContaining({
          scene: article ? recentId : target,
          checkPath: true,
          envVersion: 'release',
        }),
      ])
    },
  )

  it('平台欄位不能授予身分、繞過文章存在性檢查或改寫路由', async () => {
    const serve = (identity: object) =>
      api().createAnnouncementHandler(
        {
          detail: async () => null,
          createCode: async () => {
            throw Error('不應制碼')
          },
        },
        () => identity,
      )
    const request = {
      action: 'shareCode',
      target: 'battle',
      userInfo: platform,
      tcbContext: platform,
    }
    expect(await serve({})(request)).toEqual({ ok: false, code: 'FORBIDDEN' })
    expect(await serve(platform)({ ...request, target: 'announcement', id: olderId })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    })
    for (const extra of [
      { page: 'other' },
      { scene: 'other' },
      { id: olderId },
      { owner: 'other' },
      { envVersion: 'trial' },
    ]) {
      expect(await serve(platform)({ ...request, ...extra })).toEqual({
        ok: false,
        code: 'INVALID_INPUT',
      })
    }
  })
})
