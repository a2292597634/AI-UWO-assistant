import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
const req = createRequire(import.meta.url)
const sub = '../../cloudfunctions/game-announcement-subscriptions/'
const sync = '../../cloudfunctions/game-announcements-sync/'
const templateId = 'fake-valid-template-1234'
const now = Date.parse('2026-12-11T03:00:00Z')
const from = now - 300_000
const env = {
  GAME_ANNOUNCEMENT_EVENTS_FROM: String(from),
  GAME_ANNOUNCEMENT_TEMPLATE_ID: templateId,
  GAME_ANNOUNCEMENT_TITLE_FIELD: 'thing1',
  GAME_ANNOUNCEMENT_TIME_FIELD: 'time4',
  GAME_ANNOUNCEMENT_MINIPROGRAM_STATE: 'formal',
  WX_TRIGGER_API_TOKEN_V0: 'offline',
}
const news = {
  id: '1796885370428028800',
  kind: 'new',
  title: '首次維護',
  publishedAt: now - 180_000,
  detectedAt: now - 60_000,
  contentRevision: 'a'.repeat(64),
}
const edit = {
  ...news,
  id: '1796885370428028801',
  kind: 'update',
  title: '港口公告',
  publishedAt: now - 3600_000,
  detectedAt: now,
}
const trigger = {
  APPID: 'wxd0bc7afdc9cd334a',
  SOURCE: 'wx_trigger',
  ENV: 'uwo-staging-d4guwh8hyd3932655',
}
type RecordData = Record<string, unknown>
function setup() {
  vi.spyOn(Date, 'now').mockReturnValue(now)

  const hooks: { afterPending?: () => Promise<void> } = {}
  const rows = new Map<string, RecordData>()
  const add = (openid: string, extra: RecordData = {}) =>
    rows.set(openid, {
      state: 'pending',
      openid,
      grantedAt: from - 1,
      templateId,
      revision: 1,
      ...extra,
    })
  const remove = Symbol('remove')
  const collection = vi.fn((name: string): RecordData => {
    if (name !== 'game_announcement_subscriptions') throw Error('只讀授權集合')
    return {
      doc: (key: string) => ({
        get: async () => ({ data: rows.get(key) }),
        set: async ({ data }: { data: RecordData }) => rows.set(key, data),
      }),
      add: async ({ data }: { data: RecordData }) => {
        const key = String(data._id)
        if (rows.has(key)) throw Error('duplicate')
        rows.set(key, data)
        return { _id: key }
      },
      where: (condition: RecordData) => ({
        update: async ({ data }: { data: RecordData }) =>
          db.runTransaction(() => {
            const id = String(condition._id)
            const current = rows.get(id)
            if (
              !current ||
              Object.entries(condition).some(([k, v]) => k !== '_id' && current[k] !== v)
            )
              return { stats: { updated: 0 } }
            const merged = { ...current, ...data }
            for (const key of Object.keys(merged)) if (merged[key] === remove) delete merged[key]
            rows.set(id, merged)
            return { stats: { updated: 1 } }
          }),
        orderBy() {
          return this
        },
        field() {
          return this
        },
        limit: (size: number) => ({
          get: async () => {
            const data = [...rows]
              .filter(([, row]) =>
                Object.entries(condition).every(([key, value]) =>
                  typeof value === 'function' ? value(row[key]) : value === row[key],
                ),
              )
              .slice(0, size)
              .map(([_id, row]) => ({ _id, ...row }))
            if (condition.state === 'pending') await hooks.afterPending?.()
            return { data }
          },
        }),
      }),
    }
  })
  const db = {
    collection,
    command: {
      remove: () => remove,
      gt: (min: number) => (n: number) => n > min,
      in: (values: unknown[]) => (value: unknown) => values.includes(value),
      lt: (max: number) => (n: number) => n < max,
    },
    runTransaction: (fn: (tx: object) => unknown) => fn(db),
  }
  const send = vi.fn(async (msg: { touser: string }) => {
    if (rows.get(msg.touser)?.state !== 'sending' || rows.get(msg.touser)?.openid !== '')
      throw Error('必須先交易領取並清除收件人')
    return { errCode: 0 }
  })
  const context: RecordData = { ...trigger }
  const cloud = {
    getWXContext: () => context,
    database: vi.fn(() => db),
    openapi: { subscribeMessage: { send } },
    init: vi.fn(),
  }
  const run = (events: RecordData[], options: RecordData = {}) =>
    req(sync + 'delivery.js').deliverEvents({
      cloud,
      events,
      env,
      deadline: Date.now() + 60000,
      ...options,
    })
  return { add, rows, cloud, context, send, run, hooks }
}

it('兩個獨立部署包共用相同的授權契約，只有採集定時器獲准發送', () => {
  const shared = (dir: string) => readFileSync(req.resolve(dir + 'delivery-shared.js'), 'utf8')
  expect(shared(sync)).toBe(shared(sub))
  expect(req(sync + 'config.json').permissions.openapi).toEqual(['subscribeMessage.send'])
  expect(req(sub + 'config.json')).toEqual({ triggers: [], permissions: { openapi: [] } })
})
it('正式入口按目前開關動態提供模板，舊請求與未明確同意者只訂閱新文', async () => {
  const f = setup()
  const filename = req.resolve(sub + 'index.js')
  const local = createRequire(filename)
  const cfg = { ...env }
  const output: Record<string, (event: object) => Promise<unknown>> = {}
  new Function('exports', 'require', 'process', readFileSync(filename, 'utf8'))(
    output,
    (path: string) => (path === 'wx-server-sdk' ? f.cloud : local(path)),
    { env: cfg },
  )
  Object.assign(f.context, { SOURCE: 'wx_client', OPENID: 'a' })
  for (const value of ['', '1', '0', String(Date.now() + 60000), ' ' + from, from + '.0']) {
    cfg.GAME_ANNOUNCEMENT_EVENTS_FROM = value
    expect(await output.main({ action: 'status' })).toMatchObject({ data: { templateId: '' } })
    expect(await output.main({ action: 'subscribe', revision: 0, templateId })).toMatchObject({
      ok: false,
    })
  }
  cfg.GAME_ANNOUNCEMENT_EVENTS_FROM = String(from)
  expect(await output.main({ action: 'status' })).toMatchObject({ data: { templateId } })
  for (const includeUpdates of [undefined, 'true', true]) {
    f.context.OPENID = 'test' + typeof includeUpdates
    expect(
      await output.main({ action: 'subscribe', revision: 0, templateId, includeUpdates }),
    ).toMatchObject({ data: { state: 'pending' } })
  }
  expect([...f.rows.values()].map((r) => r.includeUpdates)).toEqual([false, false, true])
})
it('不查空輪、無效事件、切換前新文與舊更新，缺少開關或模板不重試', async () => {
  const f = setup()
  for (const events of [
    [],
    [
      { ...news, publishedAt: from - 1 },
      { ...edit, detectedAt: from - 1 },
      { ...news, title: ' ' },
      { ...news, id: 1 },
      { ...news, kind: 'other' },
      { ...news, contentRevision: 'x' },
      { ...news, detectedAt: news.publishedAt - 1 },
      { ...news, detectedAt: Date.now() + 60000 },
    ],
  ]) {
    expect(await f.run(events)).toMatchObject({ complete: true })
  }
  for (const key of ['GAME_ANNOUNCEMENT_TEMPLATE_ID', 'GAME_ANNOUNCEMENT_EVENTS_FROM'])
    expect(await f.run([news], { env: { ...env, [key]: '' } })).toMatchObject({ complete: true })
  expect(f.cloud.database).not.toHaveBeenCalled()
})
it('非可信上下文、無票據或預算不足不查庫，真正未開始保留待辦', async () => {
  const f = setup()
  for (const change of [
    { SOURCE: 'wx_client' },
    { APPID: 'wrong' },
    { FROM_APPID: 'foreign' },
    { OPENID: 'user' },
    { FROM_OPENID: 'user' },
  ]) {
    expect(
      await f.run([news], {
        cloud: { ...f.cloud, getWXContext: () => ({ ...trigger, ...change }) },
      }),
    ).toMatchObject({ complete: false })
  }
  expect(await f.run([news], { env: { ...env, WX_TRIGGER_API_TOKEN_V0: '' } })).toMatchObject({
    notStarted: true,
    complete: false,
  })
  expect(await f.run([news], { deadline: Date.now() + 9999 })).toMatchObject({ complete: false })
  expect(f.cloud.database).not.toHaveBeenCalled()
})
it('按授權時間選最早新文，僅符合改稿的人收原發布時間及更新前綴，重放不重發', async () => {
  const f = setup()
  f.add('old')
  f.add('both', { includeUpdates: true })
  f.add('later', { grantedAt: now - 100_000, includeUpdates: true })
  f.add('edit', { grantedAt: now - 10_000, includeUpdates: true })
  f.add('tooLate', { grantedAt: now, includeUpdates: true })
  f.add('template', { templateId: 'other' })
  for (const state of ['unknown', 'sent', 'sending', 'cancelled']) f.add(state, { state })
  const events = [
    edit,
    { ...news, id: '1796885370428028802', title: '稍晚', publishedAt: now - 60_000 },
    news,
  ]
  expect(await f.run(events)).toMatchObject({ complete: true, sent: 4 })
  for (const touser of ['old', 'both'])
    expect(f.send).toHaveBeenCalledWith(
      expect.objectContaining({ touser, page: expect.stringContaining(news.id) }),
    )
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({ touser: 'later', page: expect.stringContaining(events[1].id) }),
  )
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      touser: 'edit',
      data: {
        thing1: { value: '【更新】港口公告' },
        time4: { value: '2026年12月11日 11:00' },
      },
    }),
  )
  await f.run(events)
  expect(f.send).toHaveBeenCalledTimes(4)
})
it('更新限定明確授權，舊記錄不阻塞；批次上限後留待下輪，回覆不含收件人', async () => {
  const f = setup()
  for (let i = 0; i < 55; i++) f.add('old-' + i)
  for (let i = 0; i < 245; i++) f.add('pending-' + i, { includeUpdates: true })
  const result = await f.run([edit])
  expect(result).toMatchObject({ complete: false, sent: 240 })
  expect(JSON.stringify(result)).not.toContain('pending-')
  expect(await f.run([edit])).toMatchObject({ complete: true, sent: 5 })
  expect(f.send).toHaveBeenCalledTimes(245)
})
it('查庫異常與傳送中斷留待辦，結果不明不重送', async () => {
  const f = setup()
  f.add('a')
  f.cloud.database.mockImplementationOnce(() => {
    throw Error('private')
  })
  expect(await f.run([news])).toMatchObject({ complete: false })
  f.send.mockRejectedValueOnce(Error('private'))
  expect(await f.run([news])).toMatchObject({ complete: false, unknown: 1 })
  expect(await f.run([news])).toMatchObject({ complete: true, sent: 0 })
  expect(f.send).toHaveBeenCalledOnce()
})

it('另一輪領取後退回的同一份授權不會被舊快照誤判已完成', async () => {
  const f = setup()
  f.add('late')
  const db = f.cloud.database()
  const tx = db.runTransaction
  db.runTransaction = (fn) => {
    f.rows.set('late', { ...f.rows.get('late'), revision: 3 })
    db.runTransaction = tx
    return tx(fn)
  }
  expect(await f.run([news])).toMatchObject({ complete: false })
  expect(f.send).not.toHaveBeenCalled()
  expect(await f.run([news])).toMatchObject({ complete: true, sent: 1 })
})
it('交易回執遺失不重用已領取的授權，取消與撤銷更新選項可在交易中攔截', async () => {
  const f = setup()
  f.add('claimed', { includeUpdates: true })
  const db = f.cloud.database()
  const tx = db.runTransaction
  db.runTransaction = async (fn) => {
    await tx(fn)
    db.runTransaction = tx
    throw Error('回執遺失')
  }
  expect(await f.run([edit])).toMatchObject({ complete: false })
  expect(f.rows.get('claimed')).toMatchObject({ state: 'sending', openid: '' })
  expect(await f.run([edit])).toMatchObject({ complete: false })
  expect(await f.run([{ ...edit, contentRevision: 'b'.repeat(64) }])).toMatchObject({
    complete: true,
  })
  vi.mocked(Date.now).mockReturnValue(now + 120_000)
  f.add('cancel', { includeUpdates: true })
  f.add('withdraw', { includeUpdates: true })
  db.runTransaction = (fn) => {
    f.rows.set('cancel', { ...f.rows.get('cancel'), state: 'cancelled' })
    f.rows.set('withdraw', { ...f.rows.get('withdraw'), includeUpdates: false })
    return tx(fn)
  }
  expect(await f.run([edit])).toMatchObject({ complete: true, sent: 0 })
  expect(f.send).not.toHaveBeenCalled()
})

it.each(['復核前', '復核後', '改稿查詢前'])(
  'A 在 B %s退回，同一授權只送一次且新文優先',
  async (timing) => {
    const f = setup()
    const mixed = timing === '改稿查詢前'
    const events = mixed ? [edit, news] : [news]
    f.add('a', { includeUpdates: mixed })
    const db = f.cloud.database()
    const tx = db.runTransaction
    let release!: () => void
    const wait = new Promise<void>((resolve) => {
      release = resolve
    })
    let markClaimed!: () => void
    const claimed = new Promise<void>((resolve) => {
      markClaimed = resolve
    })
    db.runTransaction = async (fn) => {
      const result = await tx(fn)
      db.runTransaction = tx
      markClaimed()
      await wait
      return result
    }
    const first = f.run(events)
    await claimed
    expect(f.rows.get('a')).toMatchObject({ state: 'sending', openid: '' })
    const finishFirst = async () => {
      vi.mocked(Date.now).mockReturnValue(now + 50_000)
      release()
      await first
      delete f.hooks.afterPending
    }
    vi.mocked(Date.now).mockReturnValue(now + 10_000)
    if (timing !== '復核後') f.hooks.afterPending = finishFirst
    const second = await f.run(events)
    if (timing === '復核後') await finishFirst()
    expect(await first).toMatchObject({ complete: false, deferred: 1 })
    if (mixed) {
      expect(second).toMatchObject({ complete: true, sent: 1 })
      expect(f.send).toHaveBeenCalledWith(
        expect.objectContaining({ page: expect.stringContaining(news.id) }),
      )
      expect(await f.run(events)).toMatchObject({ complete: true, sent: 0 })
      expect(f.send).toHaveBeenCalledOnce()
      return
    }
    expect(second).toMatchObject({ complete: false, sent: 0 })
    expect(f.rows.get('a')).toMatchObject({ state: 'pending', openid: 'a' })
    expect(await f.run([news])).toMatchObject({ complete: true, sent: 1 })
    expect(await f.run([news])).toMatchObject({ complete: true, sent: 0 })
    expect(f.send).toHaveBeenCalledOnce()
  },
)

it('第一次讀訂閱清單已失敗可標記為未開始，進入交易後不允許撤銷啟動記號', async () => {
  const f = setup()
  f.add('update', { includeUpdates: true })
  f.hooks.afterPending = async () => {
    throw Error('讀取不完整')
  }
  expect(await f.run([edit])).toMatchObject({ complete: false, notStarted: true })
  expect(f.send).not.toHaveBeenCalled()
  f.hooks.afterPending = undefined
  f.send.mockRejectedValueOnce(Error('傳輸中斷'))
  expect((await f.run([edit])).notStarted).not.toBe(true)
  expect(f.send).toHaveBeenCalledTimes(1)
})

it('兩名投遞者讀到同一份舊授權時，條件寫入只准一個人發送', async () => {
  const f = setup()
  f.add('once', { includeUpdates: true })
  await Promise.all([f.run([news]), f.run([news])])
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.rows.get('once')).toMatchObject({ state: 'sent', openid: '', revision: 3 })
})
