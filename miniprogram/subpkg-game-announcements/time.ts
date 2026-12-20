// 北京時間雙數整點採集，與 Unix 紀元的兩小時邊界對齊。
const cycle = 2 * 60 * 60 * 1000
const minute = 60 * 1000
export const round = (now: number) => Math.floor(now / cycle) * cycle
export const graceEnd = (now: number) => round(now) + 5 * minute
export const deliveryEnd = (now: number) => round(now) + 6 * minute
export function validUntil(checkedAt: number) {
  return checkedAt < graceEnd(checkedAt) ? graceEnd(checkedAt) : round(checkedAt) + cycle
}
export const freshAt = (checkedAt: number, now = Date.now()) =>
  now >= checkedAt && now < validUntil(checkedAt)
