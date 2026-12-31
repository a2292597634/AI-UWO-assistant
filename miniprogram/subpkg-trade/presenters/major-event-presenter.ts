import { REMINDER_LEAD_SECONDS } from '../../contracts/major-event-reminder'
import type { MajorEventOccurrence } from '../domain/major-event-forecast'
import type {
  RuntimeMajorEventReference,
  RuntimeMajorEventZone,
  RuntimeTradeReference,
} from '../../contracts/runtime-data'
import { offsetAt, type EventTimeZone } from '../event-time-zone'
import { getTradeCategoryIconPath } from '../trade-category-icons'

export interface MajorEventCategoryView {
  id: string
  name: string
  iconPath: string
}

export interface MajorEventListViewItem extends MajorEventOccurrence {
  dateKey: string
  dateLabel: string
  timeLabel: string
  minuteLabel: string
  isOngoingCandidate: boolean
  eventColorToken: string
  categories: MajorEventCategoryView[]
}

export interface MajorEventMatrixHeaderSlot {
  index: number
  startUnixSeconds: number
  timeLabel: string
  isCurrentHour: boolean
}

export interface MajorEventMatrixSlot extends MajorEventMatrixHeaderSlot {
  events: MajorEventListViewItem[]
}

export interface MajorEventMatrixZoneRow {
  zoneId: string
  zoneName: string
  iconPath: string
  slots: MajorEventMatrixSlot[]
}

export interface MajorEventMatrixView {
  segmentStartUnixSeconds: number
  segmentEndUnixSeconds: number
  segmentStartLabel: string
  segmentEndLabel: string
  headerSlots: MajorEventMatrixHeaderSlot[]
  rows: MajorEventMatrixZoneRow[]
}

export interface MajorEventJourneyTimeGroup {
  timeKey: string
  timeLabel: string
  events: MajorEventListViewItem[]
}

export interface MajorEventJourneyDayGroup {
  dateKey: string
  dateLabel: string
  timeGroups: MajorEventJourneyTimeGroup[]
}

const EVENT_COLOR_TOKENS: Readonly<Record<string, string>> = {
  pop1: '--uwo-color-event-forest',
  pop2: '--uwo-color-event-sea',
  pop3: '--uwo-color-event-forest',
  pop4: '--uwo-color-event-brass',
  pop5: '--uwo-color-event-rust',
  pop6: '--uwo-color-event-rust',
  pop7: '--uwo-color-event-rust',
  pop8: '--uwo-color-event-brass',
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

const gameDateParts = (unixSeconds: number, zone: EventTimeZone) => {
  const date = new Date((unixSeconds + offsetAt(zone, unixSeconds) * 60) * 1000)
  if (!Number.isFinite(date.getTime())) throw new Error('無效的遊戲時間')
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = pad2(date.getUTCMonth() + 1)
  const day = pad2(date.getUTCDate())
  return {
    date,
    dateKey: `${year}-${month}-${day}`,
    dateLabel: `${year}/${month}/${day}`,
  }
}

const dateTimeLabel = (unixSeconds: number, zone: EventTimeZone): string => {
  const { date, dateLabel } = gameDateParts(unixSeconds, zone)
  return `${dateLabel} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`
}

export const presentReminderTimes = (start: number, now: number, zone: EventTimeZone): string =>
  start - REMINDER_LEAD_SECONDS > now
    ? dateTimeLabel(Math.round((start - REMINDER_LEAD_SECONDS) / 60) * 60, zone).slice(5)
    : ''

export const presentMajorEvent = (
  occurrence: MajorEventOccurrence,
  tradeReference: RuntimeTradeReference,
  isOngoingCandidate = false,
  zone: EventTimeZone = 480,
): MajorEventListViewItem => {
  const colorToken = EVENT_COLOR_TOKENS[occurrence.eventTypeId]
  if (colorToken === undefined) {
    throw new Error(`大流行事件缺少色彩 Token：${occurrence.eventTypeId}`)
  }

  const { date, dateKey, dateLabel } = gameDateParts(
    Math.round(occurrence.triggerAtUnixSeconds / 60) * 60,
    zone,
  )
  const displayedMinute = date.getUTCMinutes()
  const timeLabel = `${pad2(date.getUTCHours())}:${pad2(displayedMinute)}`
  const minuteLabel = displayedMinute === 0 ? '整點' : `${pad2(displayedMinute)} 分`

  const categories = occurrence.tradeTypeIds.map((categoryId): MajorEventCategoryView => {
    const category = tradeReference.tradeTypes.find((item) => item.id === categoryId)
    const iconPath = getTradeCategoryIconPath(categoryId)
    if (category === undefined || category.name.length === 0 || iconPath === null) {
      throw new Error(`大流行事件 ${occurrence.eventTypeId} 缺少交易品類名稱或圖示：${categoryId}`)
    }
    return { id: category.id, name: category.name, iconPath }
  })

  return {
    ...occurrence,
    dateKey,
    dateLabel,
    timeLabel,
    minuteLabel,
    isOngoingCandidate,
    eventColorToken: colorToken,
    categories,
  }
}

export const presentMajorEventMatrix = (
  futureOccurrences: readonly MajorEventOccurrence[],
  ongoingOccurrences: readonly MajorEventOccurrence[],
  reference: RuntimeMajorEventReference,
  tradeReference: RuntimeTradeReference,
  segmentStartUnixSeconds: number,
  slotCount: number,
  currentHourStartUnixSeconds: number,
  timeZone: EventTimeZone = 480,
): MajorEventMatrixView => {
  if (!Number.isFinite(segmentStartUnixSeconds)) {
    throw new Error(`無效的大流行矩陣段起點：${segmentStartUnixSeconds}`)
  }
  if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 7) {
    throw new Error(`大流行矩陣槽數必須介於 1 至 7：${slotCount}`)
  }
  if (!Number.isFinite(currentHourStartUnixSeconds)) {
    throw new Error(`無效的大流行目前時段：${currentHourStartUnixSeconds}`)
  }

  const segmentEndUnixSeconds = segmentStartUnixSeconds + slotCount * 3600
  const headerSlots = Array.from({ length: slotCount }, (_, index): MajorEventMatrixHeaderSlot => {
    const startUnixSeconds = segmentStartUnixSeconds + index * 3600
    return {
      index,
      startUnixSeconds,
      timeLabel: dateTimeLabel(startUnixSeconds, timeZone).slice(-5),
      isCurrentHour: startUnixSeconds === currentHourStartUnixSeconds,
    }
  })
  const eventTypeOrder = new Map(reference.eventTypes.map((event, index) => [event.id, index]))
  const rows = reference.zones.map((zone: RuntimeMajorEventZone): MajorEventMatrixZoneRow => ({
    zoneId: zone.id,
    zoneName: zone.name,
    iconPath: zone.iconPath,
    slots: headerSlots.map((slot): MajorEventMatrixSlot => {
      const slotEvents = new Map<
        string,
        { event: MajorEventOccurrence; isOngoingCandidate: boolean }
      >()
      futureOccurrences
        .map((event, originalIndex) => ({ event, originalIndex }))
        .filter(
          ({ event }) =>
            event.zoneId === zone.id &&
            Math.floor((event.triggerAtUnixSeconds - segmentStartUnixSeconds) / 3600) ===
              slot.index,
        )
        .sort(
          (left, right) =>
            left.event.triggerAtUnixSeconds - right.event.triggerAtUnixSeconds ||
            left.originalIndex - right.originalIndex,
        )
        .forEach(({ event }) => slotEvents.set(event.key, { event, isOngoingCandidate: false }))

      if (slot.isCurrentHour) {
        ongoingOccurrences
          .filter((event) => event.zoneId === zone.id)
          .forEach((event) => {
            const existing = slotEvents.get(event.key)
            slotEvents.set(event.key, {
              event,
              isOngoingCandidate: existing?.isOngoingCandidate ?? true,
            })
          })
      }

      const orderedEvents = [...slotEvents.values()].sort((left, right) => {
        if (slot.isCurrentHour) {
          return (
            (eventTypeOrder.get(left.event.eventTypeId) ?? Number.MAX_SAFE_INTEGER) -
              (eventTypeOrder.get(right.event.eventTypeId) ?? Number.MAX_SAFE_INTEGER) ||
            left.event.triggerAtUnixSeconds - right.event.triggerAtUnixSeconds
          )
        }
        return left.event.triggerAtUnixSeconds - right.event.triggerAtUnixSeconds
      })
      const visibleEvents = slot.isCurrentHour ? orderedEvents.slice(0, 2) : orderedEvents

      return {
        ...slot,
        events: visibleEvents.map(({ event, isOngoingCandidate }) =>
          presentMajorEvent(event, tradeReference, isOngoingCandidate, timeZone),
        ),
      }
    }),
  }))

  return {
    segmentStartUnixSeconds,
    segmentEndUnixSeconds,
    segmentStartLabel: dateTimeLabel(segmentStartUnixSeconds, timeZone),
    segmentEndLabel: dateTimeLabel(segmentEndUnixSeconds, timeZone),
    headerSlots,
    rows,
  }
}

export const presentMajorEventJourney = (
  occurrences: readonly MajorEventOccurrence[],
  tradeReference: RuntimeTradeReference,
  timeZone: EventTimeZone = 480,
): MajorEventJourneyDayGroup[] => {
  const sortedOccurrences = occurrences
    .map((event, originalIndex) => ({ event, originalIndex }))
    .sort(
      (left, right) =>
        left.event.triggerAtUnixSeconds - right.event.triggerAtUnixSeconds ||
        left.originalIndex - right.originalIndex,
    )

  const days = new Map<string, MajorEventJourneyDayGroup>()
  for (const { event } of sortedOccurrences) {
    const viewItem = presentMajorEvent(event, tradeReference, false, timeZone)
    let day = days.get(viewItem.dateKey)
    if (day === undefined) {
      day = {
        dateKey: viewItem.dateKey,
        dateLabel: viewItem.dateLabel,
        timeGroups: [],
      }
      days.set(viewItem.dateKey, day)
    }

    const timeKey = String(Math.round(event.triggerAtUnixSeconds / 60))
    let timeGroup = day.timeGroups.find((group) => group.timeKey === timeKey)
    if (timeGroup === undefined) {
      timeGroup = { timeKey, timeLabel: viewItem.timeLabel, events: [] }
      day.timeGroups.push(timeGroup)
    }
    timeGroup.events.push(viewItem)
  }

  return [...days.values()]
}
