import { subscriptionAdUnits } from '../../runtime/subscription-ad-units'
import {
  watchSubscriptionAd,
  createMajorEventReminderPlatform,
  type MajorEventReminderPlatform,
} from '../../runtime/major-event-reminder-platform'
import {
  cancelAnnouncementReminder,
  getAnnouncementReminder,
  requestAnnouncementReminder,
  type AnnouncementReminderStatus,
} from '../../runtime/game-announcement-subscription-service'

export const createReminderData = () => ({
  reminder: { templateId: '', state: 'idle', revision: 0 } as AnnouncementReminderStatus,
  reminderRewarded: false,
  reminderBusy: false,
  reminderMessage: '',
})

type ReminderData = ReturnType<typeof createReminderData>
interface ReminderPage {
  data: ReminderData
  reminderVersion: number
  adPlatform: MajorEventReminderPlatform | null
  setData(patch: Partial<ReminderData>): void
  loadReminder(): Promise<void>
}

// 兩頁共用訂閱流程，廣告實例和未完成的請求各自隨頁面釋放。
export const announcementReminder = {
  reminderVersion: 0,
  adPlatform: null as MajorEventReminderPlatform | null,

  disposeReminder(this: ReminderPage) {
    this.reminderVersion++
    this.adPlatform?.destroy()
    this.adPlatform = null
  },

  async loadReminder(this: ReminderPage) {
    const version = ++this.reminderVersion
    try {
      const reminder = await getAnnouncementReminder()
      if (version !== this.reminderVersion) return
      const current = this.data.reminder
      const reset =
        reminder.templateId !== current.templateId ||
        reminder.revision !== current.revision ||
        reminder.state === 'pending' ||
        reminder.state === 'sending'
      this.setData({ reminder, ...(reset ? { reminderRewarded: false, reminderMessage: '' } : {}) })
      if (
        reminder.templateId &&
        reminder.state !== 'pending' &&
        reminder.state !== 'sending' &&
        !this.data.reminderRewarded &&
        subscriptionAdUnits.announcement &&
        !this.adPlatform
      ) {
        this.adPlatform = createMajorEventReminderPlatform()
        this.adPlatform.preloadAd?.(subscriptionAdUnits.announcement)
      }
    } catch {
      // 讀取公告時，提醒服務可能還未啟用。
    }
  },

  async onReminderTap(this: ReminderPage) {
    const { reminder, reminderBusy } = this.data
    if (
      reminderBusy ||
      reminder.state === 'sending' ||
      (!reminder.templateId && reminder.state !== 'pending')
    )
      return
    const version = ++this.reminderVersion
    this.setData({ reminderBusy: true, reminderMessage: '' })
    try {
      if (reminder.state !== 'pending' && !subscriptionAdUnits.announcement) {
        this.setData({ reminderMessage: '提醒廣告尚未設定，暫時無法訂閱。' })
        return
      }
      let message = '未開啟公告提醒'
      const next = await (reminder.state === 'pending'
        ? cancelAnnouncementReminder(reminder.revision)
        : requestAnnouncementReminder(reminder, async () => {
            if (version !== this.reminderVersion) return false
            if (this.data.reminderRewarded) return true
            this.adPlatform ??= createMajorEventReminderPlatform()
            const result = await watchSubscriptionAd(this.adPlatform, 'announcement')
            if (version !== this.reminderVersion) return false
            message = result.message
            if (result.completed) this.setData({ reminderRewarded: true })
            return result.completed
          }))
      if (version !== this.reminderVersion) return
      if (next) this.setData({ reminder: next, reminderRewarded: false })
      else this.setData({ reminderMessage: message })
    } catch {
      if (version === this.reminderVersion) {
        this.setData({ reminderBusy: false, reminderMessage: '暫時無法確認訂閱，請再試一次' })
        void this.loadReminder()
      }
    } finally {
      if (version === this.reminderVersion) {
        this.setData({ reminderBusy: false })
      }
    }
  },
}
