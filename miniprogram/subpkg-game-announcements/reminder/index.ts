import { retryCloudInitialization } from '../../runtime/shared-cloud-client'
import { subscriptionAdUnits } from '../../runtime/subscription-ad-units'
import {
  watchSubscriptionAd,
  createMajorEventReminderPlatform,
  type MajorEventReminderPlatform,
} from '../../runtime/major-event-reminder-platform'
import {
  cancelAnnouncementReminder,
  AnnouncementAuthorizationError,
  awaitingConfirmation,
  requestAnnouncementReminder,
  type AnnouncementReminderStatus,
} from '../../runtime/game-announcement-subscription-service'

import { readStatus, beginChange, needsConfirmation } from '../status'
import { markLocalOperation, foreground, inVisit, type Visit } from '../../runtime/foreground'

export const createReminderData = () => ({
  reminder: { templateId: '', state: 'idle', revision: 0 } as AnnouncementReminderStatus,
  reminderOpen: false,
  reminderRewarded: false,
  reminderBusy: false,
  reminderFailed: false,
  reminderChecking: false,
  reminderMessage: '',
})

type ReminderData = ReturnType<typeof createReminderData>
interface ReminderPage {
  data: ReminderData & { singlePage?: boolean }
  reminderVersion: number
  visible: boolean
  retryReminderConnection?: boolean
  adPlatform: MajorEventReminderPlatform | null
  setData(patch: Partial<ReminderData>): void
  watchingAd?: boolean
  unverifiedAd?: boolean
  pauseReminder(): void
  reminderAt?: number
  reminderVisit?: Visit
  watched?: {
    marker: NonNullable<ReturnType<typeof markLocalOperation>>
    state: AnnouncementReminderStatus['state']
    templateId: string
    revision: number
  }
  loadReminder(): Promise<void>
}

function reminderHint(reminder: AnnouncementReminderStatus) {
  if (reminder.state === 'sending') return '提醒正在發送，無法撤回。可稍後重新查詢。'
  if (reminder.state === 'pending') {
    const message = reminder.includeUpdates
      ? '下一則新公告或實質更新，只提醒一次。'
      : '只提醒下一則新公告，不含更新。'
    return (reminder.templateId ? '已訂閱。' : '舊模板仍有待發提醒。') + message
  }
  if (!reminder.templateId) return '暫停訂閱，目前無法開啟新的公告提醒。'
  if (reminder.state === 'failed') return '上次提醒未能送出。'
  if (reminder.state === 'unknown') return '無法確認上次提醒結果。'
  if (reminder.state === 'sent') return '上次提醒已送出。'
  return ''
}
// 兩頁共用訂閱流程，廣告實例和未完成的請求各自隨頁面釋放。
export const announcementReminder = {
  reminderVersion: 0,
  adPlatform: null as MajorEventReminderPlatform | null,

  stopReminderScroll() {
    /* 遮罩攔截背景捲動。 */
  },
  closeReminder(this: ReminderPage) {
    if (!this.data.reminderBusy) this.pauseReminder()
  },
  pauseReminder(this: ReminderPage) {
    // 廣告跨前台只接收完成回調，待使用者再打開面板核實資格。
    if (!this.data.reminderOpen && !this.data.reminderBusy) return
    if (!this.watchingAd) this.reminderVersion++
    this.reminderAt = undefined
    this.setData({ ...createReminderData(), reminderBusy: !!this.watchingAd })
  },
  checkReminderVisit(this: ReminderPage) {
    if (this.reminderVisit && !inVisit(this.reminderVisit)) this.pauseReminder()
  },
  disposeReminder(this: ReminderPage) {
    this.reminderVersion++
    this.watched?.marker.release()
    this.watched = undefined
    this.adPlatform?.destroy()
    this.adPlatform = null
  },

  async loadReminder(this: ReminderPage) {
    if (this.data.singlePage || this.watchingAd) return
    const visit = foreground()
    if (!visit.visible) return
    if (this.reminderVisit && !inVisit(this.reminderVisit)) this.pauseReminder()
    if (this.data.reminderBusy || this.data.reminderChecking) return
    this.reminderVisit = visit
    this.reminderAt = undefined
    this.setData({
      reminderOpen: true,
      reminderChecking: true,
      reminderFailed: false,
      reminderMessage: '正在確認訂閱狀態…',
    })
    const version = ++this.reminderVersion
    try {
      // 僅查詢失敗後，由面板的重試或重開觸發。共用連線會區分暫時與永久錯誤。
      if (this.retryReminderConnection) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            retryCloudInitialization(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(Error('訂閱連線逾時')), 12000)
            }),
          ])
        } finally {
          clearTimeout(timer)
        }
        if (
          version !== this.reminderVersion ||
          !this.data.reminderOpen ||
          !this.visible ||
          !inVisit(visit)
        )
          return
        this.retryReminderConnection = false
      }
      const { value: reminder, at } = await readStatus()
      if (version !== this.reminderVersion || !inVisit(visit)) return
      this.reminderAt = at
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
        reminderMessage: reminderHint(reminder),
        ...(reset ? { reminderRewarded: false } : {}),
      })
      if (this.watched?.marker.matches()) {
        if (
          this.watched.templateId === reminder.templateId &&
          this.watched.revision === reminder.revision &&
          this.watched.state === reminder.state &&
          !['pending', 'sending'].includes(reminder.state)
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
      if (awaitingConfirmation()) {
        this.setData({
          reminderFailed: true,
          reminderMessage: '上次操作結果待確認，請點按重新查詢。',
        })
        return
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
        this.retryReminderConnection = true
        this.setData({
          reminderChecking: false,
          reminderFailed: true,
          reminderMessage: '暫時無法確認訂閱，點按重試',
        })
      }
    }
  },

  async onReminderTap(this: ReminderPage) {
    if (
      !this.data.reminderOpen ||
      this.data.singlePage ||
      this.data.reminderChecking ||
      this.data.reminderBusy
    )
      return
    if (
      this.data.reminderFailed ||
      awaitingConfirmation() ||
      this.data.reminder.state === 'sending'
    ) {
      await this.loadReminder()
      return
    }
    const { reminder } = this.data
    if (!reminder.templateId && reminder.state !== 'pending') return
    if (
      this.reminderVisit &&
      (!inVisit(this.reminderVisit) ||
        this.reminderAt === undefined ||
        needsConfirmation(this.reminderAt))
    ) {
      await this.loadReminder()
      if (this.reminderAt !== undefined && !this.data.reminderFailed)
        this.setData({
          reminderMessage: '狀態已更新，請再次點按確認。' + this.data.reminderMessage,
        })
      return
    }
    if (reminder.state !== 'pending' && this.unverifiedAd) {
      this.unverifiedAd = false
      this.setData({
        reminderMessage: '上次影片已完成，但暫時無法核對。若要重新觀看，請再點一次。',
      })
      return
    }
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
        : requestAnnouncementReminder(
            reminder,
            async () => {
              if (version !== this.reminderVersion || !inVisit(visit)) return false
              if (this.data.reminderRewarded) return true
              this.adPlatform ??= createMajorEventReminderPlatform()
              const marker = markLocalOperation('news-ad')
              this.watchingAd = true
              const canShow = () =>
                version === this.reminderVersion &&
                this.visible &&
                this.data.reminderOpen &&
                inVisit(visit)
              const result = await watchSubscriptionAd(
                this.adPlatform,
                'announcement',
                canShow,
              ).catch((error) => {
                this.watchingAd = false
                marker?.release()
                throw error
              })
              this.watchingAd = false
              if (version === this.reminderVersion && result.completed && marker) {
                this.watched = {
                  marker,
                  state: reminder.state,
                  templateId: reminder.templateId,
                  revision: reminder.revision,
                }
              } else marker?.release()
              if (version !== this.reminderVersion || !inVisit(visit) || !this.data.reminderOpen) {
                if (version === this.reminderVersion && result.completed && !marker)
                  this.unverifiedAd = true
                return false
              }
              message = result.message
              if (result.completed) this.setData({ reminderRewarded: true })
              return result.completed
            },
            (this.adPlatform ??= createMajorEventReminderPlatform()),
          ))
      if (version !== this.reminderVersion || !inVisit(visit)) return
      if (next) {
        this.watched?.marker.release()
        this.watched = undefined
        this.reminderAt = Date.now()
        this.reminderVisit = visit
        this.setData({
          reminder: next,
          reminderRewarded: false,
          reminderMessage:
            reminder.state === 'pending'
              ? '已取消公告提醒。'
              : next.state === 'pending'
                ? reminderHint(next)
                : '訂閱狀態已更新，請重新確認。',
        })
      } else this.setData({ reminderMessage: message })
    } catch (error) {
      if (version === this.reminderVersion && inVisit(visit)) {
        const message =
          error instanceof AnnouncementAuthorizationError
            ? error.message
            : '暫時無法確認訂閱，請再試一次'
        this.setData({ reminderBusy: false, reminderMessage: message })
        end()
        await this.loadReminder()
        // 查詢成功僅更新開關，不能抹掉剛才未啟動的微信授權。新修訂及新請求優先。
        if (version + 1 === this.reminderVersion && inVisit(visit) && !this.data.reminderFailed) {
          const latest = this.data.reminder
          if (reminder.state === 'pending') {
            this.setData({
              reminderMessage:
                latest.state === 'sending'
                  ? '提醒已開始發送，無法撤回。'
                  : latest.revision !== reminder.revision
                    ? '訂閱狀態已更新，請重新確認。'
                    : '尚未確認取消結果，請重新查詢。',
            })
          } else if (
            error instanceof AnnouncementAuthorizationError &&
            latest.revision === reminder.revision &&
            latest.templateId === reminder.templateId &&
            !['sending', 'pending'].includes(latest.state)
          )
            this.setData({ reminderMessage: message })
        }
      }
    } finally {
      end()
      if (version === this.reminderVersion && !inVisit(visit)) {
        this.setData(createReminderData())
      } else if (version === this.reminderVersion) {
        this.setData({ reminderBusy: false })
      }
    }
  },
}
