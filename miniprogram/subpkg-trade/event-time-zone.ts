export type EventTimeZone = 'auto' | number
export const zoneStorageKey = 'major-event-time-zone-v1'
export const timeZones: EventTimeZone[] = [
  'auto',
  ...Array.from({ length: 27 }, (_, i) => (i - 12) * 60)
    .concat([-570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825])
    .sort((a, b) => a - b),
]
export function readTimeZone(): EventTimeZone {
  try {
    const stored: unknown = wx.getStorageSync(zoneStorageKey)
    if (typeof stored === 'number' && timeZones.includes(stored)) return stored
  } catch {
    // 儲存不可用時仍可跟隨裝置。
  }
  return 'auto'
}
export function phoneOffset(seconds: number): number | null {
  try {
    const offset = -new Date(seconds * 1000).getTimezoneOffset()
    if (Number.isInteger(offset) && offset >= -720 && offset <= 840) return offset
  } catch {
    // 裝置未提供時差。
  }
  return null
}
export function offsetAt(zone: EventTimeZone, seconds: number): number {
  return zone === 'auto' ? (phoneOffset(seconds) ?? 480) : zone
}
export function offsetLabel(minutes: number): string {
  const value = Math.abs(minutes)
  return (
    'UTC' +
    (minutes < 0 ? '-' : '+') +
    String(Math.floor(value / 60)).padStart(2, '0') +
    ':' +
    String(value % 60).padStart(2, '0')
  )
}
export function zoneLabel(zone: EventTimeZone, seconds: number): string {
  if (zone !== 'auto') return '時區 ' + offsetLabel(zone)
  const offset = phoneOffset(seconds)
  return offset === null ? '請選時區 UTC+08:00' : '手機 ' + offsetLabel(offset)
}
