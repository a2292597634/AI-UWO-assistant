import { subscriptionAdUnits } from '../../runtime/subscription-ad-units'
import {
  watchSubscriptionAd,
  createMajorEventReminderPlatform,
  type MajorEventReminderPlatform,
} from '../../runtime/major-event-reminder-platform'
import {
  cancelAnnouncementReminder,
  requestAnnouncementReminder,
  type AnnouncementReminderStatus,
} from '../../runtime/game-announcement-subscription-service'

import { round, deliveryEnd } from '../time'
import { readStatus, beginChange, needsConfirmation } from '../status'
import { markLocalOperation, foreground, inVisit, type Visit } from '../../runtime/foreground'

export const createReminderData = () => ({
  reminder: { templateId: '', state: 'idle', revision: 0 } as AnnouncementReminderStatus,
  reminderRewarded: false,
  reminderBusy: false,
  reminderFailed: false,
  reminderChecking: false,
  reminderMessage: '',
})

type ReminderData = ReturnType<typeof createReminderData>
interface ReminderPage {
  data: ReminderData
  reminderVersion: number
  adPlatform: MajorEventReminderPlatform | null
  setData(patch: Partial<ReminderData>): void
  reminderTimer?: ReturnType<typeof setTimeout>
  reminderPaused?: boolean
  watchingAd?: boolean
  unverifiedAd?: boolean
  pauseReminder(): void
  reminderAt?: number
  reminderVisit?: Visit
  watched?: {
    marker: NonNullable<ReturnType<typeof markLocalOperation>>
    templateId: string
    revision: number
  }
  loadReminder(force?: boolean): Promise<void>
}

// 只對待發或發送中的狀態安排一次複查。普通頁面沒有固定輪詢。
function schedule(page: ReminderPage, value: AnnouncementReminderStatus, at: number) {
  clearTimeout(page.reminderTimer)
  if (page.reminderPaused || !['sending', 'pending'].includes(value.state)) return
  const end = deliveryEnd(at)
  const checkAt =
    value.state === 'sending'
      ? at + 120_001
      : at < end
        ? end
        : deliveryEnd(round(at) + 2 * 3600_000)
  page.reminderTimer = setTimeout(
    () => {
      if (
        !page.reminderPaused &&
        page.reminderVisit &&
        inVisit(page.reminderVisit) &&
        !page.data.reminderBusy
      )
        void page.loadReminder(true)
    },
    Math.max(1, checkAt - Date.now()),
  )
}

// 兩頁共用訂閱流程，廣告實例和未完成的請求各自隨頁面釋放。
export const announcementReminder = {
  reminderVersion: 0,
  adPlatform: null as MajorEventReminderPlatform | null,

  pauseReminder(this: ReminderPage) {
    this.reminderPaused = true
    clearTimeout(this.reminderTimer)
  },
  disposeReminder(this: ReminderPage) {
    this.pauseReminder()
    this.reminderVersion++
    this.watched?.marker.release()
    this.watched = undefined
    this.adPlatform?.destroy()
    this.adPlatform = null
  },

  async loadReminder(this: ReminderPage, force = true) {
    this.reminderPaused = false
    clearTimeout(this.reminderTimer)
    const visit = foreground()
    if (this.reminderVisit && !inVisit(this.reminderVisit)) {
      // 舊操作尚未完成時也要先隱藏舊開關。播放中的廣告等待回調，不在新前台重新授權。
      this.setData({
        ...createReminderData(),
        reminderBusy: !!this.watchingAd,
        reminderChecking: !!this.watchingAd,
      })
    }
    if (this.data.reminderBusy) return
    this.reminderVisit = visit
    this.reminderAt = undefined
    this.setData({ reminderChecking: true, reminderFailed: false })
    const version = ++this.reminderVersion
    try {
      const { value: reminder, at } = await readStatus(force)
      if (version !== this.reminderVersion || !inVisit(visit)) return
      this.reminderAt = at
      schedule(this, reminder, at)
      const current = this.data.reminder
      const reset =
        reminder.templateId !== current.templateId ||
        reminder.revision !== current.revision ||
        reminder.state === 'pending' ||
        reminder.state === 'sending'
      this.setData({
        reminder,
        reminderChecking: false,
        reminderFailed: false,
        reminderMessage: '',
        ...(reset ? { reminderRewarded: false } : {}),
      })
      if (this.watched?.marker.matches()) {
        if (
          this.watched.templateId === reminder.templateId &&
          this.watched.revision === reminder.revision &&
          !['pending', 'sending', 'unknown'].includes(reminder.state)
        ) {
          this.setData({
            reminderRewarded: true,
            reminderMessage: '影片已完成，請再次點按確認訂閱',
          })
        } else {
          this.watched.marker.release()
          this.watched = undefined
          this.setData({ reminderRewarded: false })
        }
      }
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
      if (version === this.reminderVersion && inVisit(visit) && this.reminderAt === undefined) {
        this.setData({
          reminderChecking: false,
          reminderFailed: true,
          reminderMessage: '暫時無法確認訂閱，點按重試',
        })
      }
    }
  },

  async onReminderTap(this: ReminderPage) {
    if (this.data.reminderChecking) return
    if (this.data.reminderFailed) {
      await this.loadReminder()
      return
    }
    const { reminder, reminderBusy } = this.data
    if (
      reminderBusy ||
      reminder.state === 'sending' ||
      (!reminder.templateId && reminder.state !== 'pending')
    )
      return
    if (
      this.reminderVisit &&
      (!inVisit(this.reminderVisit) ||
        this.reminderAt === undefined ||
        needsConfirmation(this.reminderAt))
    ) {
      await this.loadReminder()
      if (this.reminderAt !== undefined)
        this.setData({ reminderMessage: '狀態已更新，請再次點按確認' })
      return
    }
    if (reminder.state !== 'pending' && this.unverifiedAd) {
      this.unverifiedAd = false
      this.setData({
        reminderMessage: '上次影片已完成，但暫時無法核對。若要重新觀看，請再點一次。',
      })
      return
    }
    clearTimeout(this.reminderTimer)
    const end = beginChange()
    if (!end) return
    const visit = foreground()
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
            if (version !== this.reminderVersion || !inVisit(visit)) return false
            if (this.data.reminderRewarded) return true
            this.adPlatform ??= createMajorEventReminderPlatform()
            const marker = markLocalOperation('news-ad')
            this.watchingAd = true
            const result = await watchSubscriptionAd(this.adPlatform, 'announcement').catch(
              (error) => {
                this.watchingAd = false
                marker?.release()
                throw error
              },
            )
            this.watchingAd = false
            if (version === this.reminderVersion && result.completed && marker) {
              this.watched = {
                marker,
                templateId: reminder.templateId,
                revision: reminder.revision,
              }
            } else marker?.release()
            if (version !== this.reminderVersion || !inVisit(visit)) {
              if (version === this.reminderVersion && result.completed && !marker)
                this.unverifiedAd = true
              return false
            }
            message = result.message
            if (result.completed) this.setData({ reminderRewarded: true })
            return result.completed
          }))
      if (version !== this.reminderVersion || !inVisit(visit)) return
      if (next) {
        this.watched?.marker.release()
        this.watched = undefined
        this.reminderAt = Date.now()
        this.reminderVisit = visit
        this.setData({ reminder: next, reminderRewarded: false })
      } else this.setData({ reminderMessage: message })
    } catch {
      if (version === this.reminderVersion) {
        this.setData({ reminderBusy: false, reminderMessage: '暫時無法確認訂閱，請再試一次' })
        end()
        await this.loadReminder()
      }
    } finally {
      end()
      if (version === this.reminderVersion && !inVisit(visit)) {
        this.setData(createReminderData())
        if (foreground().visible && !this.reminderPaused) await this.loadReminder()
      } else if (version === this.reminderVersion) {
        if (this.reminderAt !== undefined) schedule(this, this.data.reminder, this.reminderAt)
        this.setData({ reminderBusy: false })
      }
    }
  },
}
