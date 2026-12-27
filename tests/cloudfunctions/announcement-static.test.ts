import { createRequire } from 'node:module'
import { it, expect, vi } from 'vitest'
const req = createRequire(import.meta.url)
const root = '../../cloudfunctions/game-announcements-sync/'
const id = '1796885370428028800'
const old = '1796885370428028801'
const now = Date.parse('2026-12-27T08:00:00+08:00')
const article = (key: string, title = '維護公告', publishedAt = now - 1000) => ({
  id: key,
  title,
  publishedAt,
  body: [{ type: 'text', text: '遊戲更新' }],
  searchText: title + ' 遊戲更新',
})
function setup() {
  const { seed, collect, flush, withdraw } = req(root + 'static.js')
  const files = new Map<string, unknown>()
  const get = vi.fn(async (path: string) => {
    if (!files.has(path)) throw Error('missing ' + path)
    return structuredClone(files.get(path))
  })
  const put = vi.fn(async (path: string, data: unknown) => {
    files.set(path, structuredClone(data))
  })
  const store = { get, put, claim: async () => {} }
  return {
    files,
    store,
    seed: (rows: unknown[]) => seed(store, rows, now),
    collect,
    flush,
    withdraw,
  }
}
it('用已匯出公告建基線，公開檔只含公告，保留舊文、搜尋與文章版本，無待推送', async () => {
  const f = setup()
  await f.seed([{ ...article(old, '歷史', now - 8000), openid: 'private', _id: old }, article(id)])
  const pointer = (await f.store.get('version.json')) as { current: string }
  expect(pointer.current).toMatch(/^[a-f0-9]{64}$/)
  const list = (await f.store.get('list-' + pointer.current + '.json')) as {
    items: { id: string; contentRevision: string }[]
  }
  expect(list.items.map((x) => x.id)).toEqual([id, old])
  expect(
    await f.store.get('articles/' + id + '-' + list.items[0].contentRevision + '.json'),
  ).toMatchObject({ body: article(id).body })
  expect(await f.store.get('search-' + pointer.current + '.json')).toMatchObject({
    items: [
      { id, text: '維護公告 遊戲更新' },
      { id: old, text: '歷史 遊戲更新' },
    ],
  })
  expect(await f.store.get('private/state.json')).toMatchObject({ pending: [] })
  expect(JSON.stringify([...f.files])).not.toContain('private"')
})

async function initialized() {
  const f = setup()
  const rows = new Map(
    [article(id), article(old, '已存歷史', now - 5000)].map((item) => [item.id, item]),
  )
  await f.seed([...rows.values()])
  const readArticle = vi.fn(async (key: string) => rows.get(key))
  const deliver = vi.fn(async (_events: unknown[]) => ({ complete: true }))
  const run = async (at = now + 900000, from = now) =>
    f.collect({
      store: f.store,
      ids: [...rows.keys()],
      readArticle,
      now: at,
      deadline: Infinity,
      from,
      deliver,
      visible: async () => true,
    })
  f.store.put.mockClear()
  return { ...f, rows, readArticle, deliver, run }
}
it('相同及舊文改稿的空輪只取最新正文，不執行投遞，也不刷新檔案', async () => {
  const f = await initialized()
  f.rows.set(old, article(old, '不應讀取的舊稿', now - 5000))
  await f.run()
  expect(f.readArticle.mock.calls).toEqual([[id]])
  expect(f.store.put).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})
it('新增優先、失敗留到下輪，舊文不比對，重送排程不再通知', async () => {
  const f = await initialized(),
    key = '1796885370428028802'
  f.rows.set(key, article(key, '新公告', now + 20000))
  f.rows.set(id, article(id, '原先最新的公告也改稿了'))
  expect(await f.run()).toMatchObject({ saved: 1 })
  expect(f.readArticle.mock.calls).toEqual([[key]])
  expect(f.deliver).toHaveBeenCalledWith([
    expect.objectContaining({ kind: 'new', id: key, title: '新公告', detectedAt: now + 900000 }),
  ])
  await f.run(now + 1800000)
  expect(f.deliver).toHaveBeenCalledTimes(1)
})
it('純樣式及換行更新檔案，不消耗訂閱；變更文字才提醒，持續投遞使用原事件', async () => {
  const f = await initialized()
  f.rows.set(id, { ...article(id), body: [{ type: 'text', text: '遊戲\n更新' }] })
  await f.run()
  expect(f.deliver).not.toHaveBeenCalled()
  f.rows.set(id, article(id, '維護時段更新'))
  f.deliver.mockResolvedValueOnce({ complete: false })
  await f.run(now + 1800000)
  expect(f.deliver).toHaveBeenCalledWith([
    expect.objectContaining({ kind: 'update', id, detectedAt: now + 1800000 }),
  ])
  await f.run(now + 2700000)
  expect(f.deliver.mock.calls[0]).toEqual(f.deliver.mock.calls[1])
  await f.run(now + 3600000)
  expect(f.deliver).toHaveBeenCalledTimes(2)
})
it('快照中斷先恢復公開清單，正文可見後才推送，絕不把私有佇列放在公開檔', async () => {
  const f = await initialized(),
    key = '1796885370428028802'
  f.rows.set(key, article(key, '新公告', now + 20000))
  const original = f.store.put.getMockImplementation()!
  f.store.put.mockImplementation(async (path, data) => {
    if (path === 'version.json') throw Error('stop')
    return original(path, data)
  })
  await expect(f.run()).rejects.toThrow()
  expect(f.deliver).not.toHaveBeenCalled()
  f.store.put.mockImplementation(original)
  await f.run(now + 1800000)
  expect(f.deliver).toHaveBeenCalledTimes(1)
  for (const [path, value] of f.files)
    if (!path.startsWith('private/')) expect(JSON.stringify(value)).not.toContain('pending')
})

it('官方列表消失不等於撤回，經核實撤回後從舊版清單、正文、搜尋、分享及歷史回退中移除', async () => {
  const f = await initialized()
  const legacy = req('../../cloudfunctions/game-announcements/static.js').createReader(f.store.get)
  f.rows.delete(id)
  await f.run()
  expect(await legacy.detail(id)).toMatchObject({ _id: id, title: '維護公告' })
  expect(
    (await legacy.list({ searchPattern: '遊戲', limit: 21 })).map((r: { _id: string }) => r._id),
  ).toEqual([id, old])
  expect(await legacy.list({ cursor: { id, publishedAt: now - 1000 }, limit: 21 })).toMatchObject([
    { _id: old },
  ])
  expect(await legacy.list({ searchPattern: '\\.', limit: 21 })).toEqual([])
  await f.collect({
    store: f.store,
    ids: [id, old],
    readArticle: f.readArticle,
    now: now + 1800000,
    deadline: Infinity,
    from: now,
    withdrawn: [id],
    deliver: f.deliver,
    visible: async () => true,
  })
  expect(await legacy.detail(id)).toBeNull()
  expect(await legacy.list({ searchPattern: '維護', limit: 21 })).toEqual([])
  expect(await f.store.get('version.previous.json')).toMatchObject({ withdrawn: [id] })
  expect(f.deliver).not.toHaveBeenCalled()
})
it('發佈未能讀回不觸庫，原有權益延後，核實撤回後不再發送', async () => {
  const f = await initialized()
  f.rows.set(id, article(id, '改稿'))
  const blocked = {
    store: f.store,
    ids: [id],
    readArticle: f.readArticle,
    now: now + 900000,
    deadline: Infinity,
    from: now,
    deliver: f.deliver,
    visible: async () => false,
  }
  expect(await f.collect(blocked)).toMatchObject({ queued: 1 })
  expect(f.deliver).not.toHaveBeenCalled()
  await f.collect({ ...blocked, withdrawn: [id], now: now + 1800000, visible: async () => true })
  expect(f.deliver).not.toHaveBeenCalled()
})
it('未啟用提醒時正常更新；後續啟用不補發，較早時間的漏收稿不消耗授權', async () => {
  const f = await initialized()
  f.rows.set(id, article(id, '先同步改稿'))
  await f.run(now + 900000, 0)
  f.rows.set('1796885370428028802', article('1796885370428028802', '回填', now - 8000))
  await f.run(now + 1800000)
  expect(f.deliver).not.toHaveBeenCalled()
})
it('圖片位置、內容變更可更新推送；忽略空白與粗體，版本清單仍會更新', async () => {
  const f = await initialized()
  const row = {
    ...article(id),
    body: [{ name: 'b', children: [{ type: 'text', text: '遊戲更新' }] }],
  }
  f.rows.set(id, row as unknown as ReturnType<typeof article>)
  await f.run()
  expect(f.deliver).not.toHaveBeenCalled()
  f.rows.set(id, {
    ...row,
    body: [
      {
        name: 'img',
        attrs: { src: 'https://static-bbs.line.games/floor/bbs/article/20261226/event.png' },
      },
    ],
  } as unknown as ReturnType<typeof article>)
  await f.run(now + 1800000)
  expect(f.deliver).toHaveBeenCalledTimes(1)
  const head = (await f.store.get('version.json')) as { current: string }
  expect(await f.store.get('list-' + head.current + '.json')).toMatchObject({
    items: [{ id, updatedAt: now + 1800000 }, { id: old }],
  })
})

it('待發更新連改兩次只發最新有效版本，已還原的未公開改稿不消耗授權', async () => {
  for (const revert of [true, false]) {
    const f = await initialized()
    const options = {
      store: f.store,
      ids: [id],
      readArticle: f.readArticle,
      now: now + 900000,
      deadline: Infinity,
      from: now,
      deliver: f.deliver,
      visible: async () => false,
    }
    f.rows.set(id, article(id, '中間版本'))
    expect(await f.collect(options)).toMatchObject({ queued: 1 })
    f.rows.set(id, article(id, revert ? '維護公告' : '新時間'))
    await f.run(now + 1800000)
    expect(f.deliver).toHaveBeenCalledTimes(revert ? 0 : 1)
    if (!revert)
      expect(f.deliver).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'update', title: '新時間', detectedAt: now + 1800000 }),
      ])
  }
})
it('尚未公開的新文隨修訂換標題，原先一次性授權不改資格時間，不誤報舊標題', async () => {
  const f = await initialized(),
    key = '1796885370428028802'
  f.rows.set(key, article(key, '初版', now + 1000))
  await f.collect({
    store: f.store,
    ids: [key],
    readArticle: f.readArticle,
    now: now + 900000,
    deadline: Infinity,
    from: now,
    deliver: f.deliver,
    visible: async () => false,
  })
  f.rows.set(key, article(key, '新版', now + 1000))
  await f.run(now + 1800000)
  expect(f.deliver.mock.calls[0][0][0]).toMatchObject({
    title: '新版',
    kind: 'new',
    detectedAt: now + 900000,
  })
  expect(JSON.stringify(f.deliver.mock.calls)).not.toContain('初版')
})
it('無關時段與無事件的歷史回退不更改授權，上一版指標保留原發佈時間', async () => {
  const f = await initialized()
  f.rows.set(id, article(id, '更新'))
  await f.run()
  expect(await f.store.get('version.previous.json')).toMatchObject({ at: now })
})

it('大量新公告拆成有限批次，某篇發布尚未生效時保留它和後續，不重播已完成批次', async () => {
  const f = await initialized()
  for (let i = 2; i < 40; i++) {
    const key = String(BigInt(id) + BigInt(i))
    f.rows.set(key, article(key, '公告 ' + i, now + i * 1000))
  }
  const batches: string[][] = []
  const visible = vi.fn(async (_v: string, events: { id: string }[]) => {
    batches.push(events.map((e) => e.id))
    return batches.length !== 2
  })
  const res = await f.collect({
    store: f.store,
    ids: [...f.rows.keys()],
    readArticle: f.readArticle,
    now: now + 900000,
    deadline: Infinity,
    from: now,
    deliver: f.deliver,
    visible,
  })
  expect(res.queued).toBeGreaterThan(0)
  expect(batches[0].length).toBeLessThanOrEqual(8)
  await f.run(now + 1800000)
  const sent = f.deliver.mock.calls.flatMap((call) => call[0] as { id: string }[])
  expect(sent).toHaveLength(38)
  expect(new Set(sent.map((event) => event.id)).size).toBe(38)
})
it('同一執行個體不讓兩輪共用舊基線，撞期不覆寫撤回與待辦', async () => {
  const f = await initialized()
  let resume!: () => void
  const hold = new Promise<void>((resolve) => {
    resume = resolve
  })
  let enter!: () => void
  const ready = new Promise<void>((resolve) => {
    enter = resolve
  })
  f.readArticle.mockImplementationOnce(async () => {
    enter()
    await hold
    return article(id, '修改中')
  })
  const writing = f.run()
  await ready
  try {
    expect(await f.run(now + 1800000)).toMatchObject({ deferred: 1, saved: 0 })
  } finally {
    resume()
    await writing
  }
  expect(f.deliver).toHaveBeenCalledTimes(1)
})

it('原文更改發布時間不改變既有順序及時間；最新文章表格只移動欄位邊界仍屬實質修訂', async () => {
  const f = await initialized()
  const table = (values: string[]) => ({
    ...article(id),
    body: [
      {
        name: 'table',
        children: [
          {
            name: 'tr',
            children: values.map((text) => ({ name: 'td', children: [{ type: 'text', text }] })),
          },
        ],
      },
    ],
  })
  f.rows.set(id, table(['1', '23']) as unknown as ReturnType<typeof article>)
  await f.run()
  f.rows.set(id, { ...table(['12', '3']), publishedAt: now + 5000 } as unknown as ReturnType<
    typeof article
  >)
  await f.run(now + 1800000)
  expect(f.deliver).toHaveBeenCalledTimes(2)
  expect(f.deliver.mock.calls[1][0][0]).toMatchObject({ publishedAt: now - 1000, kind: 'update' })
  f.rows.set(id, { ...table(['12', '3']), publishedAt: now - 900000 } as unknown as ReturnType<
    typeof article
  >)
  expect(await f.run(now + 2700000)).toMatchObject({ saved: 0 })
})
it('改稿尚未觸及訂閱庫即缺票，後續還原不產生通知', async () => {
  const f = await initialized()
  f.rows.set(id, article(id, '修改中'))
  f.deliver.mockResolvedValueOnce({ complete: false, notStarted: true } as { complete: boolean })
  await f.run()
  f.rows.set(id, article(id))
  expect(await f.run(now + 1800000)).toMatchObject({ queued: 0 })
  expect(f.deliver).toHaveBeenCalledTimes(1)
})

it('空輪不爭用跨實例發布權，只有發現新稿後才嘗試。另一輪持有時不發布清單、不投遞', async () => {
  const f = await initialized()
  const claim = vi.fn(async () => {
    throw Error('其他實例仍在發布')
  })
  Object.assign(f.store, { claim })
  await f.run()
  expect(claim).not.toHaveBeenCalled()
  const before = await f.store.get('version.json')
  f.rows.set(id, article(id, '改稿'))
  await expect(f.run(now + 1800000)).rejects.toThrow('其他實例')
  expect(claim).toHaveBeenCalled()
  expect(await f.store.get('version.json')).toEqual(before)
  expect(f.deliver).not.toHaveBeenCalled()
})
it('重入已啟動的未完成待辦仍先取得發布權才能查詢訂閱', async () => {
  const f = await initialized()
  f.rows.set(id, article(id, '改稿'))
  f.deliver.mockResolvedValueOnce({ complete: false })
  expect(await f.run()).toMatchObject({ queued: 1 })
  Object.assign(f.store, {
    claim: async () => {
      throw Error('正在處理')
    },
  })
  await expect(f.run(now + 1800000)).rejects.toThrow('正在處理')
  expect(f.deliver).toHaveBeenCalledTimes(1)
})
