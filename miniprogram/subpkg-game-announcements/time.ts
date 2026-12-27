// 公開副本按最近一次核對時間計算，不依賴雲端排程或手機時區。
export const validUntil = (checkedAt: number) => checkedAt + 15 * 60_000
export const freshAt = (checkedAt: number, now = Date.now()) =>
  now >= checkedAt && now < validUntil(checkedAt)
