import { forecastMajorEvents } from '../../miniprogram/subpkg-trade/domain/major-event-forecast'
import type { RuntimeMajorEventReference } from '../../miniprogram/contracts/runtime-data'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMajorEventReminderService } from '../../miniprogram/runtime/major-event-reminder-service'
import { createMajorEventReminderPlatform } from '../../miniprogram/runtime/major-event-reminder-platform'
import {
  createMajorEventReminderController,
  type ReminderLocalOperation,
} from '../../miniprogram/subpkg-trade/controllers/major-event-reminder-controller'
import {
  configured,
  event,
  load,
  memoryRepository,
  reference,
  require as requireCloud,
} from '../major-event-reminder/helpers'
const nextEvent = (now: number) =>
  forecastMajorEvents(reference as RuntimeMajorEventReference, {
    nowUnixSeconds: now,
    horizonHours: 168,
  }).find((item) => item.triggerAtUnixSeconds > now + 10800 && item.key !== event.key)!
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({
  subscriptionAdUnits: { majorEvent: 'adunit-major', announcement: 'adunit-news' },
}))
const templates = ([10800, 3600, 600] as const).map((leadSeconds, i) => ({
  leadSeconds,
  templateId: String(i + 1).repeat(43),
  title: `標題${i}`,
  fields: [
    { source: 'start', key: 'time1', type: 'time' },
    { source: 'activity', key: 'thing1', type: 'thing' },
  ],
}))
afterEach(() => vi.unstubAllGlobals())
function setup(offset = 12000) {
  let now = event.triggerAtUnixSeconds - offset,
    serial = 0,
    saved: ReminderLocalOperation | null = null,
    lose = false,
    dropBefore = false,
    activateTime: number | null = null
  const repository = memoryRepository()
  const backend = load('service').createService(repository, {
    reference,
    allowDirect: true,
    config: { ...configured, batchTemplates: templates },
    fingerprint: 'client-local',
    now: () => now,
  })
  const order: string[] = [],
    ids: string[] = []
  const wxStub = {
    requestSubscribeMessage: vi.fn(({ tmplIds, success }) => {
      order.push('native')
      success(Object.fromEntries(tmplIds.map((id: string) => [id, 'accept'])))
    }),
    cloud: {
      init: vi.fn(),
      callFunction: async ({ data }: { data: Record<string, unknown> }) => {
        const { action, ...input } = data
        order.push(String(action))
        if (action === 'subscribeBatch' && dropBefore) {
          dropBefore = false
          ids.push(String(input.requestId))
          throw Error('請求未抵服務端')
        }
        if (action === 'subscribeBatch' && activateTime !== null) {
          now = activateTime
          activateTime = null
        }
        const result = await backend.dispatch(action, input, 'client-owner')
        if (action === 'subscribeBatch') {
          ids.push(String(input.requestId))
          if (lose) {
            lose = false
            throw Error('回程中斷')
          }
        }
        return { result }
      },
    },
  }
  vi.stubGlobal('wx', wxStub)
  const ad = vi.fn(async () => true)
  const create = () => {
    const platform = createMajorEventReminderPlatform()
    return createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform: { ...platform, watchAd: ad },
      storage: {
        read: () => saved,
        write: (v) => {
          saved = v ? structuredClone(v) : null
        },
      },
      now: () => now,
      requestId: () => `client-${++serial}`,
      onChange: () => {},
    })
  }
  return {
    repository,
    backend,
    advanceAtActivation: (time: number) => {
      activateTime = time
    },
    drop: () => {
      dropBefore = true
    },
    create,
    ad,
    order,
    ids,
    wxStub,
    setTime: (v: number) => {
      now = v
    },
    lose: () => {
      lose = true
    },
    storage: {
      read: () => saved,
      write: (v: ReminderLocalOperation) => {
        saved = v
      },
    },
    jobs: () => [...repository.snapshot()].filter(([k]) => k.startsWith('jobs/')).map(([, v]) => v),
  }
}
describe('單開關前後端真本地交易整合', () => {
  it.each([false, true])(
    '舊雲清單滿20項無法確認缺席的 A，保留原編號只讀核對，仍可取消 B，曾提交=%s',
    async (committed) => {
      const e = setup(),
        c = e.create()
      const events = forecastMajorEvents(reference as RuntimeMajorEventReference, {
        nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
        horizonHours: 168,
      })
        .filter((v) => v.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
        .slice(0, 21)
      const register = (i: number) =>
        e.backend.dispatch(
          'subscribeBatch',
          {
            occurrence: events[i],
            requestId: 'other-' + i,
            templateIds: templates.map((t) => t.templateId),
            expectedVersion: 0,
          },
          'client-owner',
        )
      for (let i = 0; i < 19; i++) expect((await register(i)).ok).toBe(true)
      await c.refresh(true)
      if (committed) e.lose()
      else e.drop()
      await c.toggle(events[20]!)
      const original = e.storage.read()!.pending!.input.requestId
      if (committed)
        expect(
          (
            await e.backend.dispatch(
              'cancel',
              { key: events[20]!.key, requestId: 'alt-cancel', expectedVersion: 3 },
              'client-owner',
            )
          ).ok,
        ).toBe(true)
      expect((await register(19)).ok).toBe(true)
      const oldEndpoint = e.wxStub.cloud.callFunction
      let attempts = 0
      e.wxStub.cloud.callFunction = async (arg) => {
        if (arg.data.action === 'subscribeBatch') {
          attempts++
          if (!committed) return { result: { ok: false, code: 'disabled', message: '停用' } }
        }
        if (arg.data.action === 'list' && Object.keys(arg.data).length > 1)
          return { result: { ok: false, code: 'invalid-input', message: '舊版' } }
        const response = await oldEndpoint(arg)
        // 模擬歷史超過可回傳範圍，活躍場次仍在清單中。
        if (arg.data.action === 'list')
          response.result.data.subscriptions = response.result.data.subscriptions.filter(
            (item: { key: string }) => item.key !== events[20]!.key,
          )
        return response
      }
      await c.toggle(events[20]!)
      await c.refresh(true)
      expect(c.state.ready).toBe(true)
      expect(c.state.unconfirmed).toBe(true)
      expect(c.state.message).toContain('待確認')
      expect(c.isChecked(events[0]!.key)).toBe(true)
      await c.toggle(events[0]!)
      expect(c.isChecked(events[0]!.key)).toBe(false)
      expect(JSON.stringify(e.storage.read())).toContain(original)
      e.wxStub.cloud.callFunction = oldEndpoint
      await c.refresh(true)
      expect(c.state.unconfirmed).toBe(false)
      expect(attempts).toBe(1)
      expect(e.ad).toHaveBeenCalledOnce()
    },
  )
  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    '原請求未抵達便停用，讀到空或原版本後仍可取消另一場，已有歷史=%s、回退舊版=%s',
    async (old, legacy) => {
      const e = setup(),
        c = e.create()
      const other = nextEvent(event.triggerAtUnixSeconds - 12000)
      await c.refresh(true)
      await c.toggle(other)
      if (old) {
        await c.toggle(event)
        await c.toggle(event)
      }
      e.drop()
      await c.toggle(event)
      expect(c.state.unconfirmed).toBe(true)
      const raw = e.wxStub.cloud.callFunction
      e.wxStub.cloud.callFunction = async (arg) =>
        arg.data.action === 'subscribeBatch'
          ? { result: { ok: false, code: 'disabled', message: '停用' } }
          : legacy && arg.data.action === 'list' && arg.data.key
            ? { result: { ok: false, code: 'invalid-input', message: '舊版' } }
            : raw(arg)
      await c.toggle(event)
      expect(c.state.unconfirmed).toBe(false)
      expect(c.state.config?.enabled).toBe(false)
      expect(c.isChecked(event.key)).toBe(false)
      expect(c.isChecked(other.key)).toBe(true)
      await c.toggle(other)
      expect(c.isChecked(other.key)).toBe(false)
      expect(e.jobs().filter((j) => j.status === 'pending')).toHaveLength(0)
    },
  )
  it('舊端點僅有19個待發時仍可訂第20場，不因不支援新參數而重複授權', async () => {
    const e = setup(),
      c = e.create()
    const events = forecastMajorEvents(reference as RuntimeMajorEventReference, {
      nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
      horizonHours: 168,
    })
      .filter((v) => v.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
      .slice(0, 20)
    for (let i = 0; i < 19; i++)
      expect(
        (
          await e.backend.dispatch(
            'subscribeBatch',
            {
              occurrence: events[i],
              requestId: 'old-' + i,
              templateIds: templates.map((t) => t.templateId),
              expectedVersion: 0,
            },
            'client-owner',
          )
        ).ok,
      ).toBe(true)
    const raw = e.wxStub.cloud.callFunction
    e.wxStub.cloud.callFunction = async (arg) =>
      arg.data.action === 'list' && Object.keys(arg.data).length > 1
        ? { result: { ok: false, code: 'invalid-input', message: '舊版不支援參數' } }
        : raw(arg)
    await c.refresh(true)
    await c.toggle(events[19]!)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(c.isChecked(events[19]!.key)).toBe(true)
  })
  it('廣告完成後其他裝置先佔滿名額，再開通並取消原場，已失效觀看紀錄不能沿用', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh(true)
    const raw = e.wxStub.cloud.callFunction
    let limit = true
    e.wxStub.cloud.callFunction = async (arg) =>
      arg.data.action === 'subscribeBatch' && limit
        ? { result: { ok: false, code: 'limit', message: '名額已滿' } }
        : raw(arg)
    await c.toggle(event)
    expect(c.state.rewards[event.key]).toBe(true)
    limit = false
    const first = await e.backend.dispatch(
      'subscribeBatch',
      {
        occurrence: event,
        requestId: 'alt-s',
        templateIds: templates.map((t) => t.templateId),
        expectedVersion: 0,
      },
      'client-owner',
    )
    await e.backend.dispatch(
      'cancel',
      { key: event.key, requestId: 'alt-c', expectedVersion: first.data.subscription.version },
      'client-owner',
    )
    await c.toggle(event)
    expect(c.state.rewards[event.key]).toBeUndefined()
    await c.toggle(event)
    expect(e.ad).toHaveBeenCalledTimes(2)
    expect(c.isChecked(event.key)).toBe(true)
  })
  it.each([false, true])('同號重試前服務停用時只查本人當前場次，回查失敗=%s', async (failRead) => {
    const e = setup(),
      c = e.create()
    await c.refresh(true)
    e.lose()
    await c.toggle(event)
    const before = e.storage.read()
    const previous = e.wxStub.cloud.callFunction
    e.wxStub.cloud.callFunction = async (arg) => {
      if (arg.data.action === 'subscribeBatch')
        return { result: { ok: false, code: 'disabled', message: '暫停登記' } }
      if (failRead && arg.data.action === 'list') throw Error('中斷')
      return previous(arg)
    }
    await c.toggle(event)
    expect(c.state.unconfirmed).toBe(failRead)
    if (failRead) expect(e.storage.read()).toEqual(before)
    else {
      expect(c.isChecked(event.key)).toBe(true)
      await c.toggle(event)
      expect(c.isChecked(event.key)).toBe(false)
      expect(e.jobs().every((j) => j.status === 'cancelled')).toBe(true)
    }
    expect(e.ad).toHaveBeenCalledOnce()
  })
  it('舊端點拒絕查單場時以原清單核對版本，已取消者不會被同號重播復活', async () => {
    const e = setup()
    const raw = e.wxStub.cloud.callFunction
    e.wxStub.cloud.callFunction = async (arg) =>
      arg.data.action === 'list' && Object.keys(arg.data).length > 1
        ? { result: { ok: false, code: 'invalid-input', message: '舊版不支援參數' } }
        : raw(arg)
    const c = e.create()
    await c.refresh(true)
    e.lose()
    await c.toggle(event)
    const first = (await e.backend.dispatch('list', {}, 'client-owner')).data.subscriptions[0]
    await e.backend.dispatch(
      'cancel',
      { key: event.key, expectedVersion: first.version, requestId: 'other' },
      'client-owner',
    )
    await c.toggle(event)
    expect(c.state.unconfirmed).toBe(false)
    expect(c.isChecked(event.key)).toBe(false)
    expect(e.storage.read()?.pending).toBeNull()
    expect(e.ad).toHaveBeenCalledOnce()
  })
  it('跨裝置搶佔最後一個名額時，完整授權後不播放廣告，隨後改選別場也先核對', async () => {
    const e = setup(),
      c = e.create()
    const events = forecastMajorEvents(reference as RuntimeMajorEventReference, {
      nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
      horizonHours: 168,
    })
      .filter((v) => v.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
      .slice(0, 22)
    const register = (i: number) =>
      e.backend.dispatch(
        'subscribeBatch',
        {
          occurrence: events[i],
          requestId: 'other-' + i,
          templateIds: templates.map((t) => t.templateId),
          expectedVersion: 0,
        },
        'client-owner',
      )
    for (let i = 0; i < 19; i++) expect((await register(i)).ok).toBe(true)
    await c.refresh(true)
    expect((await register(19)).ok).toBe(true)
    await c.toggle(events[20]!)
    await c.toggle(events[21]!)
    expect(e.ad).not.toHaveBeenCalled()
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledTimes(1)
    expect(c.state.message).toContain('20')
  })
  it.each([false, true])(
    '近期清單截斷後先查歷史版本，舊場可重訂且觀看不丟失，切前台=%s',
    async (resume) => {
      const e = setup()
      const marker = new Map<string, string>()
      let hide = () => {},
        show = () => {}
      Object.assign(e.wxStub, {
        onAppHide: (fn: () => void) => {
          hide = fn
        },
        onAppShow: (fn: () => void) => {
          show = fn
        },
        getStorageSync: (k: string) => marker.get(k),
        setStorageSync: (k: string, v: string) => marker.set(k, v),
        removeStorageSync: (k: string) => marker.delete(k),
      })
      const events = forecastMajorEvents(reference as RuntimeMajorEventReference, {
        nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
        horizonHours: 168,
      })
        .filter((v) => v.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
        .slice(0, 41)
      expect(events).toHaveLength(41)
      let firstIndex: Record<string, unknown> | null = null
      for (const [i, occurrence] of events.entries()) {
        const result = await e.backend.dispatch(
          'subscribeBatch',
          {
            occurrence,
            requestId: 'sub-' + i,
            templateIds: templates.map((t) => t.templateId),
            expectedVersion: 0,
          },
          'client-owner',
        )
        expect(result.ok).toBe(true)
        const cancelled = await e.backend.dispatch(
          'cancel',
          {
            key: occurrence.key,
            expectedVersion: result.data.subscription.version,
            requestId: 'cancel-' + i,
          },
          'client-owner',
        )
        expect(cancelled.ok).toBe(true)
        if (i === 0)
          firstIndex = await e.repository.get('owners', load('service').hash('client-owner'))
      }
      if (resume) {
        // 模擬舊版在第 2–41 場改寫 active、recent，卻保留第一場留下的完整標記。
        const id = load('service').hash('client-owner')
        await e.repository.transaction(async (tx) => {
          const index = await tx.get('owners', id)
          await tx.put('owners', id, {
            ...firstIndex,
            active: index!.active,
            recent: index!.recent,
          })
        })
      }
      const c = e.create(),
        target = events[0]!
      await c.refresh(true)
      expect(c.state.subscriptions[target.key]).toBeUndefined()
      const before = e.repository.snapshot()
      await c.toggle(target)
      expect(e.repository.snapshot()).toEqual(before)
      expect(e.ad).not.toHaveBeenCalled()
      expect(e.wxStub.requestSubscribeMessage).not.toHaveBeenCalled()
      expect(c.state.subscriptions[target.key]?.version).toBe(4)
      let close!: (done: boolean) => void
      if (resume)
        e.ad.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              close = resolve
            }),
        )
      const operation = c.toggle(target)
      expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
      if (resume) {
        await vi.waitFor(() => expect(close).toBeDefined())
        hide()
        show()
        const refresh = c.refresh()
        close(true)
        await refresh
        expect(c.state.rewards[target.key]).toBe(true)
        await c.toggle(target)
      }
      await operation
      expect(c.isChecked(target.key)).toBe(true)
      expect(e.ad).toHaveBeenCalledOnce()
    },
  )
  it('近期索引超額時仍可查本人健康項，新增前保守停止授權', async () => {
    const e = setup(),
      c = e.create()
    const { hash } = load('service')
    await c.refresh(true)
    await c.toggle(event)
    await e.repository.transaction(async (tx) => {
      const id = hash('client-owner')
      const index = await tx.get('owners', id)
      await tx.put('owners', id, {
        ...index,
        recent: Array.from({ length: 21 }, (_, i) => hash('missing', i)),
      })
    })
    const result = await e.backend.dispatch('list', { coverage: true }, 'client-owner')
    expect(result).toMatchObject({
      ok: true,
      data: {
        coverage: { historyComplete: false, available: false },
        subscriptions: [{ key: event.key }],
      },
    })
    await c.refresh(true)
    await c.toggle(nextEvent(event.triggerAtUnixSeconds - 12000))
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(e.ad).toHaveBeenCalledOnce()
  })
  it.each(['slots', 'status', 'owner', 'recent'])(
    '同帳號含損壞項 %s 仍能核對與取消健康場次，保守停辦新增',
    async (damage) => {
      const e = setup()
      const next = nextEvent(event.triggerAtUnixSeconds - 12000)
      const { hash, subIdFor } = load('service')
      const owner = 'client-owner'
      const c = e.create()
      await c.refresh(true)
      await c.toggle(event)
      expect(c.isChecked(event.key)).toBe(true)
      const id = subIdFor(owner, next.key)
      await e.repository.transaction(async (tx) => {
        const index = await tx.get('owners', hash(owner))
        const sub = await tx.get('subscriptions', subIdFor(owner, event.key))
        const slots = templates.map(({ leadSeconds }) => ({
          leadSeconds,
          dueAtUnixSeconds: next.triggerAtUnixSeconds - leadSeconds,
          status: damage === 'status' ? 'broken' : 'pending',
        }))
        await tx.put('subscriptions', id, {
          ...sub,
          id,
          key: next.key,
          ownerUid: damage === 'owner' ? 'other' : owner,
          occurrence: next,
          slots: damage === 'slots' || damage === 'recent' ? null : slots,
        })
        await tx.put(
          'owners',
          hash(owner),
          damage === 'recent' ? { ...index, recent: [id] } : { ...index, active: [id, sub!.id] },
        )
      })
      const list = await e.backend.dispatch('list', { coverage: true }, owner)
      expect(list).toMatchObject({
        ok: true,
        data: {
          subscriptions: [{ key: event.key }],
          coverage: { historyComplete: false, available: false },
        },
      })
      expect((await e.backend.dispatch('list', { key: next.key }, owner)).ok).toBe(false)
      expect(
        (await e.backend.dispatch('list', { key: event.key }, owner)).data.subscriptions,
      ).toHaveLength(1)
      await c.refresh(true)
      expect(c.isChecked(event.key)).toBe(true)
      const fresh = forecastMajorEvents(reference as RuntimeMajorEventReference, {
        nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
        horizonHours: 168,
      }).find((v) => v.triggerAtUnixSeconds > event.triggerAtUnixSeconds && v.key !== next.key)!
      // 舊版或過期頁面可能略過清單，服務端也須在寫入前檢查。
      const result = await e.backend.dispatch(
        'subscribeBatch',
        {
          occurrence: fresh,
          requestId: 'direct-damaged',
          templateIds: templates.map((t) => t.templateId),
          expectedVersion: 0,
        },
        owner,
      )
      expect(result).toMatchObject({ ok: false, code: 'network' })
      expect(
        (await e.backend.dispatch('list', { key: fresh.key }, owner)).data.subscriptions,
      ).toEqual([])
      await c.toggle(fresh)
      await c.toggle(fresh)
      await c.toggle(next)
      await c.toggle(event)
      expect(c.isChecked(event.key)).toBe(false)
      expect(e.order.filter((action) => action === 'cancel')).toHaveLength(1)
      expect(e.ad).toHaveBeenCalledOnce()
      expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    },
  )
  it('第20場可開通，確知第21場滿額不授權不播廣告，其他裝置釋出後可再辦', async () => {
    const e = setup()
    const events = forecastMajorEvents(reference as RuntimeMajorEventReference, {
      nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
      horizonHours: 168,
    })
      .filter((v) => v.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
      .slice(0, 21)
    for (const [i, occurrence] of events.slice(0, 19).entries()) {
      expect(
        (
          await e.backend.dispatch(
            'subscribeBatch',
            {
              occurrence,
              requestId: 'n-' + i,
              templateIds: templates.map((t) => t.templateId),
              expectedVersion: 0,
            },
            'client-owner',
          )
        ).ok,
      ).toBe(true)
    }
    const c = e.create()
    await c.refresh(true)
    await c.toggle(events[19]!)
    expect(c.isChecked(events[19]!.key)).toBe(true)
    await c.toggle(events[20]!)
    expect(c.state.message).toContain('20')
    expect(e.ad).toHaveBeenCalledOnce()
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    await e.backend.dispatch(
      'cancel',
      {
        key: events[0]!.key,
        expectedVersion: c.state.subscriptions[events[0]!.key]!.version,
        requestId: 'free',
      },
      'client-owner',
    )
    await c.toggle(events[20]!)
    expect(e.ad).toHaveBeenCalledOnce()
    await c.toggle(events[20]!)
    expect(c.isChecked(events[20]!.key)).toBe(true)
    expect(e.ad).toHaveBeenCalledTimes(2)
  })
  it.each([false, true])(
    '唯一一條送出後取消衝突先回查，不得再次授權或播放廣告，另有壞行=%s',
    async (damaged) => {
      const e = setup(),
        c = e.create()
      await c.refresh()
      await c.toggle(event)
      if (damaged) {
        const id = load('service').hash('client-owner')
        await e.repository.transaction(async (tx) => {
          const index = await tx.get('owners', id)
          await tx.put('owners', id, { ...index, recent: ['bad'] })
          await tx.put('subscriptions', 'bad', { ownerUid: 'client-owner', slots: null })
        })
        await c.refresh(true)
        expect(c.isChecked(event.key)).toBe(true)
      }
      const previous = c.state.subscriptions[event.key]!.version
      const at = event.triggerAtUnixSeconds - 3600
      e.setTime(at)
      const { createWorker } = requireCloud(
        '../../cloudfunctions/major-event-reminder-worker/worker.js',
      )
      const worker = createWorker(e.repository, {
        reference,
        config: { ...configured, batchTemplates: templates },
        fingerprint: 'client-local',
        now: () => at,
        send: async () => ({ errCode: 0 }),
      })
      await worker.run()
      await c.toggle(event)
      expect(c.state.subscription!.version).toBeGreaterThan(previous)
      expect(c.state.message).toContain('已無待發')
      expect(e.jobs().filter((j) => j.status === 'pending')).toHaveLength(0)
      expect(e.order.filter((x) => x === 'cancel')).toHaveLength(1)
      await c.toggle(event)
      expect(c.isChecked(event.key)).toBe(false)
      expect(e.jobs().filter((j) => j.status === 'sent')).toHaveLength(1)
      expect(e.ad).toHaveBeenCalledOnce()
    },
  )
  it('同號重播成功但回查失敗時保留操作，下一次只核對原編號', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.lose()
    await c.toggle(event)
    const prior = e.storage.read()
    const call = e.wxStub.cloud.callFunction
    e.wxStub.cloud.callFunction = async (arg) => {
      if (arg.data.action === 'list') throw Error('網路中斷')
      return call(arg)
    }
    await c.toggle(event)
    expect(c.state.unconfirmed).toBe(true)
    expect(c.state.message).toContain('待確認')
    expect(e.storage.read()).toEqual(prior)
    e.wxStub.cloud.callFunction = call
    await c.toggle(event)
    expect(e.ids).toEqual([e.ids[0], e.ids[0], e.ids[0]])
    expect(c.isChecked(event.key)).toBe(true)
    expect(e.ad).toHaveBeenCalledOnce()
  })
  it('同號重播後以異端取消的最新版本為準，不顯示歷史開通成功', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.lose()
    await c.toggle(event)
    const before = (await e.backend.dispatch('list', {}, 'client-owner')).data.subscriptions[0]
    const other = await e.backend.dispatch(
      'cancel',
      { key: event.key, requestId: 'other', expectedVersion: before.version },
      'client-owner',
    )
    await c.toggle(event)
    expect(e.ids).toEqual([e.ids[0], e.ids[0]])
    expect(c.isChecked(event.key)).toBe(false)
    expect(c.state.subscription).toEqual(other.data.subscription)
    expect(c.state.message).not.toContain('已開通')
    expect(e.ad).toHaveBeenCalledOnce()
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(e.jobs().every((j) => j.status === 'cancelled')).toBe(true)
  })
  it('登記提交後拋出底層逾時，保留原操作編號且不暴露錯誤，重查不再授權或看廣告', async () => {
    const e = setup()
    const c = e.create()
    await c.refresh()
    const original = e.repository.transaction
    let lose = true
    e.repository.transaction = async (work) => {
      const result = await original(work)
      if (lose) {
        lose = false
        throw Object.assign(new Error('private-transport'), { code: 'ETIMEDOUT' })
      }
      return result
    }
    await c.toggle(event)
    expect(e.jobs()).toHaveLength(1)
    expect(c.state.message).not.toContain('private-transport')
    expect(c.state.unconfirmed).toBe(true)
    expect(e.storage.read()?.pending?.input.requestId).toBe(e.ids[0])
    await c.toggle(event)
    expect(e.ids).toEqual([e.ids[0], e.ids[0]])
    expect(e.ad).toHaveBeenCalledOnce()
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(c.isChecked(event.key)).toBe(true)
  })
  it.each([
    ['legacy', true],
    ['legacy', false],
    ['batch', true],
    ['batch', false],
  ] as const)('%s adFinished原prepare已記錄=%s，確定過期退役收據不鎖B', async (mode, recorded) => {
    const e = setup()
    const prepare = mode === 'batch' ? 'prepareBatch' : 'prepare'
    if (recorded)
      expect(
        (
          await e.backend.dispatch(
            prepare,
            { occurrence: event, requestId: 'original-p' },
            'client-owner',
          )
        ).ok,
      ).toBe(true)
    e.storage.write({
      version: 1,
      ...(mode === 'batch' ? { mode: 'batch' as const } : {}),
      occurrence: event,
      prepareRequestId: 'original-p',
      sessionId: null,
      adFinished: true,
      pending: null,
    })
    e.setTime(event.triggerAtUnixSeconds + 1)
    const c = e.create()
    await c.refresh()
    expect(c.state.ready).toBe(true)
    expect(c.state.unconfirmed).toBe(false)
    expect(e.storage.read()).toMatchObject({
      adFinished: false,
      pending: null,
      receipts: [
        {
          occurrence: expect.objectContaining({
            zoneId: event.zoneId,
            eventTypeId: event.eventTypeId,
            triggerAtUnixSeconds: event.triggerAtUnixSeconds,
          }),
          prepareRequestId: 'original-p',
        },
      ],
    })
    c.destroy()
    const next = e.create()
    await next.refresh()
    expect(next.state.ready).toBe(true)
    const b = nextEvent(event.triggerAtUnixSeconds)
    const pending = next.toggle(b)
    expect(e.order[e.order.length - 1]).toBe('native')
    await pending
    expect(next.isChecked(b.key)).toBe(true)
    expect(e.ad).toHaveBeenCalledTimes(1)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(e.storage.read()).toMatchObject({ receipts: [{ prepareRequestId: 'original-p' }] })
  })
  it('觀看後開通請求未抵後端，跨開始後確定expired；同ID重放且B可重新授權', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.drop()
    await c.toggle(event)
    expect(c.state.unconfirmed).toBe(true)
    const original = e.storage.read()!
    c.destroy()
    e.setTime(event.triggerAtUnixSeconds + 1)
    const next = e.create()
    await next.refresh()
    expect(next.state.ready).toBe(true)
    expect(e.ids).toEqual([original.pending!.input.requestId, original.pending!.input.requestId])
    await next.toggle(nextEvent(event.triggerAtUnixSeconds))
    expect(e.ad).toHaveBeenCalledTimes(2)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledTimes(2)
  })
  it('觀看後開通stale-session不虛設廣告收據，新授權新session可重開', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.drop()
    await c.toggle(event)
    await e.backend.dispatch(
      'prepareBatch',
      { occurrence: event, requestId: 'other-device' },
      'client-owner',
    )
    const list = await e.backend.dispatch('list', {}, 'client-owner')
    expect(
      (
        await e.backend.dispatch(
          'cancel',
          {
            key: event.key,
            expectedVersion: list.data.subscriptions[0].version,
            requestId: 'external-cancel',
          },
          'client-owner',
        )
      ).ok,
    ).toBe(true)
    c.destroy()
    const next = e.create()
    await next.refresh()
    expect(next.state.ready).toBe(true)
    expect(next.state.unconfirmed).toBe(false)
    expect(e.storage.read()?.receipts ?? []).toEqual([])
    await next.toggle(event)
    expect(next.isChecked(event.key)).toBe(true)
    expect(e.ad).toHaveBeenCalledTimes(2)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledTimes(2)
    expect(e.jobs()).toHaveLength(1)
  })
  it('原生僅授權一小時模板，看完廣告才產生一個任務，取消再開需重新授權與觀看', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.order.length = 0
    const p = c.toggle(event)
    expect(e.order).toEqual(['native'])
    expect(c.isChecked(event.key)).toBe(false)
    await p
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(e.ad).toHaveBeenCalledTimes(1)
    expect(c.isChecked(event.key)).toBe(true)
    expect(
      e
        .jobs()
        .map((j) => [j.leadSeconds, j.templateId])
        .sort(),
    ).toEqual([[3600, templates[1]!.templateId]])
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledWith(
      expect.objectContaining({ tmplIds: [templates[1]!.templateId] }),
    )
    await c.toggle(event)
    expect(c.isChecked(event.key)).toBe(false)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    await c.toggle(event)
    expect(c.isChecked(event.key)).toBe(true)
    expect(e.ad).toHaveBeenCalledTimes(2)
    expect(e.jobs()).toHaveLength(1)
  })
  it('未確認觀看後開通按相同request重放，不增加job、不再要求微信或ad', async () => {
    const e = setup(),
      c = e.create()
    await c.refresh()
    e.lose()
    await c.toggle(event)
    expect(c.state.unconfirmed).toBe(true)
    expect(c.isChecked(event.key)).toBe(false)
    c.destroy()
    const next = e.create()
    await next.refresh()
    expect(next.isChecked(event.key)).toBe(true)
    expect(e.ids).toHaveLength(2)
    expect(e.ids[0]).toBe(e.ids[1])
    expect(e.jobs()).toHaveLength(1)
    expect(e.ad).toHaveBeenCalledTimes(1)
    expect(e.wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
  })
  it('開通跨過3h只建1小時工作；超過1小時截止不補發且允許另一場', async () => {
    const e = setup(10810),
      c = e.create()
    await c.refresh()
    e.advanceAtActivation(event.triggerAtUnixSeconds - 10780)
    await c.toggle(event)
    expect(c.state.subscription?.adCompleted).toBe(false)
    expect(e.jobs()).toHaveLength(1)
    expect(c.state.message).toContain('1 次')
    const other = nextEvent(event.triggerAtUnixSeconds)
    e.advanceAtActivation(other.triggerAtUnixSeconds - 500)
    await c.toggle(other)
    expect(c.state.subscription).toBeNull()
    expect(c.state.message).toContain('截止')
    expect(c.state.unconfirmed).toBe(false)
    expect(e.jobs()).toHaveLength(1)
    await c.toggle(nextEvent(other.triggerAtUnixSeconds))
    expect(e.ad).toHaveBeenCalledTimes(3)
    expect(e.jobs()).toHaveLength(2)
  })
  it.each(['prepare', 'authorize', 'completeAd', 'activate', 'cancel'] as const)(
    'v1 %s pending以舊API及同request重放',
    async (action) => {
      const e = setup()
      const call = (a: string, input: unknown) => e.backend.dispatch(a, input, 'client-owner')
      const prepared = await call('prepare', { occurrence: event, requestId: 'legacy-p' })
      const sessionId = prepared.data.sessionId
      await call('authorize', { sessionId, leadSeconds: 3600, requestId: 'legacy-a' })
      if (action === 'activate' || action === 'cancel')
        await call('completeAd', { sessionId, requestId: 'legacy-ad' })
      if (action === 'activate')
        await call('cancel', {
          key: event.key,
          expectedVersion: (await call('list', {})).data.subscriptions[0].version,
          requestId: 'legacy-c',
        })
      const input =
        action === 'prepare'
          ? { occurrence: event, requestId: 'legacy-p' }
          : action === 'authorize'
            ? { sessionId, leadSeconds: 3600, requestId: 'legacy-a' }
            : action === 'cancel'
              ? {
                  key: event.key,
                  expectedVersion: (await call('list', {})).data.subscriptions[0].version,
                  requestId: 'legacy-c',
                }
              : { sessionId, requestId: 'legacy-ad' }
      e.storage.write({
        version: 1,
        occurrence: event,
        prepareRequestId: 'legacy-p',
        sessionId,
        adFinished: action === 'completeAd',
        pending: { action, input } as never,
      })
      const c = e.create()
      await c.refresh()
      expect(c.state.unconfirmed).toBe(false)
      expect(e.order[0]).toBe(action)
      expect(e.ad).not.toHaveBeenCalled()
      expect(e.wxStub.requestSubscribeMessage).not.toHaveBeenCalled()
      expect(e.storage.read()?.pending).toBeNull()
    },
  )
  it('v1單獨adFinished完整保存跨過時點權益，不鎖死另一場', async () => {
    const e = setup(10810)
    const call = (a: string, input: unknown) => e.backend.dispatch(a, input, 'client-owner')
    const prepared = await call('prepare', { occurrence: event, requestId: 'legacy-p' })
    const sessionId = prepared.data.sessionId
    await call('authorize', { sessionId, leadSeconds: 3600, requestId: 'legacy-a' })
    e.storage.write({
      version: 1,
      occurrence: event,
      prepareRequestId: 'legacy-p',
      sessionId,
      adFinished: true,
      pending: null,
    })
    e.setTime(event.triggerAtUnixSeconds - 500)
    const c = e.create()
    await c.refresh()
    expect(c.state.subscription?.adCompleted).toBe(true)
    expect(c.state.unconfirmed).toBe(false)
    expect(e.jobs()).toHaveLength(0)
    await c.toggle(nextEvent(event.triggerAtUnixSeconds))
    expect(e.ad).toHaveBeenCalledTimes(1)
  })
})
