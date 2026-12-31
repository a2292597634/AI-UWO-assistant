import {
  findNextMajorEventsByZone,
  forecastMajorEvents,
  forecastOngoingMajorEvents,
} from '../../domain/major-event-forecast'
import { presentMajorEventWait } from '../../presenters/major-event-next-presenter'
import {
  timeZones,
  zoneStorageKey,
  readTimeZone,
  offsetAt,
  offsetLabel,
  zoneLabel,
  type EventTimeZone,
} from '../../event-time-zone'
import { gameHourStartUnixSeconds } from '../../game-time'
import {
  presentMajorEvent,
  presentReminderTimes,
  presentMajorEventJourney,
  presentMajorEventMatrix,
} from '../../presenters/major-event-presenter'
import type {
  MajorEventJourneyDayGroup,
  MajorEventListViewItem,
  MajorEventMatrixView,
} from '../../presenters/major-event-presenter'
import { getMajorEventReference } from '../../runtime/major-event-data-store'
import { getTradeReference } from '../../runtime/trade-data-store'
import { createMajorEventReminderService } from '../../../runtime/major-event-reminder-service'
import { createMajorEventReminderPlatform } from '../../../runtime/major-event-reminder-platform'
import {
  createMajorEventReminderController,
  REMINDER_STORAGE_KEY,
  type MajorEventReminderController,
  type ReminderControllerState,
} from '../../controllers/major-event-reminder-controller'
import {
  REMINDER_LEAD_SECONDS,
  type ReminderOccurrence,
} from '../../../contracts/major-event-reminder'
import type {
  RuntimeMajorEventReference,
  RuntimeTradeReference,
} from '../../../contracts/runtime-data'

interface MajorEventPageItem extends MajorEventListViewItem {
  accessibilityLabel: string
  zoneIconPath: string
  zoneIconFailed: boolean
  categories: Array<MajorEventListViewItem['categories'][number] & { iconFailed: boolean }>
}

interface MajorEventPageMatrix extends Omit<MajorEventMatrixView, 'rows'> {
  rows: Array<
    Omit<MajorEventMatrixView['rows'][number], 'slots'> & {
      iconFailed: boolean
      slots: Array<
        Omit<MajorEventMatrixView['rows'][number]['slots'][number], 'events'> & {
          events: MajorEventPageItem[]
        }
      >
    }
  >
}

interface MajorEventPageJourney extends Omit<MajorEventJourneyDayGroup, 'timeGroups'> {
  timeGroups: Array<
    Omit<MajorEventJourneyDayGroup['timeGroups'][number], 'events'> & {
      events: MajorEventPageItem[]
    }
  >
}

export interface MajorEventPageData {
  timeZone: EventTimeZone
  timeZoneOptions: string[]
  timeZoneIndex: number
  timeZoneLabel: string
  reminderRewards: Record<string, boolean>
  reminderChecks: Record<string, boolean>
  reminderBusy: boolean
  subscribingKey: string
  activeView: 'matrix' | 'journey' | 'type'
  selectedEventTypeId: string
  selectedEventTypeName: string
  selectedZoneId: string
  selectedZoneIndex: number
  eventTypeOptions: Array<{ id: string; name: string; iconPath: string }>
  zoneOptions: Array<{ id: string; name: string }>
  nextEventsExpanded: boolean
  nextEvents: MajorEventNextPageItem[]
  visibleNextEvents: MajorEventNextPageItem[]
  horizonHours: 24 | 72 | 168
  nowUnixSeconds: number
  segmentIndex: number
  segmentCount: number
  matrix: MajorEventPageMatrix | null
  journey: MajorEventPageJourney[]
  summaryLabel: string
  sourceVerifiedLabel: string
  emptyMessage: string | null
  pageError: string | null
  detailOffset: string
  reminderCutoff: number
  reminderTimes: string
  detailEventSnapshot: MajorEventPageItem | null
  failedRegionIconIds: string[]
  failedCategoryIconIds: string[]
}

interface MajorEventNextPageItem extends MajorEventPageItem {
  waitLabel: string
}

interface MajorEventPageController {
  data: MajorEventPageData
  setData(update: Partial<MajorEventPageData>): void
}

export interface MajorEventPageConfig {
  data: MajorEventPageData
  onLoad(query?: Record<string, string | undefined>): void
  onShow(): void
  onHide(): void
  onUnload(): void
  onPullDownRefresh(): Promise<void>
  onHorizonTap(event: WechatMiniprogram.BaseEvent): void
  onViewTap(event: WechatMiniprogram.BaseEvent): void
  onEventTypeTap(event: WechatMiniprogram.BaseEvent): void
  onTimeZoneChange(event: { detail: { value: string | number } }): void
  onZoneChange(event: WechatMiniprogram.BaseEvent): void
  onToggleNextEvents(): void
  onSegmentTap(event: WechatMiniprogram.BaseEvent): void
  onEventTap(event: WechatMiniprogram.BaseEvent): void
  onCloseDetail(): void
  onDetailSheetTap(): void
  onRegionIconError(event: WechatMiniprogram.BaseEvent): void
  onCategoryIconError(event: WechatMiniprogram.BaseEvent): void
  onReminderTap(event: WechatMiniprogram.BaseEvent): Promise<void>
}

interface MajorEventPageContext extends MajorEventPageController {
  // 點按查找使用的完整清單不參與 WXML 渲染，避免跨層重複傳送。
  eventItems: MajorEventPageItem[]
  reminderController: MajorEventReminderController | null
  majorEventReference: RuntimeMajorEventReference | null
  tradeReference: RuntimeTradeReference | null
  isPageVisible: boolean
  minuteTimer: ReturnType<typeof setTimeout> | null
}

const occurrencePageItem = (
  page: MajorEventPageContext,
  occurrence: ReminderOccurrence,
): MajorEventPageItem | null => {
  if (!page.majorEventReference || !page.tradeReference) return null
  const trigger = occurrence.triggerAtUnixSeconds
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(trigger) || trigger < now - 30 * 86400 || trigger > now + 379 * 3600)
    return null
  const match = forecastMajorEvents(page.majorEventReference, {
    nowUnixSeconds: trigger,
    horizonHours: 24,
    zoneId: occurrence.zoneId,
    eventTypeId: occurrence.eventTypeId,
  }).find((item) => item.triggerAtUnixSeconds === trigger)
  return match
    ? pageItem(
        presentMajorEvent(match, page.tradeReference, false, page.data.timeZone),
        page.majorEventReference,
        new Set(page.data.failedRegionIconIds),
        new Set(page.data.failedCategoryIconIds),
      )
    : null
}
const syncReminders = (page: MajorEventPageContext, state: ReminderControllerState): void => {
  const checks = Object.fromEntries(
    Object.keys(state.subscriptions).map((key) => [
      key,
      page.reminderController?.isChecked(key) ?? false,
    ]),
  )
  page.setData({
    reminderRewards: { ...state.rewards },
    reminderChecks: checks,
    subscribingKey: state.subscribingKey,
    reminderBusy: state.busy || !state.ready,
  })
}

const SLOTS_PER_MATRIX_SEGMENT = 7
const SECONDS_PER_HOUR = 3600
const ERROR_MESSAGE = '大流行資料暫時無法載入，請更新小程序後再試'
const EMPTY_HORIZON_MESSAGE = '所選範圍內沒有大流行日程'

const getEventDataset = (event: WechatMiniprogram.BaseEvent): Record<string, unknown> => {
  const dataset = (event as { currentTarget?: { dataset?: unknown } } | undefined)?.currentTarget
    ?.dataset
  return dataset !== null && typeof dataset === 'object' && !Array.isArray(dataset)
    ? (dataset as Record<string, unknown>)
    : {}
}

const totalMatrixSlotCount = (nowUnixSeconds: number, horizonHours: number): number =>
  Math.ceil(
    (nowUnixSeconds + horizonHours * SECONDS_PER_HOUR - gameHourStartUnixSeconds(nowUnixSeconds)) /
      SECONDS_PER_HOUR,
  )

const matrixSegmentCount = (nowUnixSeconds: number, horizonHours: number): number =>
  Math.ceil(totalMatrixSlotCount(nowUnixSeconds, horizonHours) / SLOTS_PER_MATRIX_SEGMENT)

const validateMajorEventReference = (value: unknown): RuntimeMajorEventReference => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('大流行 Runtime 參照資料不是物件')
  }
  const record = value as Record<string, unknown>
  if (!Array.isArray(record.eventTypes) || record.eventTypes.length !== 8) {
    throw new Error('大流行 Runtime 參照資料必須包含八種事件')
  }
  if (!Array.isArray(record.zones) || record.zones.length !== 18) {
    throw new Error('大流行 Runtime 參照資料必須包含十八個海域')
  }
  if (
    typeof record.anchorEpochSeconds !== 'number' ||
    !Number.isFinite(record.anchorEpochSeconds)
  ) {
    throw new Error('大流行 Runtime 參照資料缺少有效計算錨點')
  }
  const sourceVerifiedOn = record.sourceVerifiedOn
  const sourceVerifiedDate =
    typeof sourceVerifiedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sourceVerifiedOn)
      ? new Date(`${sourceVerifiedOn}T00:00:00.000Z`)
      : null
  if (
    sourceVerifiedDate === null ||
    !Number.isFinite(sourceVerifiedDate.getTime()) ||
    sourceVerifiedDate.toISOString().slice(0, 10) !== sourceVerifiedOn
  ) {
    throw new Error('大流行 Runtime 參照資料缺少來源核對日期')
  }

  for (const item of record.eventTypes) {
    if (
      item === null ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).id !== 'string' ||
      typeof (item as Record<string, unknown>).name !== 'string' ||
      !Number.isInteger((item as Record<string, unknown>).periodHours) ||
      Number((item as Record<string, unknown>).periodHours) < 1 ||
      !Array.isArray((item as Record<string, unknown>).tradeTypeIds)
    ) {
      throw new Error('大流行 Runtime 事件資料格式無效')
    }
  }
  for (const item of record.zones) {
    const zone =
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : null
    if (
      zone === null ||
      typeof zone.id !== 'string' ||
      typeof zone.name !== 'string' ||
      !Number.isInteger(zone.phaseHours) ||
      !Number.isInteger(zone.delaySeconds) ||
      typeof zone.iconPath !== 'string' ||
      !zone.iconPath.startsWith('/subpkg-trade/assets/major-events/')
    ) {
      throw new Error('大流行 Runtime 海域資料格式無效')
    }
  }
  return value as RuntimeMajorEventReference
}

const validateTradeReference = (value: unknown): RuntimeTradeReference => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('交易品 Runtime 參照資料不是物件')
  }
  const tradeTypes = (value as { tradeTypes?: unknown }).tradeTypes
  if (
    !Array.isArray(tradeTypes) ||
    tradeTypes.some(
      (item) =>
        item === null ||
        typeof item !== 'object' ||
        typeof (item as Record<string, unknown>).id !== 'string' ||
        typeof (item as Record<string, unknown>).name !== 'string',
    )
  ) {
    throw new Error('交易品 Runtime 類別資料格式無效')
  }
  return value as RuntimeTradeReference
}

const pageItem = (
  item: MajorEventListViewItem,
  reference: RuntimeMajorEventReference,
  failedRegionIds: ReadonlySet<string>,
  failedCategoryIds: ReadonlySet<string>,
): MajorEventPageItem => {
  const zone = reference.zones.find((candidate) => candidate.id === item.zoneId)
  return {
    ...item,
    accessibilityLabel: `${item.zoneName}，${item.eventTypeName}，${item.dateLabel} ${item.timeLabel} ${item.minuteLabel}`,
    zoneIconPath: zone?.iconPath ?? '/subpkg-trade/assets/major-events/compass-rose.png',
    zoneIconFailed: failedRegionIds.has(item.zoneId),
    categories: item.categories.map((category) => ({
      ...category,
      iconFailed: failedCategoryIds.has(category.id),
    })),
  }
}

const detailTimes = (item: MajorEventPageItem, zone: EventTimeZone, now: number) => ({
  reminderCutoff: now + REMINDER_LEAD_SECONDS,
  detailOffset: offsetLabel(offsetAt(zone, item.triggerAtUnixSeconds)),
  reminderTimes: presentReminderTimes(item.triggerAtUnixSeconds, now, zone),
})
const copyEventSnapshot = (item: MajorEventPageItem): MajorEventPageItem => ({
  ...item,
  categories: item.categories.map((category) => ({ ...category })),
})

const pageMatrix = (
  matrix: MajorEventMatrixView,
  reference: RuntimeMajorEventReference,
  failedRegionIds: ReadonlySet<string>,
  failedCategoryIds: ReadonlySet<string>,
): MajorEventPageMatrix => ({
  ...matrix,
  rows: matrix.rows
    .filter((row) => row.slots.some((slot) => slot.events.length > 0))
    .map((row) => ({
      ...row,
      iconFailed: failedRegionIds.has(row.zoneId),
      slots: row.slots.map((slot) => ({
        ...slot,
        events: slot.events.map((item) =>
          pageItem(item, reference, failedRegionIds, failedCategoryIds),
        ),
      })),
    })),
})

const pageJourney = (
  journey: MajorEventJourneyDayGroup[],
  reference: RuntimeMajorEventReference,
  failedRegionIds: ReadonlySet<string>,
  failedCategoryIds: ReadonlySet<string>,
): MajorEventPageJourney[] =>
  journey.map((day) => ({
    ...day,
    timeGroups: day.timeGroups.map((group) => ({
      ...group,
      events: group.events.map((item) =>
        pageItem(item, reference, failedRegionIds, failedCategoryIds),
      ),
    })),
  }))

const refreshPage = (
  page: MajorEventPageContext,
  nowUnixSeconds = Math.floor(Date.now() / 1000),
): void => {
  const reference = page.majorEventReference
  const trade = page.tradeReference
  page.eventItems = []
  if (reference === null || trade === null) {
    page.setData({
      pageError: ERROR_MESSAGE,
      matrix: null,
      journey: [],
    })
    return
  }

  try {
    const now = Math.floor(nowUnixSeconds)
    const { timeZone, detailEventSnapshot } = page.data
    const totalSlotCount = totalMatrixSlotCount(now, page.data.horizonHours)
    const segmentCount = Math.ceil(totalSlotCount / SLOTS_PER_MATRIX_SEGMENT)
    const segmentIndex = Math.min(Math.max(page.data.segmentIndex, 0), segmentCount - 1)
    const occurrences = forecastMajorEvents(reference, {
      nowUnixSeconds: now,
      horizonHours: page.data.horizonHours,
      zoneId: null,
      eventTypeId: null,
    })
    const ongoingOccurrences = forecastOngoingMajorEvents(reference, {
      nowUnixSeconds: now,
      zoneId: null,
      eventTypeId: null,
    })
    const failedCategories = new Set(page.data.failedCategoryIconIds)
    const failedRegions = new Set(page.data.failedRegionIconIds)
    const rangeStartUnixSeconds = gameHourStartUnixSeconds(now)
    const slotOffset = segmentIndex * SLOTS_PER_MATRIX_SEGMENT
    const slotCount = Math.min(SLOTS_PER_MATRIX_SEGMENT, totalSlotCount - slotOffset)
    const segmentStartUnixSeconds = rangeStartUnixSeconds + slotOffset * SECONDS_PER_HOUR
    const matrix =
      page.data.activeView === 'matrix'
        ? pageMatrix(
            presentMajorEventMatrix(
              occurrences,
              ongoingOccurrences,
              reference,
              trade,
              segmentStartUnixSeconds,
              slotCount,
              rangeStartUnixSeconds,
              timeZone,
            ),
            reference,
            failedRegions,
            failedCategories,
          )
        : null
    const journey =
      page.data.activeView === 'journey'
        ? pageJourney(
            presentMajorEventJourney(occurrences, trade, timeZone),
            reference,
            failedRegions,
            failedCategories,
          )
        : []
    const ongoingKeys = new Set(ongoingOccurrences.map((event) => event.key))
    const eventItems = [...ongoingOccurrences, ...occurrences]
      .sort((left, right) => left.triggerAtUnixSeconds - right.triggerAtUnixSeconds)
      .map((event) =>
        pageItem(
          presentMajorEvent(event, trade, ongoingKeys.has(event.key), timeZone),
          reference,
          failedRegions,
          failedCategories,
        ),
      )
    const zoneCount = new Set(occurrences.map((event) => event.zoneId)).size
    const nextEvents =
      page.data.activeView === 'type'
        ? findNextMajorEventsByZone(reference, {
            nowUnixSeconds: now,
            eventTypeId: page.data.selectedEventTypeId,
            zoneId: page.data.selectedZoneId,
          }).map((event) => ({
            ...pageItem(
              presentMajorEvent(event, trade, false, timeZone),
              reference,
              failedRegions,
              failedCategories,
            ),
            waitLabel: presentMajorEventWait(event.triggerAtUnixSeconds, now),
          }))
        : []
    const summaryLabel =
      page.data.activeView === 'type'
        ? `${page.data.selectedEventTypeName} · ${nextEvents.length} 個海域的下一場`
        : `未來 ${page.data.horizonHours} 小時 · ${occurrences.length} 項日程 · ${zoneCount}/${reference.zones.length} 個海域`

    page.eventItems = eventItems
    page.setData({
      nowUnixSeconds: now,
      reminderCutoff: now + REMINDER_LEAD_SECONDS,
      timeZoneLabel: zoneLabel(timeZone, now),
      ...(detailEventSnapshot ? detailTimes(detailEventSnapshot, timeZone, now) : {}),
      detailEventSnapshot: detailEventSnapshot
        ? pageItem(
            presentMajorEvent(
              detailEventSnapshot,
              trade,
              detailEventSnapshot.isOngoingCandidate,
              timeZone,
            ),
            reference,
            failedRegions,
            failedCategories,
          )
        : null,
      segmentIndex,
      segmentCount,
      nextEvents,
      visibleNextEvents: page.data.nextEventsExpanded ? nextEvents : nextEvents.slice(0, 5),
      matrix,
      journey,
      summaryLabel,
      sourceVerifiedLabel: reference.sourceVerifiedOn.replace(/-/g, '/'),
      emptyMessage: occurrences.length === 0 ? EMPTY_HORIZON_MESSAGE : null,
      pageError: null,
    })
    if (page.reminderController) syncReminders(page, page.reminderController.state)
  } catch {
    page.eventItems = []
    page.setData({
      nextEvents: [],
      visibleNextEvents: [],
      matrix: null,
      journey: [],
      emptyMessage: null,
      pageError: ERROR_MESSAGE,
    })
  }
}

const clearMinuteTimer = (page: MajorEventPageContext): void => {
  if (page.minuteTimer !== null) clearTimeout(page.minuteTimer)
  page.minuteTimer = null
}

const scheduleMinuteRefresh = (page: MajorEventPageContext): void => {
  clearMinuteTimer(page)
  if (!page.isPageVisible) return
  const delay = 60_000 - (Date.now() % 60_000)
  page.minuteTimer = setTimeout(() => {
    page.minuteTimer = null
    if (!page.isPageVisible) return
    refreshPage(page)
    scheduleMinuteRefresh(page)
  }, delay)
}

const updateIconFallbacks = (page: MajorEventPageContext): void => {
  const failedCategories = new Set(page.data.failedCategoryIconIds)
  const failedRegions = new Set(page.data.failedRegionIconIds)
  const replaceItem = (item: MajorEventPageItem): MajorEventPageItem =>
    pageItem(
      item,
      page.majorEventReference as RuntimeMajorEventReference,
      failedRegions,
      failedCategories,
    )
  const matrix = page.data.matrix
    ? {
        ...page.data.matrix,
        rows: page.data.matrix.rows.map((row) => ({
          ...row,
          iconFailed: failedRegions.has(row.zoneId),
          slots: row.slots.map((slot) => ({
            ...slot,
            events: slot.events.map(replaceItem),
          })),
        })),
      }
    : null
  const journey = page.data.journey.map((day) => ({
    ...day,
    timeGroups: day.timeGroups.map((group) => ({
      ...group,
      events: group.events.map(replaceItem),
    })),
  }))
  page.eventItems = page.eventItems.map(replaceItem)
  page.setData({
    matrix,
    journey,
    nextEvents: page.data.nextEvents.map((item) => ({
      ...replaceItem(item),
      waitLabel: item.waitLabel,
    })),
    visibleNextEvents: page.data.visibleNextEvents.map((item) => ({
      ...replaceItem(item),
      waitLabel: item.waitLabel,
    })),
    detailEventSnapshot:
      page.data.detailEventSnapshot === null ? null : replaceItem(page.data.detailEventSnapshot),
  })
}

Page({
  data: {
    timeZone: 'auto',
    timeZoneLabel: '',
    timeZoneIndex: 0,
    timeZoneOptions: timeZones.map((zone) =>
      zone === 'auto' ? '跟隨手機（自動調整夏令時間）' : offsetLabel(zone),
    ),
    reminderRewards: {},
    reminderChecks: {},
    reminderBusy: true,
    subscribingKey: '',
    activeView: 'matrix',
    selectedEventTypeId: 'pop1',
    selectedEventTypeName: '奢侈',
    selectedZoneId: '',
    selectedZoneIndex: 0,
    eventTypeOptions: [],
    zoneOptions: [],
    nextEventsExpanded: false,
    nextEvents: [],
    visibleNextEvents: [],
    horizonHours: 72,
    nowUnixSeconds: 0,
    segmentIndex: 0,
    segmentCount: 11,
    matrix: null,
    journey: [],
    summaryLabel: '',
    sourceVerifiedLabel: '',
    detailOffset: '',
    reminderCutoff: 0,
    reminderTimes: '',
    emptyMessage: null,
    pageError: null,
    detailEventSnapshot: null,
    failedRegionIconIds: [],
    failedCategoryIconIds: [],
  } as MajorEventPageData,

  onLoad(query?: Record<string, string | undefined>) {
    const page = this as unknown as MajorEventPageContext
    const timeZone = readTimeZone()
    page.setData({ timeZone, timeZoneIndex: timeZones.indexOf(timeZone) })
    page.eventItems = []
    page.majorEventReference = null
    page.tradeReference = null
    page.minuteTimer = null
    page.isPageVisible = false
    page.reminderController = createMajorEventReminderController({
      service: createMajorEventReminderService(),
      platform: createMajorEventReminderPlatform(),
      storage: {
        // 原生 storage 由微信按小程序及帳戶隔離，不接受頁面傳來的身分值。
        accountScoped: true,
        read: () => wx.getStorageSync(REMINDER_STORAGE_KEY),
        write: (value) => wx.setStorageSync(REMINDER_STORAGE_KEY, value),
      },
      now: () => Math.floor(Date.now() / 1000),
      requestId: () =>
        `reminder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
      onChange: (state) => syncReminders(page, state),
      onNotice: (title) => wx.showToast({ title, icon: 'none', duration: 3500 }),
    })
    try {
      page.majorEventReference = validateMajorEventReference(getMajorEventReference())
      page.tradeReference = validateTradeReference(getTradeReference())
      page.setData({
        eventTypeOptions: page.majorEventReference.eventTypes.map((event) => ({
          id: event.id,
          name: event.name,
          iconPath: `/subpkg-trade/assets/major-events/event-${event.id}.png`,
        })),
        zoneOptions: [
          { id: '', name: '全部海域' },
          ...page.majorEventReference.zones.map((zone) => ({ id: zone.id, name: zone.name })),
        ],
      })
      wx.setNavigationBarTitle({ title: '大流行時刻表' })
      refreshPage(page)
      if (
        query?.zoneId &&
        query.eventTypeId &&
        /^\d{1,12}$/.test(query.triggerAtUnixSeconds ?? '')
      ) {
        const item = occurrencePageItem(page, {
          zoneId: query.zoneId,
          eventTypeId: query.eventTypeId,
          triggerAtUnixSeconds: Number(query.triggerAtUnixSeconds),
        })
        if (item)
          page.setData({
            ...detailTimes(item, page.data.timeZone, page.data.nowUnixSeconds),
            detailEventSnapshot: copyEventSnapshot(item),
          })
      }
    } catch {
      page.setData({
        pageError: ERROR_MESSAGE,
        matrix: null,
        journey: [],
        emptyMessage: null,
      })
    }
  },

  onShow() {
    const page = this as unknown as MajorEventPageContext
    page.isPageVisible = true
    if (page.majorEventReference === null || page.tradeReference === null) return
    // 首次 onShow 緊接 onLoad，跨分鐘或上次失敗才重算。
    if (
      page.data.pageError ||
      Math.floor(page.data.nowUnixSeconds / 60) !== Math.floor(Date.now() / 60000)
    )
      refreshPage(page)
    scheduleMinuteRefresh(page)
    void page.reminderController?.refresh()
  },

  onHide() {
    const page = this as unknown as MajorEventPageContext
    page.isPageVisible = false
    clearMinuteTimer(page)
  },

  onUnload() {
    const page = this as unknown as MajorEventPageContext
    page.isPageVisible = false
    clearMinuteTimer(page)
    page.reminderController?.destroy()
    page.reminderController = null
  },

  async onPullDownRefresh() {
    const page = this as unknown as MajorEventPageContext
    try {
      if (page.majorEventReference !== null && page.tradeReference !== null) refreshPage(page)
      await page.reminderController?.refresh(true)
    } finally {
      wx.stopPullDownRefresh()
    }
  },

  onHorizonTap(event: WechatMiniprogram.BaseEvent) {
    const horizonHours = Number(getEventDataset(event).horizonHours)
    if (horizonHours !== 24 && horizonHours !== 72 && horizonHours !== 168) return
    const page = this as unknown as MajorEventPageContext
    page.setData({
      horizonHours,
      segmentCount: matrixSegmentCount(page.data.nowUnixSeconds, horizonHours),
      segmentIndex: 0,
    })
    refreshPage(page)
  },

  onViewTap(event: WechatMiniprogram.BaseEvent) {
    const view = getEventDataset(event).view
    if (view === 'matrix' || view === 'journey' || view === 'type') {
      const page = this as unknown as MajorEventPageContext
      page.setData({ activeView: view })
      refreshPage(page)
    }
  },

  onEventTypeTap(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const selected = page.data.eventTypeOptions.find(
      (item) => item.id === getEventDataset(event).eventTypeId,
    )
    if (!selected) return
    page.setData({
      selectedEventTypeId: selected.id,
      selectedEventTypeName: selected.name,
      nextEventsExpanded: false,
    })
    refreshPage(page)
  },

  onTimeZoneChange(event: { detail: { value: string | number } }) {
    const page = this as unknown as MajorEventPageContext
    const timeZoneIndex = Number(event.detail.value)
    const timeZone = timeZones[timeZoneIndex]
    if (timeZone === undefined) return
    page.setData({ timeZone, timeZoneIndex })
    refreshPage(page)
    try {
      wx.setStorageSync(zoneStorageKey, timeZone)
    } catch {
      wx.showToast({ title: '時區僅本次生效，請稍後重試', icon: 'none' })
    }
  },
  onZoneChange(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const index = Number((event as unknown as { detail?: { value?: unknown } }).detail?.value)
    if (!Number.isInteger(index) || index < 0) return
    const selected = page.data.zoneOptions[index]
    if (!selected) return
    page.setData({
      selectedZoneId: selected.id,
      selectedZoneIndex: index,
      nextEventsExpanded: false,
    })
    refreshPage(page)
  },

  onToggleNextEvents() {
    const page = this as unknown as MajorEventPageContext
    const expanded = !page.data.nextEventsExpanded
    page.setData({
      nextEventsExpanded: expanded,
      visibleNextEvents: expanded ? page.data.nextEvents : page.data.nextEvents.slice(0, 5),
    })
  },

  onSegmentTap(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const delta = Number(getEventDataset(event).delta)
    if (!Number.isInteger(delta) || delta === 0) return
    const segmentIndex = Math.min(
      Math.max(page.data.segmentIndex + delta, 0),
      page.data.segmentCount - 1,
    )
    page.setData({ segmentIndex })
    refreshPage(page, page.data.nowUnixSeconds)
  },

  onEventTap(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const eventKey = getEventDataset(event).eventKey
    if (typeof eventKey !== 'string') return
    const selected = [...page.eventItems, ...page.data.nextEvents].find(
      (item) => item.key === eventKey,
    )
    if (selected === null || selected === undefined) return
    page.setData({
      ...detailTimes(selected, page.data.timeZone, Math.floor(Date.now() / 1000)),
      detailEventSnapshot: copyEventSnapshot(selected),
    })
  },

  onCloseDetail() {
    const page = this as unknown as MajorEventPageContext
    page.setData({
      detailEventSnapshot: null,
    })
  },

  onDetailSheetTap() {},

  onReminderTap(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const key = getEventDataset(event).eventKey
    const selected = [
      ...page.eventItems,
      ...page.data.nextEvents,
      ...(page.data.detailEventSnapshot ? [page.data.detailEventSnapshot] : []),
    ].find((item) => item.key === key)
    return selected && page.reminderController
      ? page.reminderController.toggle({
          ...selected,
          utcOffsetMinutes: offsetAt(page.data.timeZone, selected.triggerAtUnixSeconds),
        })
      : Promise.resolve()
  },

  onRegionIconError(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const zoneId = getEventDataset(event).zoneId
    if (typeof zoneId !== 'string' || page.data.failedRegionIconIds.includes(zoneId)) return
    page.setData({ failedRegionIconIds: [...page.data.failedRegionIconIds, zoneId] })
    updateIconFallbacks(page)
  },

  onCategoryIconError(event: WechatMiniprogram.BaseEvent) {
    const page = this as unknown as MajorEventPageContext
    const categoryId = getEventDataset(event).categoryId
    if (typeof categoryId !== 'string' || page.data.failedCategoryIconIds.includes(categoryId)) {
      return
    }
    page.setData({ failedCategoryIconIds: [...page.data.failedCategoryIconIds, categoryId] })
    updateIconFallbacks(page)
  },
} satisfies MajorEventPageConfig)
