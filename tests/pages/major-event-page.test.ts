import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  RuntimeMajorEventReference,
  RuntimeTradeReference,
} from '../../miniprogram/contracts/runtime-data'
import type { MajorEventListViewItem } from '../../miniprogram/subpkg-trade/presenters/major-event-presenter'

const storeMocks = vi.hoisted(() => ({
  getMajorEventReference: vi.fn(),
  getTradeReference: vi.fn(),
}))
const ANCHOR = 1670889600

vi.mock('../../miniprogram/subpkg-trade/runtime/major-event-data-store', () => ({
  getMajorEventReference: storeMocks.getMajorEventReference,
}))
vi.mock('../../miniprogram/subpkg-trade/runtime/trade-data-store', () => ({
  getTradeReference: storeMocks.getTradeReference,
}))

interface MajorEventPageState {
  timeZoneOptions: string[]
  timeZoneLabel: string
  activeView: 'matrix' | 'journey' | 'type'
  selectedEventTypeId: string
  selectedZoneId: string
  nextEventsExpanded: boolean
  nextEvents: Array<
    MajorEventListViewItem & { waitLabel: string; zoneIconPath: string; zoneIconFailed: boolean }
  >
  visibleNextEvents: MajorEventListViewItem[]
  horizonHours: 24 | 72 | 168
  nowUnixSeconds: number
  segmentIndex: number
  segmentCount: number
  pageError: string | null
  detailEventSnapshot: MajorEventListViewItem | null
  failedRegionIconIds: string[]
  failedCategoryIconIds: string[]
  emptyMessage: string | null
  matrix: {
    headerSlots: Array<{
      timeLabel: string
      isCurrentHour: boolean
    }>
    rows: Array<{
      zoneId: string
      iconFailed: boolean
      slots: Array<{
        startUnixSeconds: number
        timeLabel: string
        isCurrentHour: boolean
        events: Array<{
          key: string
          eventTypeId: string
          triggerAtUnixSeconds: number
          isOngoingCandidate: boolean
        }>
      }>
    }>
  } | null
  journey: Array<{
    timeGroups: Array<{
      events: Array<{
        key: string
        triggerAtUnixSeconds: number
        categories: Array<{ id: string; iconFailed: boolean }>
      }>
    }>
  }>
  summaryLabel: string
  sourceVerifiedLabel: string
}

interface MajorEventPageConfig {
  data: MajorEventPageState
  onTimeZoneChange(event: { detail: { value: string } }): void
  onLoad(): void
  onShow(): void
  onHide(): void
  onUnload(): void
  onPullDownRefresh(): Promise<void>
  onHorizonTap(event: WechatMiniprogram.BaseEvent): void
  onViewTap(event: WechatMiniprogram.BaseEvent): void
  onEventTypeTap(event: WechatMiniprogram.BaseEvent): void
  onZoneChange(event: WechatMiniprogram.BaseEvent): void
  onToggleNextEvents(): void
  onSegmentTap(event: WechatMiniprogram.BaseEvent): void
  onEventTap(event: WechatMiniprogram.BaseEvent): void
  onCloseDetail(): void
  onRegionIconError(event: WechatMiniprogram.BaseEvent): void
  onCategoryIconError(event: WechatMiniprogram.BaseEvent): void
}

interface MajorEventPageInstance extends MajorEventPageConfig {
  eventItems: MajorEventListViewItem[]
  setData(update: Partial<MajorEventPageState>): void
}

const createRequireFromTest = createRequire(import.meta.url)
const reference = createRequireFromTest(
  '../../miniprogram/subpkg-trade/major-event-reference.js',
) as RuntimeMajorEventReference
const tradeReference = createRequireFromTest(
  '../../miniprogram/subpkg-trade/trade-reference.js',
) as RuntimeTradeReference

let pageDefinition: MajorEventPageConfig
const wxStub = {
  getStorageSync: vi.fn(),
  setStorageSync: vi.fn(),
  showToast: vi.fn(),
  setNavigationBarTitle: vi.fn(),
  stopPullDownRefresh: vi.fn(),
}

const createPageInstance = (): MajorEventPageInstance => {
  const page = Object.create(pageDefinition) as MajorEventPageInstance
  page.data = structuredClone(pageDefinition.data)
  page.setData = (update) => Object.assign(page.data, update)
  return page
}

const pageEvent = (dataset: Record<string, unknown> = {}): WechatMiniprogram.BaseEvent =>
  ({ currentTarget: { dataset } }) as never

beforeAll(async () => {
  vi.stubGlobal('Page', (config: MajorEventPageConfig) => {
    pageDefinition = config
  })
  vi.stubGlobal('wx', wxStub)
  await import('../../miniprogram/subpkg-trade/pages/popularity/index')
})

beforeEach(() => {
  vi.clearAllMocks()
  wxStub.getStorageSync.mockReset()
  vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-480)
  vi.useFakeTimers()
  vi.setSystemTime(new Date(ANCHOR * 1000))
  storeMocks.getMajorEventReference.mockReturnValue(structuredClone(reference))
  storeMocks.getTradeReference.mockReturnValue(structuredClone(tradeReference))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('大流行時刻表頁控制器', () => {
  it('按流行列出各海域下一場，範圍切換不裁掉七天以後的結果', () => {
    vi.setSystemTime(new Date('2026-10-28T12:00:00+08:00'))
    const page = createPageInstance()
    page.onLoad()
    page.onViewTap(pageEvent({ view: 'type' }))
    expect(page.data.activeView).toBe('type')
    expect(page.data.nextEvents).toHaveLength(18)
    expect(page.data.visibleNextEvents).toHaveLength(5)
    expect(page.data.nextEvents[0]).toMatchObject({
      zoneId: 'zone_33',
      timeLabel: '21:06',
      waitLabel: '還有 9 小時 6 分',
      zoneIconPath: '/subpkg-trade/assets/major-events/region-zone-33.png',
    })
    const last = page.data.nextEvents[page.data.nextEvents.length - 1]!.key
    page.onHorizonTap(pageEvent({ horizonHours: 24 }))
    expect(page.data.nextEvents[page.data.nextEvents.length - 1]!.key).toBe(last)
    page.onToggleNextEvents()
    expect(page.data.visibleNextEvents).toHaveLength(18)
    page.onEventTap(pageEvent({ eventKey: last }))
    expect(page.data.detailEventSnapshot?.key).toBe(last)
  })

  it('類型與海域切換收起列表；分鐘刷新保留篩選並更新倒數及圖示降級', async () => {
    vi.setSystemTime(new Date('2026-10-28T12:00:00+08:00'))
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    page.onViewTap(pageEvent({ view: 'type' }))
    page.onToggleNextEvents()
    page.onEventTypeTap(pageEvent({ eventTypeId: 'pop8' }))
    expect(page.data.nextEventsExpanded).toBe(false)
    expect(page.data.nextEvents.every((event) => event.eventTypeId === 'pop8')).toBe(true)
    page.onZoneChange({ detail: { value: '10' } } as never)
    expect(page.data.selectedZoneId).toBe('zone_53')
    expect(page.data.nextEvents).toHaveLength(1)
    const oldWait = page.data.nextEvents[0]!.waitLabel
    await vi.advanceTimersByTimeAsync(3600000)
    expect(page.data.selectedEventTypeId).toBe('pop8')
    expect(page.data.selectedZoneId).toBe('zone_53')
    expect(page.data.nextEvents[0]!.waitLabel).not.toBe(oldWait)
    page.onRegionIconError(pageEvent({ zoneId: 'zone_53' }))
    expect(page.data.nextEvents[0]!.zoneIconFailed).toBe(true)
    page.onHide()
  })
  it('未先 hide 的 unload 也停止分鐘刷新；重複卸載安全', async () => {
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    const updates = vi.spyOn(page, 'setData')
    page.onUnload()
    page.onUnload()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(updates).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('hide 後已排隊的舊 callback 不更新也不重排程', () => {
    const timer = vi.spyOn(globalThis, 'setTimeout')
    try {
      const page = createPageInstance()
      page.onLoad()
      page.onShow()
      const callback = timer.mock.calls[timer.mock.calls.length - 1]![0] as () => void
      page.onHide()
      const updates = vi.spyOn(page, 'setData')
      callback()
      expect(updates).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      timer.mockRestore()
    }
  })
  it('重複 show 只保留一個 timer；hide 後 show 即時刷新', async () => {
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    page.onShow()
    expect(vi.getTimerCount()).toBe(1)
    page.onHide()
    const updates = vi.spyOn(page, 'setData')
    await vi.advanceTimersByTimeAsync(120_000)
    // 提醒服務可在背景完成；此處只驗證分鐘日程刷新沒有繼續。
    const scheduleUpdates = () => updates.mock.calls.filter(([data]) => 'nowUnixSeconds' in data)
    expect(scheduleUpdates()).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
    page.onShow()
    expect(scheduleUpdates()).toHaveLength(1)
    expect(page.data.nowUnixSeconds).toBe(Math.floor(Date.now() / 1000))
    expect(vi.getTimerCount()).toBe(1)
    page.onHide()
  })

  it('同分鐘首次顯示只傳一次矩陣，僅在打開日程時傳送日程，搜尋索引留在邏輯層', () => {
    const page = createPageInstance()
    const updates = vi.spyOn(page, 'setData')
    page.onLoad()
    page.onShow()
    expect(updates.mock.calls.filter(([patch]) => patch.matrix)).toHaveLength(1)
    expect(updates.mock.calls.some(([patch]) => 'eventItems' in patch)).toBe(false)
    expect(page.data.journey).toEqual([])
    page.onViewTap(pageEvent({ view: 'journey' }))
    expect(page.data.journey.length).toBeGreaterThan(0)
    expect(page.data.matrix).toBeNull()
    page.onHide()
  })

  it('loads local references and starts with the three-day matrix', () => {
    const page = createPageInstance()

    page.onLoad()

    expect(page.data.activeView).toBe('matrix')
    expect(page.data.horizonHours).toBe(72)
    expect(page.data.segmentCount).toBe(11)
    expect(page.data.nowUnixSeconds).toBe(Math.floor(Date.now() / 1000))
    expect(page.eventItems.length).toBeGreaterThan(0)
    expect(new Set(page.eventItems.map((event) => event.zoneId)).size).toBeGreaterThan(1)
    expect(new Set(page.eventItems.map((event) => event.eventTypeId)).size).toBeGreaterThan(1)
    expect(page.data.pageError).toBeNull()
    expect(page.data.summaryLabel).toContain('未來 72 小時')
    expect(page.data.summaryLabel).toContain('項日程')
    expect(page.data.summaryLabel).not.toContain('預測')
    expect(page.data.sourceVerifiedLabel).toBe('2026/09/24')
    expect(wxStub.setNavigationBarTitle).toHaveBeenCalledWith({ title: '大流行時刻表' })
  })

  it.each([
    ['missing', null],
    ['invalid', { ...reference, zones: [] }],
    ['impossible source date', { ...reference, sourceVerifiedOn: '2026-02-30' }],
  ])('shows a data error for %s runtime references', (_kind, runtimeReference) => {
    storeMocks.getMajorEventReference.mockReturnValue(runtimeReference)
    const page = createPageInstance()

    page.onLoad()

    expect(page.data.pageError).toBe('大流行資料暫時無法載入，請更新小程序後再試')
    expect(page.data.matrix).toBeNull()
    expect(page.eventItems).toEqual([])
  })

  it('refreshes at the next local minute and clears its timer when hidden', () => {
    vi.setSystemTime(new Date((ANCHOR + 30) * 1000))
    const page = createPageInstance()
    page.onLoad()
    page.onShow()

    expect(page.data.nowUnixSeconds).toBe(ANCHOR + 30)
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(30_000)
    expect(page.data.nowUnixSeconds).toBe(ANCHOR + 60)

    page.onHide()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops native pull-to-refresh in the finally path', async () => {
    const page = createPageInstance()
    page.onLoad()

    await page.onPullDownRefresh()

    expect(wxStub.stopPullDownRefresh).toHaveBeenCalledOnce()
    expect(page.data.pageError).toBeNull()
  })

  it('rebuilds four, eleven, and twenty-four seven-slot segments for each horizon', () => {
    const page = createPageInstance()
    page.onLoad()

    page.onHorizonTap(pageEvent({ horizonHours: '24' }))
    expect(page.data.horizonHours).toBe(24)
    expect(page.data.segmentCount).toBe(4)
    expect(page.data.segmentIndex).toBe(0)

    page.onHorizonTap(pageEvent({ horizonHours: '72' }))
    expect(page.data.segmentCount).toBe(11)

    page.onHorizonTap(pageEvent({ horizonHours: '168' }))
    expect(page.data.horizonHours).toBe(168)
    expect(page.data.segmentCount).toBe(24)
    expect(page.data.segmentIndex).toBe(0)
  })

  it('preserves the selected six-hour segment on refresh and resets when changing range', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onHorizonTap(pageEvent({ horizonHours: '168' }))
    page.onSegmentTap(pageEvent({ delta: '1' }))
    expect(page.data.segmentIndex).toBe(1)

    page.onShow()
    expect(page.data.segmentIndex).toBe(1)

    page.onHorizonTap(pageEvent({ horizonHours: '24' }))
    expect(page.data.segmentIndex).toBe(0)
    page.onHide()
  })

  it('手機無法提供時差時明示選擇，手動 UTC 零時差有效', () => {
    vi.mocked(Date.prototype.getTimezoneOffset).mockReturnValue(NaN)
    const page = createPageInstance()
    page.onLoad()
    expect(page.data.timeZoneLabel).toContain('請選時區')
    page.onTimeZoneChange({
      detail: { value: String(page.data.timeZoneOptions.indexOf('UTC+00:00')) },
    })
    expect(page.data.timeZoneLabel).toBe('時區 UTC+00:00')
    expect(wxStub.setStorageSync).toHaveBeenCalledWith(expect.any(String), 0)
  })
  it('跟隨手機，切換後保留場次，重開沿用所選時區', () => {
    vi.mocked(Date.prototype.getTimezoneOffset).mockReturnValue(300)
    const page = createPageInstance()
    page.onLoad()
    expect(page.data.timeZoneLabel).toContain('UTC-05:00')
    const keys = page.eventItems.map((e) => e.key)
    const index = page.data.timeZoneOptions.indexOf('UTC+05:45')
    page.onTimeZoneChange({ detail: { value: String(index) } })
    expect(page.eventItems.map((e) => e.key)).toEqual(keys)
    expect(page.data.matrix?.headerSlots[0]?.timeLabel).toMatch(/:45$/)
    expect(wxStub.setStorageSync).toHaveBeenCalledWith(expect.any(String), 345)
    wxStub.getStorageSync.mockReturnValue(345)
    const next = createPageInstance()
    next.onLoad()
    expect(next.data.timeZoneLabel).toContain('UTC+05:45')
    next.onTimeZoneChange({ detail: { value: '0' } })
    expect(next.data.timeZoneLabel).toContain('UTC-05:00')
  })
  it('shows seven whole-hour columns from the current UTC+8 hour and only future triggers', () => {
    const nowUnixSeconds = Date.parse('2026-09-25T10:47:00+08:00') / 1000
    vi.setSystemTime(new Date(nowUnixSeconds * 1000))
    const page = createPageInstance()

    page.onLoad()

    const slots = page.data.matrix?.rows[0]?.slots
    expect(slots).toHaveLength(7)
    expect(slots?.map((slot) => slot.timeLabel)).toEqual([
      '10:00',
      '11:00',
      '12:00',
      '13:00',
      '14:00',
      '15:00',
      '16:00',
    ])
    expect(slots?.map((slot) => slot.isCurrentHour)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    expect(
      page.eventItems
        .filter((event) => !event.isOngoingCandidate)
        .every((event) => event.triggerAtUnixSeconds >= nowUnixSeconds),
    ).toBe(true)
    expect(page.eventItems.find((event) => event.zoneId === 'zone_53')).toMatchObject({
      eventTypeId: 'pop1',
      timeLabel: '11:04',
    })
    expect(page.eventItems.find((event) => event.zoneId === 'zone_54')).toMatchObject({
      eventTypeId: 'pop5',
      timeLabel: '11:05',
    })
  })

  it('keeps the recent Arctic War in the current matrix slot without ongoing wording', () => {
    const nowUnixSeconds = Date.parse('2026-09-25T10:47:00+08:00') / 1000
    vi.setSystemTime(new Date(nowUnixSeconds * 1000))
    const page = createPageInstance()

    page.onLoad()

    expect(page.eventItems.some((event) => event.isOngoingCandidate)).toBe(true)
    expect(page.data.summaryLabel).not.toContain('可能進行')
    page.onViewTap(pageEvent({ view: 'journey' }))
    expect(page.data.activeView).toBe('journey')
    expect(page.data.journey.length).toBeGreaterThan(0)
    expect(
      page.data.journey.every((day) =>
        day.timeGroups.every((group) =>
          group.events.every((event) => event.triggerAtUnixSeconds >= nowUnixSeconds),
        ),
      ),
    ).toBe(true)

    page.onViewTap(pageEvent({ view: 'matrix' }))

    const arcticRow = page.data.matrix?.rows.find((row) => row.zoneId === 'zone_34')
    const ongoing = arcticRow?.slots[0]?.events.find((event) => event.eventTypeId === 'pop5')
    expect(page.data.matrix?.headerSlots).toHaveLength(7)
    expect(ongoing).toMatchObject({
      timeLabel: '09:07',
      isOngoingCandidate: true,
    })
    expect(arcticRow?.slots[1]?.events.some((event) => event.key === ongoing?.key)).toBe(false)
    page.onEventTap(pageEvent({ eventKey: ongoing?.key }))
    expect(page.data.detailEventSnapshot).toMatchObject({
      eventTypeId: 'pop5',
      isOngoingCandidate: true,
      triggerAtUnixSeconds: Date.parse('2026-09-25T09:06:30+08:00') / 1000,
    })
  })

  it('hides sea regions without current-segment events and keeps the hour header', () => {
    const nowUnixSeconds = Date.parse('2026-09-25T10:47:00+08:00') / 1000
    vi.setSystemTime(new Date(nowUnixSeconds * 1000))
    const page = createPageInstance()
    page.onLoad()

    const visibleRows = page.data.matrix?.rows ?? []
    expect(visibleRows.length).toBeGreaterThan(0)
    expect(visibleRows.every((row) => row.slots.some((slot) => slot.events.length > 0))).toBe(true)
    expect(page.data.matrix?.headerSlots).toHaveLength(7)
  })

  it('clears ongoing candidates when a later refresh fails', () => {
    vi.setSystemTime(new Date(Date.parse('2026-09-25T10:47:00+08:00')))
    const page = createPageInstance()
    page.onLoad()
    expect(page.eventItems.some((event) => event.isOngoingCandidate)).toBe(true)

    Reflect.set(page, 'tradeReference', null)
    page.onHorizonTap(pageEvent({ horizonHours: '24' }))

    expect(page.data.pageError).toBe('大流行資料暫時無法載入，請更新小程序後再試')
    expect(page.eventItems).toHaveLength(0)
  })

  it('splits an aligned twenty-four-hour range into non-overlapping hour slots', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onHorizonTap(pageEvent({ horizonHours: '24' }))

    const starts: number[] = []
    for (let index = 0; index < page.data.segmentCount; index += 1) {
      starts.push(...(page.data.matrix?.rows[0]?.slots.map((slot) => slot.startUnixSeconds) ?? []))
      if (index + 1 < page.data.segmentCount) page.onSegmentTap(pageEvent({ delta: '1' }))
    }

    expect(starts).toHaveLength(24)
    expect(new Set(starts).size).toBe(24)
    expect(starts).toEqual(Array.from({ length: 24 }, (_, index) => ANCHOR + index * 3600))
  })

  it('keeps segment navigation and switches views without date or event filters', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onSegmentTap(pageEvent({ delta: '1' }))
    expect(page.data.segmentIndex).toBe(1)

    page.onViewTap(pageEvent({ view: 'journey' }))
    expect(page.data.activeView).toBe('journey')

    page.onViewTap(pageEvent({ view: 'matrix' }))
    expect(page.data.activeView).toBe('matrix')
  })

  it('keeps a detail snapshot after a minute refresh and closes the sheet', () => {
    const page = createPageInstance()
    page.onLoad()
    const selected = page.eventItems[0]
    if (selected === undefined) throw new Error('expected a scheduled event for details')

    const structuredCloneOriginal = globalThis.structuredClone
    vi.stubGlobal('structuredClone', undefined)
    try {
      page.onEventTap(pageEvent({ eventKey: selected.key }))
    } finally {
      vi.stubGlobal('structuredClone', structuredCloneOriginal)
    }
    const snapshot = structuredClone(page.data.detailEventSnapshot)
    expect(page.data.detailEventSnapshot).not.toBe(selected)
    expect(page.data.detailEventSnapshot?.categories).not.toBe(selected.categories)
    vi.setSystemTime(new Date((ANCHOR + 30) * 1000))
    page.onShow()
    vi.advanceTimersByTime(30_000)

    expect(page.data.detailEventSnapshot).toEqual(snapshot)
    page.onCloseDetail()
    expect(page.data.detailEventSnapshot).toBeNull()
    expect(page.data.segmentIndex).toBe(0)
  })

  it('keeps event details independent of device timezone offset badges', () => {
    const page = createPageInstance()
    page.onLoad()
    const selected = page.eventItems[0]
    if (selected === undefined) throw new Error('expected a forecast event')

    page.onEventTap(pageEvent({ eventKey: selected.key }))

    expect(page.data.detailEventSnapshot).toMatchObject({
      key: selected.key,
      dateKey: selected.dateKey,
      timeLabel: selected.timeLabel,
    })
    expect(page.data).not.toHaveProperty('showDetailUtcOffset')
  })

  it('marks failed region and category icons and keeps their text labels available', () => {
    const page = createPageInstance()
    page.onLoad()
    const item = page.eventItems[0]
    if (item === undefined) throw new Error('expected a forecast event')

    page.onRegionIconError(pageEvent({ zoneId: item.zoneId }))
    page.onCategoryIconError(pageEvent({ categoryId: item.categories[0]?.id }))

    expect(page.data.failedRegionIconIds).toContain(item.zoneId)
    expect(page.data.failedCategoryIconIds).toContain(item.categories[0]?.id)
    expect(page.data.matrix?.rows.find((row) => row.zoneId === item.zoneId)?.iconFailed).toBe(true)
    expect(page.eventItems[0]?.categories[0]?.name).toBe(item.categories[0]?.name)
  })
})

describe('大流行時刻表頁 markup contract', () => {
  const pageDirectory = resolve('miniprogram/subpkg-trade/pages/popularity')
  const wxml = readFileSync(resolve(pageDirectory, 'index.wxml'), 'utf8')
  const wxss = readFileSync(resolve(pageDirectory, 'index.wxss'), 'utf8')

  it('時區下拉明示切換動作和目前值，共用原生選擇器熱區', () => {
    const picker = wxml.match(
      /<picker[^>]*bindchange="onTimeZoneChange"[^>]*>[\s\S]*?<\/picker>/,
    )?.[0]
    expect(picker).toContain('>切換時區</text>')
    expect(picker).toContain('{{timeZoneLabel}}')
    expect(picker).toContain('major-events-summary__chevron')
  })

  it('renders the approved matrix, journey, local assets, and accessible event actions', () => {
    expect(wxml).toContain('major-events-page')
    expect(wxml).toContain('matrix__slot')
    expect(wxml).toContain('matrix__zone-row')
    expect(wxml).toContain('journey__time-group')
    expect(wxml).toContain('大流行時刻表')
    expect(wxml).not.toContain('預測')
    expect(wxml).not.toContain('major-events-dates')
    expect(wxml).not.toContain('major-events-filters')
    expect(wxml).not.toContain('major-events-filter-menu')
    expect(wxml).not.toContain('major-events-next-button')
    expect(wxml).not.toContain('major-events-next-result')
    expect(wxml).toContain('major-events-range__option--one-day')
    expect(wxml).toContain('major-events-view-switch__option--journey')
    expect(wxml).toContain('matrix-segment-control__arrow--next')
    expect(wxml).toContain('data-event-key')
    expect(wxml).toContain('binderror="onRegionIconError"')
    expect(wxml).toContain('binderror="onCategoryIconError"')
    expect(wxml).toContain('aria-label="{{eventItem.accessibilityLabel}}"')
    expect(wxml).toContain('{{timeZoneLabel}}')
    expect(wxml).toContain('依所選時區日期排序')
    expect(wxml).not.toContain('依裝置時間')
    expect(wxml).toContain('{{eventItem.eventTypeName}}</text>')
    expect(wxml).toContain('headerSlot.isCurrentHour')
    expect(wxml).toContain('slot.isCurrentHour')
    expect(wxml).not.toContain('major-event-tag__time')
    expect(wxml).not.toContain('major-event-tag__exact-hour')
    const matrixMarkup = wxml.slice(
      wxml.indexOf('class="matrix-section"'),
      wxml.indexOf('class="journey-section"'),
    )
    expect(matrixMarkup).not.toContain('{{eventItem.timeLabel}} {{eventItem.minuteLabel}}')
    expect(matrixMarkup).not.toContain('eventItem.eventColorToken')
    expect(matrixMarkup).not.toContain('matrix__empty-mark')
    expect(matrixMarkup).toMatch(
      /class="matrix__event-target"[\s\S]*?bindtap="onEventTap"[\s\S]*?role="button"/,
    )
    expect(matrixMarkup).toContain('matrix.headerSlots')
    expect(matrixMarkup).toContain('matrix__empty-state')
    expect(wxml).not.toContain('可能進行')
    expect(wxml).not.toContain('可能仍在進行')
    expect(wxml).not.toContain('ongoingVisibleCount')
    expect(wxml).toContain('style="color: var({{eventItem.eventColorToken}})"')
    expect(wxml).toContain('style="color: var({{detailEventSnapshot.eventColorToken}})"')
    expect(wxml).not.toContain('showDetailUtcOffset')
    expect(wxml).toContain('aria-hidden="true"')
    expect(wxml).toContain(
      '本時刻表依遊戲週期排列；城鎮活動或事件預算會影響實際狀態；同時最多兩種，預算耗盡或兩小時後結束。',
    )
    expect(wxml).toContain('城鎮活動或事件預算會影響實際狀態')
    expect(wxml).toContain('時刻依遊戲週期；城鎮活動或事件預算會影響實際狀態。')
    expect(wxss).toContain('var(--uwo-color-canvas)')
    expect(wxss).toContain('88rpx')
    expect(wxss).not.toContain('.major-event-tag__status')
    expect(wxss).not.toContain('.matrix__event-tag--ongoing')
    expect(wxss).not.toContain('.major-events-summary__ongoing')
    expect(wxss).toContain('env(safe-area-inset-bottom)')
    expect(wxss).toContain('paper-chart-tile.png')
    expect(wxss).toContain('overflow-x: hidden')
    expect(wxss).toContain('.matrix-scroll')
    expect(wxss).toContain('.matrix__event-tag')
    expect(wxss).toContain('.matrix__slot--current')
    expect(wxss).toContain('.matrix__slot-head--current')
    expect(wxss).not.toContain('.matrix__empty-mark')
    expect(wxss).toMatch(/\.matrix__event-target\s*{[^}]*min-height:\s*88rpx/s)
    expect(wxss).toMatch(/\.matrix__event-tag\s*{[^}]*min-height:\s*40rpx/s)
    expect(wxss).toContain('var(--uwo-color-event-schedule-green)')
    expect(wxss).toContain('var(--uwo-color-time-current-hour)')
    expect(wxss).toContain('.major-event-tag__name')
    expect(wxss).not.toContain('.major-event-tag__time')
    expect(wxss).not.toContain('.major-event-tag__exact-hour')
    expect(wxss).toContain('text-overflow: ellipsis')
    expect(wxss).toContain('width: 832rpx')
  })
})
