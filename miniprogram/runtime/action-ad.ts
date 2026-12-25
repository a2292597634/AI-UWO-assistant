import { createMajorEventReminderPlatform } from './major-event-reminder-platform'

const units = { fleet: 'adunit-289cdc5edf80808b', coupon: 'adunit-0a73cce468be2588' }
export async function watchActionAd(kind: keyof typeof units): Promise<boolean> {
  const id = units[kind]
  const fail = (title: string) => {
    wx.showToast({ title, icon: 'none' })
    return false
  }
  if (!id) return fail('廣告尚未設定，暫時無法使用')
  const platform = createMajorEventReminderPlatform()
  try {
    return (await platform.watchAd(id)) || fail('未完整觀看廣告，請重試')
  } catch {
    return fail('廣告暫時無法播放，請稍後再試')
  } finally {
    platform.destroy()
  }
}
