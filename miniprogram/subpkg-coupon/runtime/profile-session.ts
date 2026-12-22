import { foreground, inVisit, markLocalOperation } from '../../runtime/foreground'

// 此標記只證明沿用同一本機儲存區。提交時仍會核對完整玩家清單，雲端照常驗證身分。
export function openProfileSession(kind: 'coupon-profiles' | 'coupon-redeem') {
  const visit = foreground()
  const marker = markLocalOperation(kind)
  return {
    status: () =>
      marker ? marker.status() : inVisit(visit) ? ('same' as const) : ('different' as const),
    current: () => (marker ? marker.matches() : inVisit(visit)),
    release: () => marker?.release(),
  }
}
