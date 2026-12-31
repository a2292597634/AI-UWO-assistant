import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMajorEventReminderService } from '../../miniprogram/runtime/major-event-reminder-service'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
describe('大流行提醒傳輸邊界', () => {
  it.each(['ETIMEDOUT', 'ECONNRESET', 'network', 'unknown-code'])(
    '舊雲端的 %s 視為結果不明，不透傳技術細節',
    async (code) => {
      vi.stubGlobal('wx', {
        cloud: {
          init: vi.fn(),
          callFunction: async () => ({ result: { ok: false, code, message: 'private-transport' } }),
        },
      })
      await expect(
        createMajorEventReminderService().invoke('cancel', {
          key: 'zone:pop:1000',
          requestId: 'r',
          expectedVersion: 3,
        }),
      ).rejects.toMatchObject({
        code: 'unconfirmed',
        message: expect.not.stringContaining('private-transport'),
      })
    },
  )
  it.each(['getConfig', 'getBatchConfig'] as const)(
    '無廣告配置允許空廣告位但不允許其他型別：%s',
    async (action) => {
      const base =
        action === 'getConfig'
          ? { enabled: false, reason: '尚未配置模板', templateId: '', adUnitId: '' }
          : { enabled: false, reason: '尚未配置模板', templates: [], adUnitId: '' }
      const invoke = (data: unknown) => {
        vi.stubGlobal('wx', {
          cloud: { init: vi.fn(), callFunction: async () => ({ result: { ok: true, data } }) },
        })
        return createMajorEventReminderService().invoke(action, {})
      }
      await expect(invoke(base)).resolves.toEqual(base)
      for (const adUnitId of [null, 1, {}, 'x'.repeat(201)])
        await expect(invoke({ ...base, adUnitId })).rejects.toMatchObject({ code: 'unconfirmed' })
    },
  )
  it('固定函數與扁平資料，缺配置仍作為正常資料返回', async () => {
    const config = {
      enabled: false,
      reason: '尚未配置模板',
      templateId: '',
      adUnitId: 'adunit-test',
    }
    const callFunction = vi.fn(async () => ({ result: { ok: true, data: config } }))
    vi.stubGlobal('wx', { cloud: { init: vi.fn(), callFunction } })
    expect(await createMajorEventReminderService().invoke('getConfig', {})).toEqual(config)
    expect(callFunction).toHaveBeenCalledWith({
      name: 'major-event-reminder',
      data: { action: 'getConfig' },
    })
  })
  it('批次配置嚴格鍵、順序及唯一ID／標題，停用只能空模板', async () => {
    const config = {
      enabled: true,
      reason: null,
      adUnitId: 'ad',
      templates: [10800, 3600, 600].map((leadSeconds, i) => ({
        leadSeconds,
        templateId: `t${i}`,
        title: `標題${i}`,
      })),
    }
    const invoke = async (data: unknown) => {
      vi.stubGlobal('wx', {
        cloud: { init: vi.fn(), callFunction: async () => ({ result: { ok: true, data } }) },
      })
      return createMajorEventReminderService().invoke('getBatchConfig', {})
    }
    expect(await invoke(config)).toEqual(config)
    const hour = { ...config, templates: [config.templates[1]!] }
    expect(await invoke(hour)).toEqual(hour)
    for (const retired of [config.templates[0], config.templates[2]])
      await expect(invoke({ ...config, templates: [retired] })).rejects.toMatchObject({
        code: 'unconfirmed',
      })
    for (const invalid of [
      { ...config, extra: 1 },
      { ...config, templates: [...config.templates].reverse() },
      { ...config, templates: config.templates.map((t) => ({ ...t, templateId: 'same' })) },
      { ...config, templates: config.templates.map((t) => ({ ...t, title: 'same' })) },
      { ...config, enabled: false },
    ])
      await expect(invoke(invalid)).rejects.toMatchObject({ code: 'unconfirmed' })
    expect(await invoke({ ...config, enabled: false, templates: [] })).toMatchObject({
      enabled: false,
    })
  })
  it('prepareBatch嚴格包含sessionId；authorizeBatch仍只允許subscription', async () => {
    const sub = {
      key: 'z:p:20000',
      version: 1,
      adCompleted: false,
      slots: [10800, 3600, 600].map((leadSeconds) => ({
        leadSeconds,
        dueAtUnixSeconds: 20000 - leadSeconds,
        status: 'authorized',
      })),
    }
    const invoke = async (action: 'prepareBatch' | 'authorizeBatch', data: unknown) => {
      vi.stubGlobal('wx', {
        cloud: { init: vi.fn(), callFunction: async () => ({ result: { ok: true, data } }) },
      })
      return createMajorEventReminderService().invoke(action, {} as never)
    }
    expect(await invoke('prepareBatch', { sessionId: 's', subscription: sub })).toMatchObject({
      sessionId: 's',
    })
    await expect(invoke('prepareBatch', { subscription: sub })).rejects.toMatchObject({
      code: 'unconfirmed',
    })
    await expect(
      invoke('authorizeBatch', { sessionId: 's', subscription: sub }),
    ).rejects.toMatchObject({ code: 'unconfirmed' })
    expect(await invoke('authorizeBatch', { subscription: sub })).toEqual({ subscription: sub })
  })
  it('逾時屬未確認且有界，不把傳輸失敗當成功', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('wx', { cloud: { init: vi.fn(), callFunction: () => new Promise(() => {}) } })
    const pending = createMajorEventReminderService(100).invoke('completeAd', {
      sessionId: 's',
      requestId: 'r',
    })
    const assertion = expect(pending).rejects.toMatchObject({ code: 'unconfirmed' })
    await vi.advanceTimersByTimeAsync(100)
    await assertion
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each([
    { subscriptions: [{ key: 'z:p:1', version: 1, adCompleted: true, slots: [] }] },
    {
      subscriptions: [
        {
          key: 'z:p:1',
          version: 1,
          adCompleted: true,
          slots: [{ leadSeconds: 123, dueAtUnixSeconds: 1, status: 'pending' }],
        },
      ],
    },
    { subscriptions: [], extra: '隱藏欄位' },
  ])('拒絕不完整或越界的清單回應 %j', async (data) => {
    vi.stubGlobal('wx', {
      cloud: { init: vi.fn(), callFunction: async () => ({ result: { ok: true, data } }) },
    })
    await expect(createMajorEventReminderService().invoke('list', {})).rejects.toMatchObject({
      code: 'unconfirmed',
    })
  })
  it('保留服務端明確失敗，不靜默吞掉 disabled', async () => {
    vi.stubGlobal('wx', {
      cloud: {
        init: vi.fn(),
        callFunction: async () => ({
          result: { ok: false, code: 'disabled', message: '尚未配置模板' },
        }),
      },
    })
    await expect(
      createMajorEventReminderService().invoke('prepare', {
        occurrence: { zoneId: 'z', eventTypeId: 'p', triggerAtUnixSeconds: 1 },
        requestId: 'r',
      }),
    ).rejects.toMatchObject({ code: 'disabled', message: '尚未配置模板' })
  })
})
