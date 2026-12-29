import { ReminderAdError } from './major-event-reminder-ad-diagnostic'
import { canRetryFleetAd, createMajorEventReminderPlatform } from './major-event-reminder-platform'

const units = { fleet: 'adunit-289cdc5edf80808b', coupon: 'adunit-0a73cce468be2588' }

interface AdPage {
  data: {
    mode: string
    canRecalculate: boolean
    watchingAd: boolean
    isCalculating: boolean
    remainingCalculations: number | null
    accountCheck: string
    ownershipUnknown: boolean
    ownershipIssues: readonly unknown[]
  }
}

const newSession = () => ({ platform: createMajorEventReminderPlatform(), hidden: false })
const fleetAds = new WeakMap<object, ReturnType<typeof newSession>>()
export function preloadFleetAd(page: AdPage) {
  const d = page.data
  if (
    d.mode !== 'auto' ||
    !d.canRecalculate ||
    d.remainingCalculations !== 0 ||
    d.isCalculating ||
    d.watchingAd ||
    d.accountCheck ||
    d.ownershipUnknown ||
    d.ownershipIssues.length ||
    fleetAds.has(page)
  )
    return
  const session = newSession()
  fleetAds.set(page, session)
  session.platform.preloadAd?.(units.fleet)
}
export function releaseFleetAd(page: AdPage, unloading = false) {
  const session = fleetAds.get(page)
  if (!session) return
  session.hidden = true
  // 已要求展示時保留原生關閉回調；離頁後即使立刻返回也不再補播。
  if (!unloading && page.data.watchingAd) {
    session.platform.cancelPendingAd?.()
    return
  }
  fleetAds.delete(page)
  session.platform.destroy()
}
export async function watchActionAd(
  kind: keyof typeof units,
  page?: object,
  canShow?: () => boolean,
): Promise<boolean> {
  const id = units[kind]
  const session = (page && fleetAds.get(page)) || newSession()
  const current = () => !session.hidden && (!canShow || canShow())
  const fail = (title: string) => {
    if (!current()) return false
    wx.showToast({ title, icon: 'none', ...(kind === 'fleet' ? { duration: 3500 } : {}) })
    return false
  }
  if (!id) return fail('廣告尚未設定，暫時無法使用')
  const { platform } = session
  if (page) fleetAds.set(page, session)
  try {
    return (
      (await platform.watchAd(id, current, kind === 'fleet' ? 'fleet' : undefined)) ||
      fail('未完整觀看廣告，請重試')
    )
  } catch (error) {
    if (kind === 'fleet' && error instanceof ReminderAdError) {
      const reason = error.diagnostics.find((d) => !canRetryFleetAd(d))
      const message = reason ? new ReminderAdError([reason]).message : error.message
      return fail(message.replace(/。$/, '') + '，請稍後再試')
    }
    return fail('廣告暫時無法播放，請稍後再試')
  } finally {
    if (!page || fleetAds.get(page) === session) {
      if (page) fleetAds.delete(page)
      platform.destroy()
    }
  }
}
