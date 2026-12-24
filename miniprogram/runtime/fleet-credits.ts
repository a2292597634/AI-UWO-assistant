const key = 'fleet_calculations_v1'
export function credits(): number {
  try {
    const n: unknown = wx.getStorageSync(key)
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10 ? n : 0
  } catch {
    return 0
  }
}
export function storeCredits(n: number): boolean {
  if (n < 0 || n > 10) return false
  try {
    wx.setStorageSync(key, n)
    return wx.getStorageSync(key) === n
  } catch {
    return false
  }
}
