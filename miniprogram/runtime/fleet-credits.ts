import { watchActionAd } from './action-ad'
import { foreground, inVisit, markLocalOperation } from './foreground'

const key = 'fleet_calculations_v1'
export function credits(): number | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const n: unknown = wx.getStorageSync(key)
      if (n === '' || n === undefined) {
        if (!wx.getStorageInfoSync?.().keys.includes(key)) return 0
      } else if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 10) {
        return n
      }
    } catch {
      // 只補讀本機一次，讀不到不能當作已用完。
    }
  }
  return null
}

function storeCredits(n: number): boolean {
  try {
    wx.setStorageSync(key, n)
  } catch {
    return false
  }
  return credits() === n
}

export function beginCreditUse(): 0 | null | { spend(): number | null; release(): void } {
  const balance = credits()
  if (balance === null || balance === 0) return balance
  const visit = foreground()
  const marker = markLocalOperation('fleet-calculation')
  if (!marker) return null
  return {
    spend() {
      if (!inVisit(visit) || !marker.matches() || credits() !== balance) return null
      return storeCredits(balance - 1) ? balance - 1 : null
    },
    release: marker.release,
  }
}

export async function watchForCredits(isCurrent: () => boolean, page: object) {
  const visit = foreground()
  const marker = markLocalOperation('fleet-ad')
  if (!marker) return 'storage-error'
  const current = () => inVisit(visit) && marker.matches() && isCurrent() && credits() === 0
  try {
    if (!(await watchActionAd('fleet', page, current))) return 'closed'
    if (!current()) return 'stale'
    return storeCredits(10) ? 'granted' : 'storage-error'
  } finally {
    marker.release()
  }
}
