import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const subs = () => require('../../cloudfunctions/game-announcement-subscriptions/service.js')
const worker = () => require('../../cloudfunctions/game-announcement-subscriptions/worker.js')
const templateId = 'fixture-template-00000001'
const grantTime = Date.parse('2026-12-11T03:00:00Z')
const config = { templateId, titleField: 'thing1', timeField: 'time4', state: 'developer' }
const id = '1796885370428028800'

interface Row {
  _id?: string
  openid: string
  templateId: string
  state: string
  revision: number
  grantedAt: number
  attemptedAt?: number
}

function memoryStore() {
  let record: Row | undefined
  return {
    expiredSending: async () => [],
    read: async () => record,
    transaction: async (_key: string, update: (row?: Row) => Row | undefined) => {
      const next = update(record)
      if (next) record = next
      return record
    },
  }
}

describe('遊戲公告一次性訂閱', () => {
  it('模板 A 切至 B 仍可取消 A，恢復 A 排程不可發送，新授權不受舊修訂影響', async () => {
    const store = memoryStore()
    const a = subs().createSubscriptions(store, config, () => grantTime)
    const other = { ...config, templateId: 'fixture-template-00000002' }
    const b = subs().createSubscriptions(store, other, () => grantTime)
    await a({ action: 'subscribe', templateId, revision: 0 }, 'user')
    expect((await b({ action: 'status' }, 'user')).data).toMatchObject({
      state: 'pending',
      templateId: '',
      revision: 1,
    })
    expect((await b({ action: 'cancel', revision: 1 }, 'user')).data).toMatchObject({
      state: 'idle',
      revision: 2,
    })
    expect(await store.read()).toMatchObject({ state: 'cancelled', openid: '', templateId })
    let sent = 0
    const deliver = worker().createDelivery(
      {
        ...store,
        announcements: async () => [
          { _id: id, title: '公告', firstSeenAt: grantTime + 5, publishedAt: grantTime },
        ],
        pending: async () => [{ ...(await store.read()), _id: 'k' }],
      },
      config,
      async () => {
        sent++
        return { errCode: 0 }
      },
      () => grantTime + 10,
    )
    await deliver(grantTime + 60_000)
    expect(sent).toBe(0)
    await b({ action: 'subscribe', revision: 2, templateId: other.templateId }, 'user')
    expect(await a({ action: 'cancel', revision: 1 }, 'user')).toEqual({
      ok: false,
      code: 'REVISION_CONFLICT',
    })
    expect(await store.read()).toMatchObject({
      state: 'pending',
      revision: 3,
      templateId: other.templateId,
    })
  })
  it('舊模板正在發送時不得宣稱已取消，也不能改成另一個模板領取', async () => {
    const store = memoryStore()
    const b = subs().createSubscriptions(
      store,
      { ...config, templateId: 'fixture-template-00000002' },
      () => grantTime + 20,
    )
    await store.transaction('k', () => ({
      state: 'sending',
      openid: 'user',
      revision: 2,
      attemptedAt: grantTime,
      grantedAt: grantTime - 1,
      templateId,
    }))
    expect((await b({ action: 'status' }, 'user')).data.state).toBe('sending')
    expect(await b({ action: 'cancel', revision: 2 }, 'user')).toEqual({
      ok: false,
      code: 'ALREADY_SENDING',
    })
    expect(await store.read()).toMatchObject({ state: 'sending', revision: 2, openid: 'user' })
  })
  it('配接新端 78825 的公告名稱與發布時間', () => {
    const profile = require('../../cloudfunctions/game-announcement-subscriptions/template-config.example.json')
    expect(profile).toMatchObject({
      appId: 'wxd0bc7afdc9cd334a',
      templateNumber: 78825,
      kind: 'once',
    })
    expect(subs().readConfig(profile.envVariables)).toEqual({
      templateId: 'OKG79eL52OGyshYMAjR2kbRCNJudAyTi9Urd9IOQ7fg',
      titleField: 'thing1',
      timeField: 'time4',
      categoryField: undefined,
      state: 'developer',
    })
  })

  it('只有完整模板及實際欄位配置能啟用發送', () => {
    const env = {
      GAME_ANNOUNCEMENT_TEMPLATE_ID: templateId,
      GAME_ANNOUNCEMENT_TITLE_FIELD: 'thing1',
      GAME_ANNOUNCEMENT_TIME_FIELD: 'time4',
      GAME_ANNOUNCEMENT_MINIPROGRAM_STATE: 'developer',
    }
    expect(subs().readConfig(env)).toMatchObject(config)
    expect(subs().readConfig({ ...env, GAME_ANNOUNCEMENT_TIME_FIELD: '发布时间' })).toBeNull()
    expect(subs().readConfig({ ...env, GAME_ANNOUNCEMENT_CATEGORY_FIELD: 'thing1' })).toBeNull()
  })

  it('同一授權只登記一次，取消後的舊請求不能重新開啟', async () => {
    const store = memoryStore()
    const serve = subs().createSubscriptions(store, config, () => grantTime)
    const request = { action: 'subscribe', revision: 0, templateId }
    await expect(serve(request, 'user-1')).resolves.toMatchObject({
      ok: true,
      data: { state: 'pending', revision: 1 },
    })
    await serve(request, 'user-1')
    expect((await store.read())?.revision).toBe(1)
    await expect(serve({ action: 'cancel', revision: 1 }, 'user-1')).resolves.toMatchObject({
      data: { state: 'idle', revision: 2 },
    })
    await expect(serve(request, 'user-1')).resolves.toMatchObject({ data: { state: 'idle' } })
  })

  it('模板未完成配置時不接受新訂閱', async () => {
    const store = memoryStore()
    const serve = subs().createSubscriptions(store, null, () => grantTime)
    const result = await serve({ action: 'subscribe', revision: 0, templateId }, 'user-1')
    expect(result.ok).toBe(false)
    expect(await store.read()).toBeUndefined()
  })

  it('不同模板的授權不會套入目前公告模板', async () => {
    const store = memoryStore()
    const serve = subs().createSubscriptions(store, config, () => grantTime)
    await expect(
      serve({ action: 'subscribe', revision: 0, templateId: 'other-template' }, 'user-1'),
    ).resolves.toMatchObject({ ok: false })
    expect(await store.read()).toBeUndefined()
  })

  it('只選授權後發現的新公告，改稿和歷史資料不補發', () => {
    const older = {
      _id: '1796798380990030709',
      firstSeenAt: grantTime + 60_000,
      publishedAt: grantTime - 120_000,
    }
    const edited = {
      _id: '1796777766421021254',
      firstSeenAt: grantTime - 60_000,
      publishedAt: grantTime - 60_000,
      checkedAt: grantTime + 120_000,
    }
    const eligible = { _id: id, firstSeenAt: grantTime + 300_000, publishedAt: grantTime + 120_000 }
    expect(worker().selectAnnouncement([older, edited, eligible], grantTime)).toEqual(eligible)
    expect(worker().selectAnnouncement([older, edited], grantTime)).toBeUndefined()
  })

  it('排程重跑不重發結果未知的通知，通知直達該篇公告', async () => {
    const store = memoryStore()
    const serve = subs().createSubscriptions(store, config, () => grantTime)
    await serve({ action: 'subscribe', revision: 0, templateId }, 'user-1')
    const article = {
      _id: id,
      title: '港口維護公告',
      firstSeenAt: grantTime + 120_000,
      publishedAt: grantTime + 60_000,
    }
    const payloads: Array<Record<string, unknown>> = []
    const delivery = {
      ...store,
      announcements: async () => [article],
      pending: async () => [{ ...(await store.read()), _id: 'owner-key' }],
    }
    const run = worker().createDelivery(
      delivery,
      config,
      async (payload: Record<string, unknown>) => {
        payloads.push(payload)
        throw new Error('傳送結果未知')
      },
      () => grantTime + 150_000,
    )
    await run(grantTime + 210_000)
    await run(grantTime + 270_000)

    expect(payloads).toEqual([
      {
        touser: 'user-1',
        templateId,
        page: 'subpkg-game-announcements/pages/detail/index?id=' + id,
        miniprogramState: 'developer',
        lang: 'zh_TW',
        data: { thing1: { value: '港口維護公告' }, time4: { value: '2026年12月11日 12:01' } },
      },
    ])
    expect((await store.read())?.state).toBe('unknown')
  })
})

describe('公告提醒微信 Timer 入口', () => {
  const appId = 'wxd0bc7afdc9cd334a'
  const platform = { APPID: appId, SOURCE: 'wx_trigger' }
  const context = {
    function_name: 'game-announcement-subscriptions',
    request_id: 'fixture-request',
    time_limit_in_ms: 60000,
  }
  const event = {
    TriggerName: 'game-announcement-reminders',
    Type: 'timer',
    Time: '2026-12-11T03:00:00Z',
  }

  it.each(['60000', NaN, Infinity])('不接受無效計時預算 %s', async (limit) => {
    const handler = subs().createSubscriptionHandler({
      getContext: () => platform,
      hasApiToken: () => true,
      deliver: async () => {
        throw new Error('禁止領取')
      },
      log: { warn: () => {} },
    })
    expect(await handler(event, { ...context, time_limit_in_ms: limit })).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    })
  })

  it('可信微信 Timer 有平台票據才開始領取，記錄固定原因', async () => {
    const warnings: string[] = []
    const handler = subs().createSubscriptionHandler({
      getContext: () => platform,
      subscribe: async () => {
        throw new Error('不應呼叫登記服務')
      },
      deliver: async (deadline: number) => ({ deadline }),
      hasApiToken: () => false,
      now: () => grantTime,
      log: { warn: (code: string) => warnings.push(code) },
    })
    await expect(handler(event, context)).resolves.toEqual({
      ok: false,
      code: 'WECHAT_CONTEXT_UNAVAILABLE',
    })
    expect(warnings).toContain('WECHAT_CONTEXT_UNAVAILABLE')
  })

  it('跨 App 轉發不能冒用新端 Timer，可信觸發可以執行', async () => {
    let source = { ...platform, FROM_APPID: 'wx8f961bcd8b26996a' }
    const handler = subs().createSubscriptionHandler({
      getContext: () => source,
      subscribe: async () => {
        throw new Error('不應呼叫登記服務')
      },
      deliver: async (deadline: number) => ({ deadline }),
      hasApiToken: () => true,
      now: () => grantTime,
      log: { info: () => {}, warn: () => {} },
    })
    await expect(handler(event, context)).resolves.toEqual({ ok: false, code: 'FORBIDDEN' })
    source = { ...platform, FROM_APPID: '' }
    await expect(handler(event, context)).resolves.toEqual({
      ok: true,
      data: { deadline: grantTime + 60000 },
    })
  })
})

it('公告單輪有足夠時間時繼續消化超過 24 人的訂閱，不必等下一次同步', async () => {
  const rows = new Map<string, Row>()
  for (let i = 0; i < 55; i++)
    rows.set(String(i), {
      openid: 'user-' + i,
      templateId,
      state: 'pending',
      revision: 1,
      grantedAt: grantTime,
    })
  const recipients: string[] = []
  const store = {
    expiredSending: async () => [],
    announcements: async () => [
      { _id: id, title: '更新', firstSeenAt: grantTime + 30000, publishedAt: grantTime },
    ],
    pending: async (_: string, _cutoff: number, limit: number) =>
      [...rows]
        .filter(([, row]) => row.state === 'pending')
        .slice(0, limit)
        .map(([_id, row]) => ({ ...row, _id })),
    transaction: async (key: string, update: (row: Row) => Row | undefined) => {
      const value = update(rows.get(key)!)
      if (value) rows.set(key, value)
      return value
    },
  }
  const deliver = worker().createDelivery(
    store,
    config,
    async ({ touser }: { touser: string }) => {
      recipients.push(touser)
      return { errCode: 0 }
    },
    () => grantTime + 60000,
  )
  expect(await deliver(grantTime + 120000)).toEqual({ sent: 55, failed: 0, unknown: 0 })
  expect(new Set(recipients).size).toBe(55)
  expect(await deliver(grantTime + 120000)).toEqual({ sent: 0, failed: 0, unknown: 0 })
})
