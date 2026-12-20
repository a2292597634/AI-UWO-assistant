import { it, expect, vi, afterEach } from 'vitest'
import { createMajorEventReminderService } from '../../miniprogram/runtime/major-event-reminder-service'
import { createMajorEventReminderController } from '../../miniprogram/subpkg-trade/controllers/major-event-reminder-controller'
import type { MajorEventReminderPlatform } from '../../miniprogram/runtime/major-event-reminder-platform'
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({
  subscriptionAdUnits: { majorEvent: 'adunit-major', announcement: 'adunit-news' },
}))
const item = { zoneId: 'zone_1', eventTypeId: 'pop1', triggerAtUnixSeconds: 20000 }
function setup() {
  let hide = () => {},
    show = () => {}
  vi.useFakeTimers()
  const config = {
    enabled: true,
    adUnitId: 'ad',
    reason: null,
    templates: [10800, 3600, 600].map((leadSeconds, i) => ({
      leadSeconds,
      templateId: 't' + i,
      title: '提醒' + i,
    })),
  }
  const calls: string[] = []
  const invoke = vi.fn(async ({ data }: { data: { action: string } }): Promise<unknown> => {
    calls.push(data.action)
    return {
      result: {
        ok: true,
        data: data.action === 'getBatchConfig' ? structuredClone(config) : { subscriptions: [] },
      },
    }
  })
  vi.stubGlobal('wx', {
    onAppHide: (fn: () => void) => {
      hide = fn
    },
    onAppShow: (fn: () => void) => {
      show = fn
    },
    cloud: { callFunction: invoke, init: vi.fn() },
  })
  const platform = {
    subscribeBatch: vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, 'accept'])),
    ),
    preloadAd: vi.fn(),
    watchAd: vi.fn(async () => false),
    destroy: vi.fn(),
  } as unknown as MajorEventReminderPlatform
  const create = () =>
    createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform,
      storage: { read: () => null, write: vi.fn() },
      now: () => 1000,
      requestId: () => 'request',
      onChange: vi.fn(),
    })
  return {
    config,
    create,
    platform,
    calls,
    invoke,
    resume() {
      hide()
      show()
    },
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('同一前台只共用模板，個人清單每次重查，五分鐘、強刷、背景後失效', async () => {
  const e = setup()
  const c = e.create()
  await c.refresh()
  await c.refresh()
  expect(e.calls).toEqual(['getBatchConfig', 'list', 'list'])
  vi.advanceTimersByTime(299999)
  const next = e.create()
  await next.refresh()
  expect(e.calls.filter((a) => a === 'getBatchConfig')).toHaveLength(1)
  vi.advanceTimersByTime(1)
  await next.refresh()
  expect(e.calls.filter((a) => a === 'getBatchConfig')).toHaveLength(2)
  await next.refresh(true)
  expect(e.calls.filter((a) => a === 'getBatchConfig')).toHaveLength(3)
  e.resume()
  await next.refresh()
  expect(e.calls.filter((a) => a === 'getBatchConfig')).toHaveLength(4)
  expect(e.calls.filter((a) => a === 'list')).toHaveLength(6)
})
it('共用模板時仍在原生點擊當下授權，後台模板已變就不播放廣告或登記', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  await c.refresh()
  e.config.templates[0].templateId = 'new-id'
  const action = c.toggle(item)
  expect(e.platform.subscribeBatch).toHaveBeenCalledTimes(1)
  await action
  expect(e.platform.watchAd).not.toHaveBeenCalled()
  expect(e.calls).not.toContain('subscribeBatch')
  expect(c.state.message).toContain('設定')
})
it('刷新失敗不能沿用上次私人列表或過期模板，須重新核對', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  e.invoke.mockRejectedValueOnce(new Error('離線'))
  await c.refresh()
  expect(c.state.ready).toBe(false)
  await c.toggle(item)
  expect(e.platform.subscribeBatch).not.toHaveBeenCalled()
  await c.refresh()
  expect(c.state.ready).toBe(true)
  expect(e.calls.filter((x) => x === 'getBatchConfig')).toHaveLength(2)
})
it('兩個同時讀取只發一組呼叫，切回前台後舊回包不得重新啟用開關', async () => {
  const e = setup(),
    a = e.create(),
    b = e.create()
  const x = a.refresh(),
    y = b.refresh()
  e.resume()
  await Promise.all([x, y])
  expect(e.calls).toEqual(['getBatchConfig', 'list'])
  expect(a.state.ready || b.state.ready).toBe(false)
})

it('舊前台讀取未完成時重新顯示頁面，等待者會再查一次，不鎖死提醒', async () => {
  const e = setup()
  const c = e.create()
  const first = c.refresh()
  e.resume()
  const second = c.refresh()
  await Promise.all([first, second])
  expect(c.state.ready).toBe(true)
  expect(e.calls.filter((x) => x === 'list')).toHaveLength(2)
})
it('原生授權回來時已經換前台，不能在新身分播廣告或建立訂閱', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  const action = c.toggle(item)
  e.resume()
  await action
  expect(e.platform.watchAd).not.toHaveBeenCalled()
  expect(e.calls).not.toContain('subscribeBatch')
  expect(c.state.ready).toBe(false)
})
it('已變更的模板被攔下後，下一次顯示不得再命中舊值', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  await c.refresh()
  e.config.templates[1].templateId = 'fixed'
  await c.toggle(item)
  await c.refresh()
  expect(c.state.config?.templates[1].templateId).toBe('fixed')
})
it('回到前台後不重播舊記憶體中的 pending，以平台當前保存的待辦為準', async () => {
  const e = setup()
  let saved: unknown = null
  const c = createMajorEventReminderController({
    service: createMajorEventReminderService(),
    platform: e.platform,
    storage: {
      read: () => saved as never,
      write: (v) => {
        saved = v
      },
    },
    now: () => 1000,
    requestId: () => 'x',
    onChange: vi.fn(),
  })
  await c.refresh()
  vi.mocked(e.platform.watchAd).mockResolvedValueOnce(true)
  await c.toggle(item)
  expect(e.calls.filter((x) => x === 'subscribeBatch')).toHaveLength(1)
  expect(saved).toMatchObject({ pending: { action: 'subscribeBatch' } })
  saved = null
  e.resume()
  await c.refresh()
  expect(e.calls.filter((x) => x === 'subscribeBatch')).toHaveLength(1)
  expect(c.state.ready).toBe(true)
})

it('同一頁久置五分鐘再點擊先更新過期模板，不用舊模板發起微信授權', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  vi.advanceTimersByTime(300000)
  e.config.templates[0].templateId = 'new-template'
  await c.toggle(item)
  expect(e.platform.subscribeBatch).not.toHaveBeenCalled()
  expect(e.platform.watchAd).not.toHaveBeenCalled()
  expect(c.state.ready).toBe(true)
  expect(c.state.config?.templates[0].templateId).toBe('new-template')
  const action = c.toggle(item)
  expect(e.platform.subscribeBatch).toHaveBeenCalledWith(['new-template', 't1', 't2'])
  await action
})
it('舊的查詢失敗時不能留出失效模板可供繼續使用', async () => {
  const e = setup(),
    c = e.create()
  await c.refresh()
  await c.refresh()
  e.invoke.mockRejectedValueOnce(Error('連線失敗'))
  await c.toggle(item)
  expect(e.platform.watchAd).not.toHaveBeenCalled()
  expect(c.state.ready).toBe(false)
  expect(c.state.config).toBeNull()
  await c.refresh()
  expect(c.state.ready).toBe(true)
})

it.each(['原帳號', '另一帳號'])(
  '上次送出回包不明，切回%s讀取失敗時不得改寫任何原件，恢復後只處理當前待辦',
  async (account) => {
    const e = setup()
    let saved: unknown = null,
      failRead = false
    const write = vi.fn((v: unknown) => {
      saved = structuredClone(v)
    })
    const c = createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform: e.platform,
      storage: {
        accountScoped: true,
        read: () => {
          if (failRead) throw Error('讀取受阻')
          return structuredClone(saved) as never
        },
        write,
      },
      requestId: () => 'original-request',
      now: () => 1000,
      onChange: vi.fn(),
    })
    await c.refresh()
    vi.mocked(e.platform.watchAd).mockResolvedValueOnce(true)
    await c.toggle(item)
    expect(saved).toMatchObject({
      pending: { action: 'subscribeBatch', input: { requestId: 'original-request' } },
    })
    if (account === '另一帳號') saved = null
    const before = structuredClone(saved)
    write.mockClear()
    failRead = true
    e.resume()
    await c.refresh()
    expect(write).not.toHaveBeenCalled()
    expect(saved).toEqual(before)
    expect(c.state.ready).toBe(false)
    expect(c.state.unconfirmed).toBe(true)
    expect(c.state.occurrence).toBeNull()
    expect(e.calls.filter((k) => k === 'list')).toHaveLength(2)
    failRead = false
    await c.refresh()
    expect(e.calls.filter((k) => k === 'subscribeBatch')).toHaveLength(
      account === '另一帳號' ? 1 : 2,
    )
    expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
    if (account === '另一帳號') expect(c.state.ready).toBe(true)
  },
)
it.each(['中斷', '格式升級'])(
  '冷啟回執讀取%s時先讀雲端，不重置回執、不啟用授權，重新核對後才可訂閱',
  async (reason) => {
    const e = setup()
    let faulty = true
    const write = vi.fn()
    const c = createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform: e.platform,
      storage: {
        read: () => {
          if (!faulty) return null
          if (reason === '中斷') throw Error('故障')
          return { version: 4, pending: {} } as never
        },
        write,
      },
      requestId: () => 'test',
      now: () => 1000,
      onChange: vi.fn(),
    })
    await c.refresh()
    expect(c.state.ready).toBe(false)
    expect(c.state.message).toContain('紀錄')
    expect(e.calls).toContain('list')
    await c.toggle(item)
    expect(e.platform.subscribeBatch).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    faulty = false
    await c.refresh(true)
    expect(c.state.ready).toBe(true)
  },
)

function sharedControllers() {
  const e = setup()
  let saved: unknown = null,
    serial = 0
  const write = vi.fn((value: unknown) => {
    saved = structuredClone(value)
  })
  const create = () =>
    createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform: e.platform,
      storage: { read: () => structuredClone(saved), write },
      now: () => 1000,
      requestId: () => 'unique-' + ++serial,
      onChange: vi.fn(),
    })
  return { ...e, create, write, current: () => structuredClone(saved) }
}
it('同一前台兩個時刻表實例共用待辦，舊頁恢復先讀回原編號而非覆蓋', async () => {
  const e = sharedControllers(),
    a = e.create(),
    b = e.create()
  await a.refresh()
  await b.refresh()
  vi.mocked(e.platform.watchAd).mockResolvedValue(true)
  await b.toggle(item)
  const saved = e.current()
  expect(saved).toMatchObject({ pending: { action: 'subscribeBatch' } })
  b.destroy()
  await a.refresh()
  expect(e.calls.filter((k) => k === 'subscribeBatch')).toHaveLength(2)
  expect(a.state.unconfirmed).toBe(true)
  await a.toggle({ ...item, zoneId: 'zone_2' })
  expect(e.current()).toEqual(saved)
  expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
})
it('沒有返回刷新時，舊實例在授權前亦須發現另一頁送出的未確認待辦', async () => {
  const e = sharedControllers(),
    a = e.create(),
    b = e.create()
  await a.refresh()
  await b.refresh()
  vi.mocked(e.platform.watchAd).mockResolvedValue(true)
  await b.toggle(item)
  const saved = e.current()
  await a.toggle({ ...item, zoneId: 'zone_2' })
  expect(e.platform.subscribeBatch).toHaveBeenCalledTimes(1)
  expect(e.current()).toEqual(saved)
})
it('跨實例同時按只出現一次授權和廣告，舊請求返回時不得清掉其他操作', async () => {
  const e = sharedControllers(),
    a = e.create(),
    b = e.create()
  await a.refresh()
  await b.refresh()
  vi.mocked(e.platform.watchAd).mockResolvedValue(true)
  await Promise.all([a.toggle(item), b.toggle({ ...item, zoneId: 'zone_2' })])
  expect(e.platform.subscribeBatch).toHaveBeenCalledTimes(1)
  expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
  expect(e.calls.filter((x) => x === 'subscribeBatch')).toHaveLength(1)
  expect(e.current()).toMatchObject({
    pending: { action: 'subscribeBatch', input: { occurrence: item } },
  })
})
it.each(['disabled', 'invalid-input', 'authorization-required'])(
  '收到 %s 後不能用同一套失效模板繼續授權和播放廣告',
  async (code) => {
    const e = sharedControllers(),
      c = e.create()
    await c.refresh()
    e.invoke.mockResolvedValueOnce({ result: { ok: false, code, message: '設定改變' } })
    vi.mocked(e.platform.watchAd).mockResolvedValue(true)
    await c.toggle(item)
    expect(c.state.config?.enabled).not.toBe(true)
    await c.toggle({ ...item, zoneId: 'zone_2' })
    expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
    expect(e.platform.subscribeBatch).toHaveBeenCalledTimes(1)
  },
)
it.each(['同帳號', '其他帳號', '模板改變'])(
  '廣告播放期間切回前台，%s 重新核對資格後再由點擊確認，不能自動發送',
  async (kind) => {
    const e = sharedControllers(),
      c = e.create()
    let space = new Map<string, unknown>()
    Object.assign(wx, {
      getStorageSync: (k: string) => space.get(k),
      setStorageSync: (k: string, v: unknown) => space.set(k, v),
      removeStorageSync: (k: string) => space.delete(k),
    })
    let complete!: (v: boolean) => void
    vi.mocked(e.platform.watchAd)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            complete = resolve
          }),
      )
      .mockResolvedValue(true)
    await c.refresh()
    const pending = c.toggle(item)
    await vi.advanceTimersByTimeAsync(0)
    expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
    if (kind === '其他帳號') space = new Map()
    if (kind === '模板改變') e.config.templates[0].templateId = 'other-template'
    e.resume()
    const refreshed = c.refresh()
    complete(true)
    await Promise.all([pending, refreshed])
    expect(e.calls).not.toContain('subscribeBatch')
    expect(c.state.ready).toBe(true)
    await c.toggle(item)
    expect(e.platform.watchAd).toHaveBeenCalledTimes(kind === '同帳號' ? 1 : 2)
    expect(e.calls.filter((x) => x === 'subscribeBatch')).toHaveLength(1)
  },
)

it('模板回包損壞但個人列表已核實仍保留取消權，禁止開通其他場次', async () => {
  const e = sharedControllers()
  const sub = {
    key: 'zone_1:pop1:20000',
    version: 2,
    adCompleted: true,
    slots: [10800, 3600, 600].map((leadSeconds) => ({
      leadSeconds,
      dueAtUnixSeconds: 20000 - leadSeconds,
      status: 'pending',
    })),
  }
  const ok = (data: unknown) => ({ result: { ok: true, data } })
  e.invoke
    .mockResolvedValueOnce(ok({}))
    .mockResolvedValueOnce(ok({ subscriptions: [sub] }))
    .mockResolvedValueOnce(
      ok({
        subscription: {
          ...sub,
          version: 3,
          slots: sub.slots.map((s) => ({ ...s, status: 'cancelled' })),
        },
      }),
    )
  const c = e.create()
  await c.refresh()
  expect(c.isChecked(sub.key)).toBe(true)
  await c.toggle({ ...item, zoneId: 'zone_2' })
  expect(e.platform.subscribeBatch).not.toHaveBeenCalled()
  await c.toggle(item)
  expect(e.invoke).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ action: 'cancel', key: sub.key, expectedVersion: 2 }),
    }),
  )
  expect(c.isChecked(sub.key)).toBe(false)
})

it('儲存沒有提供按帳戶隔離的保證，跨前台不能把上一筆未確認登記當成本次操作自動重播', async () => {
  const e = sharedControllers(),
    c = e.create()
  await c.refresh()
  vi.mocked(e.platform.watchAd).mockResolvedValueOnce(true)
  await c.toggle(item)
  const before = e.current()
  e.resume()
  await c.refresh()
  expect(e.calls.filter((a) => a === 'subscribeBatch')).toHaveLength(1)
  expect(e.current()).toEqual(before)
  expect(c.state.ready).toBe(false)
  expect(c.state.unconfirmed).toBe(true)
})
it('廣告完成後切回前台，但裝置不提供觀看記號時不得直接再播，應先告知重新觀看的代價', async () => {
  const e = sharedControllers(),
    c = e.create()
  await c.refresh()
  let done!: (yes: boolean) => void
  vi.mocked(e.platform.watchAd).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve
      }),
  )
  const action = c.toggle(item)
  await vi.advanceTimersByTimeAsync(0)
  e.resume()
  const refresh = c.refresh()
  done(true)
  await Promise.all([action, refresh])
  await c.toggle(item)
  expect(e.platform.watchAd).toHaveBeenCalledTimes(1)
  expect(e.calls).not.toContain('subscribeBatch')
  expect(c.state.message).toContain('重新觀看')
})

it.each(['再次切換', '模板暫不可用', '明確停用', '訂閱版本已改'])(
  '已看完、尚未登記的資格在%s後按當前雲端狀態判斷，真正使用後消耗',
  async (kind) => {
    const e = sharedControllers(),
      c = e.create()
    const space = new Map<string, unknown>()
    Object.assign(wx, {
      getStorageSync: (k: string) => space.get(k),
      setStorageSync: (k: string, v: unknown) => space.set(k, v),
      removeStorageSync: (k: string) => space.delete(k),
    })
    const sub = (status: string) => ({
      key: 'zone_1:pop1:20000',
      version: 1,
      adCompleted: true,
      slots: [10800, 3600, 600].map((leadSeconds) => ({
        leadSeconds,
        dueAtUnixSeconds: 20000 - leadSeconds,
        status,
      })),
    })
    let finish!: (ok: boolean) => void
    vi.mocked(e.platform.watchAd)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValue(true)
    await c.refresh()
    const pending = c.toggle(item)
    await vi.advanceTimersByTimeAsync(0)
    e.resume()
    if (kind === '模板暫不可用') e.invoke.mockRejectedValueOnce(Error('網路暫時無法核對'))
    if (kind === '明確停用')
      e.invoke.mockResolvedValueOnce({
        result: { ok: true, data: { enabled: false, templates: [], adUnitId: '', reason: '停用' } },
      })
    const read = c.refresh()
    finish(true)
    await Promise.all([pending, read])
    if (kind === '再次切換') expect(c.state.rewards[sub('pending').key]).toBe(true)
    e.resume()
    if (kind === '訂閱版本已改') {
      e.invoke
        .mockResolvedValueOnce({ result: { ok: true, data: e.config } })
        .mockResolvedValueOnce({
          result: { ok: true, data: { subscriptions: [sub('cancelled')] } },
        })
    }
    await c.refresh(true)
    expect(e.calls).not.toContain('subscribeBatch')
    const retained = kind === '再次切換' || kind === '模板暫不可用'
    expect(!!c.state.rewards[sub('pending').key]).toBe(retained)
    e.invoke.mockResolvedValueOnce({ result: { ok: true, data: { subscription: sub('pending') } } })
    await c.toggle(item)
    expect(e.platform.watchAd).toHaveBeenCalledTimes(retained ? 1 : 2)
    expect(c.isChecked(sub('pending').key)).toBe(true)
    expect(Object.keys(c.state.rewards)).toHaveLength(0)
    expect(space.size).toBe(0)
    c.destroy()
  },
)
