import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
const req = createRequire(import.meta.url)
const sub = '../../cloudfunctions/game-announcement-subscriptions/'
it('已停用的正式入口不發送、不登記、不顯示新訂閱，既有待發仍可取消', async () => {
  const context = {
    SOURCE: 'wx_trigger',
    APPID: 'wxd0bc7afdc9cd334a',
    ENV: 'uwo-staging-d4guwh8hyd3932655',
    OPENID: '',
  }
  const docs = new Map<string, Record<string, unknown>>()
  const set = vi.fn(async (key: string, { data }: { data: Record<string, unknown> }) => {
    docs.set(key, data)
  })
  const collection = vi.fn(() => ({
    where: (filter: { _id: string; revision: number; state: string }) => ({
      update: async (value: { data: Record<string, unknown> }) => {
        const prior = docs.get(filter._id)
        if (prior?.revision !== filter.revision || prior?.state !== filter.state)
          return { stats: { updated: 0 } }
        await set(filter._id, value)
        return { stats: { updated: 1 } }
      },
    }),
    doc: (key: string) => ({
      get: async () => ({ data: docs.get(key) ?? null }),
      set: (value: { data: Record<string, unknown> }) => set(key, value),
    }),
  }))
  const send = vi.fn()
  const db = { collection, runTransaction: (cb: (tx: object) => unknown) => cb(db) }
  const cloud = {
    getWXContext: () => context,
    database: () => db,
    init: vi.fn(),
    openapi: { subscribeMessage: { send } },
  }
  const cfg = {
    GAME_ANNOUNCEMENT_TEMPLATE_ID: 'fake-valid-template-1234',
    GAME_ANNOUNCEMENT_TITLE_FIELD: 'thing1',
    GAME_ANNOUNCEMENT_TIME_FIELD: 'time2',
    GAME_ANNOUNCEMENT_MINIPROGRAM_STATE: 'formal',
    WX_TRIGGER_API_TOKEN_V0: 'offline',
  }
  const entry = req('node:fs').readFileSync(req.resolve(sub + 'index.js'), 'utf8')
  const output: Record<
    string,
    (event: object, context?: object) => Promise<{ data: { state: string } }>
  > = {}
  const local = createRequire(req.resolve(sub + 'index.js'))
  const boot = new Function('exports', 'require', 'process', entry)
  boot(output, (path: string) => (path === 'wx-server-sdk' ? cloud : local(path)), { env: cfg })
  const main = output.main
  const response = await main(
    { Type: 'timer', TriggerName: 'game-announcement-reminders', Time: new Date().toISOString() },
    {
      request_id: 'sample',
      function_name: 'game-announcement-subscriptions',
      time_limit_in_ms: 60000,
    },
  )
  expect(response).toMatchObject({ ok: true, data: { paused: true } })
  expect(collection).not.toHaveBeenCalled()
  Object.assign(context, { SOURCE: 'wx_client', OPENID: 'local-test' })
  expect(await main({ action: 'status' })).toMatchObject({
    ok: true,
    data: { templateId: '', state: 'idle' },
  })
  expect(
    await main({ action: 'subscribe', templateId: cfg.GAME_ANNOUNCEMENT_TEMPLATE_ID, revision: 0 }),
  ).toMatchObject({ ok: false, code: 'TEMPLATE_UNAVAILABLE' })
  expect(set).not.toHaveBeenCalled()
  const key = req('node:crypto')
    .createHash('sha256')
    .update(context.APPID + ':' + context.OPENID)
    .digest('hex')
  const item = {
    state: 'pending',
    revision: 1,
    templateId: cfg.GAME_ANNOUNCEMENT_TEMPLATE_ID,
    openid: 'local-test',
  }
  docs.set(key, item)
  context.OPENID = 'other'
  expect(await main({ action: 'cancel', revision: 1 })).toMatchObject({ ok: false })
  expect(docs.get(key)).toEqual(item)
  expect(set).not.toHaveBeenCalled()
  context.OPENID = 'local-test'
  expect((await main({ action: 'status' })).data).toMatchObject({
    state: 'pending',
    templateId: '',
  })
  expect((await main({ action: 'cancel', revision: 1 })).data.state).toBe('idle')
  expect(docs.get(key)).toMatchObject({ state: 'cancelled', openid: '' })
  expect(send).not.toHaveBeenCalled()
  expect(req(sub + 'config.json').triggers).toEqual([])
})
