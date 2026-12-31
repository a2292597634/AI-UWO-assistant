import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type {
  MajorEventPageConfig,
  MajorEventPageData,
} from '../../miniprogram/subpkg-trade/pages/popularity/index'
import { configured, load, memoryRepository, reference } from '../major-event-reminder/helpers'
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({
  subscriptionAdUnits: { majorEvent: 'adunit-major', announcement: 'adunit-news' },
}))
let definition: MajorEventPageConfig
const loadAd = vi.fn(async () => {})
const showAd = vi.fn()
const wxStub = {
  setNavigationBarTitle: vi.fn(),
  stopPullDownRefresh: vi.fn(),
  getStorageSync: vi.fn((_key: string): unknown => null),
  setStorageSync: vi.fn(),
  requestSubscribeMessage: vi.fn(),
  createRewardedVideoAd: vi.fn(),
  showToast: vi.fn(),
  setClipboardData: vi.fn(),
  showModal: vi.fn(({ success }) => success({ confirm: true })),
  cloud: {
    init: vi.fn(),
    callFunction: vi.fn(async ({ data }) => ({
      result: {
        ok: true,
        data:
          data.action === 'getBatchConfig'
            ? {
                enabled: false,
                reason: '尚未配置有效的微信訂閱消息模板',
                templates: [],
                adUnitId: 'adunit-test',
              }
            : { subscriptions: [] },
      },
    })),
  },
}
const defaultCloud = wxStub.cloud.callFunction.getMockImplementation()!
const event = (key: string): WechatMiniprogram.BaseEvent =>
  ({ currentTarget: { dataset: { eventKey: key } } }) as never
const page = () => {
  const p = Object.create(definition) as MajorEventPageConfig & {
    eventItems: Array<{ key: string }>
    reminderController:
      | import('../../miniprogram/subpkg-trade/controllers/major-event-reminder-controller').MajorEventReminderController
      | null
    setData(data: Partial<MajorEventPageData>): void
  }
  p.data = structuredClone(definition.data)
  p.setData = (data) => Object.assign(p.data, data)
  return p
}
beforeAll(async () => {
  vi.stubGlobal('wx', wxStub)
  vi.stubGlobal('Page', (config: MajorEventPageConfig) => {
    definition = config
  })
  await import('../../miniprogram/subpkg-trade/pages/popularity/index')
})
beforeEach(() => {
  vi.clearAllMocks()
  let close: (value: { isEnded: boolean }) => void
  wxStub.createRewardedVideoAd.mockImplementation(() => ({
    onClose(fn: typeof close) {
      close = fn
    },
    onError: vi.fn(),
    offError: vi.fn(),
    offClose: vi.fn(),
    destroy: vi.fn(),
    load: loadAd,
    show: showAd.mockImplementation(async () => close({ isEnded: true })),
  }))
  wxStub.cloud.callFunction.mockImplementation(defaultCloud)
  // 讀寫須共用同一份資料，否則無法核對未決操作是否被另一個頁面改寫。
  const slots = new Map<string, unknown>()
  wxStub.getStorageSync.mockImplementation((key) => structuredClone(slots.get(key)))
  wxStub.setStorageSync.mockReset().mockImplementation((key, value) => {
    slots.set(key, structuredClone(value))
  })
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-29T12:00:00+08:00'))
})
afterEach(() => vi.useRealTimers())
describe('提醒頁面單開關接線', () => {
  it('單次點擊立即授權，看完自動建立提醒', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const templates = ([10800, 3600, 600] as const).map((leadSeconds, i) => ({
      leadSeconds,
      templateId: String(i + 1).repeat(43),
      title: `標題${i}`,
      fields: [
        { source: 'start', key: 'time1', type: 'time' },
        { source: 'activity', key: 'thing1', type: 'thing' },
      ],
    }))
    const backend = load('service').createService(memoryRepository(), {
      reference,
      allowDirect: true,
      config: { ...configured, batchTemplates: templates },
      fingerprint: 'ad-diagnostic',
      now: () => Math.floor(Date.now() / 1000),
    })
    const actions: string[] = []
    wxStub.cloud.callFunction.mockImplementation(async ({ data }) => {
      const { action, ...input } = data
      actions.push(action)
      return { result: await backend.dispatch(action, input, 'diagnostic-owner') }
    })
    wxStub.requestSubscribeMessage.mockImplementation(({ tmplIds, success }) =>
      success(Object.fromEntries(tmplIds.map((id: string) => [id, 'accept']))),
    )
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const item = p.data.nextEvents.find((i) => i.triggerAtUnixSeconds > Date.now() / 1000 + 10800)!
    expect(loadAd).toHaveBeenCalledOnce()
    expect(showAd).not.toHaveBeenCalled()
    const pending = p.onReminderTap(event(item.key))
    expect(wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(showAd).not.toHaveBeenCalled()
    expect(p.data.reminderChecks[item.key]).not.toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    await pending
    expect(showAd).toHaveBeenCalledOnce()
    expect(wxStub.createRewardedVideoAd).toHaveBeenCalledOnce()
    expect(wxStub.createRewardedVideoAd).toHaveBeenCalledWith(
      expect.objectContaining({ adUnitId: 'adunit-major' }),
    )
    expect(wxStub.showModal).not.toHaveBeenCalled()
    expect(p.data.reminderRewards[item.key]).toBeFalsy()
    expect(wxStub.setClipboardData).not.toHaveBeenCalled()
    expect(actions).not.toContain('completeAd')
    expect(actions).toContain('subscribeBatch')
    expect(p.data.reminderChecks[item.key]).toBe(true)
    expect(p.data.reminderBusy).toBe(false)
    p.onUnload()
    log.mockRestore()
  })
  it('通知三 query 必須符合權威日程，超出目前列表的同場仍可打開', () => {
    const p = page()
    p.onLoad()
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const baseline = page()
    baseline.onLoad()
    const item = p.data.nextEvents.find(
      (candidate) => !baseline.eventItems.some((listed) => listed.key === candidate.key),
    )!
    expect(item).toBeDefined()
    const q = {
      zoneId: item.zoneId,
      eventTypeId: item.eventTypeId,
      triggerAtUnixSeconds: String(item.triggerAtUnixSeconds),
    }
    const linked = page()
    linked.onLoad(q)
    expect(linked.eventItems.some((listed) => listed.key === item.key)).toBe(false)
    expect(linked.data.detailEventSnapshot?.key).toBe(item.key)
    const invalid = page()
    invalid.onLoad({ ...q, triggerAtUnixSeconds: String(item.triggerAtUnixSeconds + 1) })
    expect(invalid.data.detailEventSnapshot).toBeNull()
    const malformed = page()
    malformed.onLoad({ ...q, triggerAtUnixSeconds: '1e9' })
    expect(malformed.data.detailEventSnapshot).toBeNull()
    for (const instance of [p, baseline, linked, invalid, malformed]) instance.onUnload()
  })
  it('舊A完整ad確定expired退役後開關可用，B先授權再看廣告且保存A收據', async () => {
    const templates = ([10800, 3600, 600] as const).map((leadSeconds, i) => ({
      leadSeconds,
      templateId: String(i + 1).repeat(43),
      title: `標題${i}`,
      fields: [
        { source: 'start', key: 'time1', type: 'time' },
        { source: 'activity', key: 'thing1', type: 'thing' },
      ],
    }))
    const now = Math.floor(Date.now() / 1000)
    let saved:
      | import('../../miniprogram/subpkg-trade/controllers/major-event-reminder-controller').ReminderLocalOperation
      | null = {
      version: 1,
      mode: 'batch',
      occurrence: { zoneId: 'zone_1', eventTypeId: 'pop1', triggerAtUnixSeconds: now - 1 },
      prepareRequestId: 'a-prepare',
      sessionId: 'a-session',
      adFinished: true,
      pending: { action: 'completeAd', input: { sessionId: 'a-session', requestId: 'a-complete' } },
    }
    wxStub.getStorageSync.mockImplementation(() => saved as never)
    wxStub.setStorageSync.mockImplementation((_key, value) => {
      saved = structuredClone(value)
    })
    const backend = load('service').createService(memoryRepository(), {
      reference,
      allowDirect: true,
      config: { ...configured, batchTemplates: templates },
      fingerprint: 'page-recovery',
      now: () => now,
    })
    wxStub.cloud.callFunction.mockImplementation(async ({ data }) => {
      const { action, ...input } = data
      if (action === 'completeAd' && input.sessionId === 'a-session')
        return { result: { ok: false, code: 'expired', message: '本場大流行已開始' } } as never
      return { result: await backend.dispatch(action, input, 'page-recovery-owner') }
    })
    wxStub.requestSubscribeMessage.mockImplementation(({ tmplIds, success }) =>
      success(Object.fromEntries(tmplIds.map((id: string) => [id, 'accept']))),
    )
    const first = page()
    first.onLoad()
    await first.reminderController!.refresh()
    expect(first.data.reminderBusy).toBe(false)
    expect(wxStub.createRewardedVideoAd).toHaveBeenCalledOnce()
    expect(showAd).not.toHaveBeenCalled()
    first.onUnload()
    expect(wxStub.createRewardedVideoAd.mock.results[0].value.destroy).toHaveBeenCalledOnce()
    wxStub.createRewardedVideoAd.mockClear()
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    expect(p.data.reminderBusy).toBe(false)
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const b = p.data.nextEvents.find((item) => item.triggerAtUnixSeconds > now + 10800)!
    const pending = p.onReminderTap(event(b.key))
    expect(wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(0)
    await pending
    expect(wxStub.createRewardedVideoAd).toHaveBeenCalledOnce()
    expect(p.data.reminderChecks[b.key]).toBe(true)
    expect(saved).toMatchObject({
      receipts: [{ prepareRequestId: 'a-prepare', completionRequestId: 'a-complete' }],
    })
    p.onUnload()
  })
  it('同一場詳情只列一次，開場前一小時整截止，點按不會要求授權或播放廣告', async () => {
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const item = p.data.nextEvents.find((x) => x.triggerAtUnixSeconds > Date.now() / 1000 + 10800)!
    p.onEventTap(event(item.key))
    expect(p.data.reminderTimes).toMatch(/^\d{2}\/\d{2} \d{2}:\d{2}$/)
    vi.setSystemTime((item.triggerAtUnixSeconds - 3600) * 1000)
    p.onEventTap(event(item.key))
    expect(p.data.reminderTimes).toBe('')
    expect(p.data.reminderCutoff).toBe(item.triggerAtUnixSeconds)
    await p.onReminderTap(event(item.key))
    expect(wxStub.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('截止') }),
    )
    expect(wxStub.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(showAd).not.toHaveBeenCalled()
    p.onUnload()
  })
  it('無配置點擊只Toast，列表和詳情保持可用，無自建面板', async () => {
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const item = p.data.nextEvents[0]!
    await p.onReminderTap(event(item.key))
    expect(wxStub.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('尚未配置') }),
    )
    expect(p.data.detailEventSnapshot).toBeNull()
    expect(wxStub.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(wxStub.createRewardedVideoAd).not.toHaveBeenCalled()
    p.onEventTap(event(item.key))
    await p.onReminderTap(event(item.key))
    expect(p.data.detailEventSnapshot?.key).toBe(item.key)
    expect(p.data.pageError).toBeNull()
    p.onUnload()
  })
  it('三處catchtap保持兩行原排版，無面板或自建授權／廣告按鈕', () => {
    const wxml = readFileSync('miniprogram/subpkg-trade/pages/popularity/index.wxml', 'utf8')
    expect(wxml.match(/catchtap="onReminderTap"/g)).toHaveLength(3)
    expect(wxml.match(/reminder-toggle--ready/g)).toHaveLength(3)
    expect(wxml.match(/需看廣告/g)).toHaveLength(3)
    expect(wxml).not.toContain('確認訂閱')
    expect(wxml).not.toContain('reminder-sheet')
    expect(wxml).not.toContain('onReminderAuthorize')
    expect(wxml).not.toContain('onReminderWatchAd')
    expect(wxml).not.toContain('最近一場')
    expect(wxml).toContain('major-events-next__clock')
    expect(wxml).toContain('major-events-next__date')
  })
  it('未部署傳輸失敗Toast保留查詢，不請求原生廣告／授權', async () => {
    wxStub.cloud.callFunction.mockRejectedValue(new Error('function not found'))
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    await p.onReminderTap(event(p.eventItems[0]!.key))
    expect(wxStub.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('暫時無法確認') }),
    )
    expect(p.eventItems.length).toBeGreaterThan(0)
    expect(p.data.pageError).toBeNull()
    expect(wxStub.createRewardedVideoAd).not.toHaveBeenCalled()
    p.onUnload()
  })
  it('授權後看完廣告自動開通；直接取消無Modal，詳情快照不變', async () => {
    const templates = ([10800, 3600, 600] as const).map((leadSeconds, i) => ({
      leadSeconds,
      templateId: String(i + 1).repeat(43),
      title: `標題${i}`,
      fields: [
        { source: 'start', key: 'time1', type: 'time' },
        { source: 'activity', key: 'thing1', type: 'thing' },
      ],
    }))
    const backend = load('service').createService(memoryRepository(), {
      reference,
      allowDirect: true,
      config: { ...configured, batchTemplates: templates },
      fingerprint: 'page-local',
      now: () => Math.floor(Date.now() / 1000),
    })
    const order: string[] = []
    let confirm!: () => void
    const delayed = new Promise<void>((resolve) => {
      confirm = resolve
    })
    wxStub.cloud.callFunction.mockImplementation(async ({ data }) => {
      const { action, ...input } = data
      order.push(action)
      if (action === 'subscribeBatch') await delayed
      return { result: await backend.dispatch(action, input, 'page-owner') }
    })
    wxStub.requestSubscribeMessage.mockImplementation(({ tmplIds, success }) => {
      order.push('native')
      success(Object.fromEntries(tmplIds.map((id: string) => [id, 'accept'])))
    })
    const p = page()
    p.onLoad()
    await p.reminderController!.refresh()
    p.onViewTap({ currentTarget: { dataset: { view: 'type' } } } as never)
    const item = p.data.nextEvents.find((i) => i.triggerAtUnixSeconds > Date.now() / 1000 + 10800)!
    p.onTimeZoneChange({ detail: { value: p.data.timeZoneOptions.indexOf('UTC+05:45') } })
    order.length = 0
    const pending = p.onReminderTap(event(item.key))
    expect(order).toEqual(['native'])
    expect(p.data.reminderChecks[item.key]).not.toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(p.data.subscribingKey).toBe(item.key)
    expect(p.data.reminderChecks[item.key]).not.toBe(true)
    await p.onReminderTap(event(item.key))
    confirm()
    await pending
    expect(p.data.subscribingKey).toBe('')
    expect(p.data.reminderChecks[item.key]).toBe(true)
    expect(order).toEqual(['native', 'subscribeBatch'])
    expect(
      wxStub.cloud.callFunction.mock.calls.find(
        ([arg]) => arg.data.action === 'subscribeBatch',
      )?.[0].data.occurrence,
    ).toMatchObject({ utcOffsetMinutes: 345, triggerAtUnixSeconds: item.triggerAtUnixSeconds })
    expect(wxStub.createRewardedVideoAd).toHaveBeenCalledOnce()
    wxStub.showModal.mockClear()
    p.onEventTap(event(item.key))
    await p.onReminderTap(event(item.key))
    expect(p.data.reminderChecks[item.key]).toBe(false)
    expect(p.data.detailEventSnapshot?.key).toBe(item.key)
    expect(wxStub.showModal).not.toHaveBeenCalled()
    expect(wxStub.requestSubscribeMessage).toHaveBeenCalledOnce()
    p.onUnload()
  })
})
