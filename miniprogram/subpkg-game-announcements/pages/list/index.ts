import { subscriptionAdUnits } from '../../../runtime/subscription-ad-units'
import {
  watchSubscriptionAd,
  createMajorEventReminderPlatform,
  type MajorEventReminderPlatform,
} from '../../../runtime/major-event-reminder-platform'
import {
  formatAnnouncementTime,
  isAnnouncementId,
  listAnnouncements,
  type AnnouncementCursor,
  type AnnouncementSummary,
} from '../../../runtime/game-announcements-service'

import {
  cancelAnnouncementReminder,
  getAnnouncementReminder,
  requestAnnouncementReminder,
  type AnnouncementReminderStatus,
} from '../../../runtime/game-announcement-subscription-service'

type ListItem = AnnouncementSummary & { timeLabel: string }

Page({
  requestVersion: 0,
  reminderVersion: 0,
  adPlatform: null as MajorEventReminderPlatform | null,
  loadedAt: 0,
  data: {
    keyword: '',
    activeKeyword: '',
    items: [] as ListItem[],
    cursor: null as AnnouncementCursor | null,
    loading: true,
    loadingMore: false,
    error: '',
    retryAppend: false,
    reminder: { templateId: '', state: 'idle', revision: 0 } as AnnouncementReminderStatus,
    reminderRewarded: false,
    reminderBusy: false,
    reminderMessage: '',
  },

  onShow() {
    if (!this.data.reminderBusy) void this.loadReminder()
    if (!this.loadedAt || Date.now() - this.loadedAt > 90_000) {
      void this.loadList(this.data.activeKeyword)
    }
  },

  onUnload() {
    this.requestVersion++
    this.reminderVersion++
    this.adPlatform?.destroy()
    this.adPlatform = null
  },

  async loadReminder() {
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
      // 讀取公告列表時，提醒服務可能還未啟用。
    }
  },

  async onReminderTap() {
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

  onKeywordInput(event: WechatMiniprogram.Input) {
    this.setData({ keyword: event.detail.value })
  },

  onSearch() {
    void this.loadList(this.data.keyword.trim())
  },

  onClear() {
    this.setData({ keyword: '' })
    void this.loadList('')
  },

  onRetry() {
    void this.loadList(this.data.activeKeyword, this.data.retryAppend)
  },

  async onPullDownRefresh() {
    try {
      await this.loadList(this.data.activeKeyword)
    } finally {
      wx.stopPullDownRefresh()
    }
  },

  onReachBottom() {
    if (this.data.cursor && !this.data.loading && !this.data.loadingMore && !this.data.error) {
      void this.loadList(this.data.activeKeyword, true)
    }
  },

  onLoadMore() {
    if (this.data.cursor && !this.data.loading && !this.data.loadingMore) {
      void this.loadList(this.data.activeKeyword, true)
    }
  },

  onOpen(event: WechatMiniprogram.BaseEvent) {
    const { id } = event.currentTarget.dataset
    if (isAnnouncementId(id)) {
      wx.navigateTo({ url: '/subpkg-game-announcements/pages/detail/index?id=' + id })
    }
  },

  async loadList(keyword: string, append = false) {
    const version = ++this.requestVersion
    const cursor = append ? this.data.cursor : null
    const keepItems = append || keyword === this.data.activeKeyword
    this.setData({
      activeKeyword: keyword,
      loading: !append,
      loadingMore: append,
      error: '',
      ...(keepItems ? {} : { items: [], cursor: null }),
    })
    try {
      const page = await listAnnouncements(keyword, cursor)
      if (version !== this.requestVersion) return
      const incoming = page.items.map((item) => ({
        ...item,
        timeLabel: formatAnnouncementTime(item.publishedAt),
      }))
      const previous = append ? this.data.items : []
      const ids = new Set(previous.map((item) => item.id))
      this.setData({
        items: [...previous, ...incoming.filter((item) => !ids.has(item.id))],
        cursor: page.nextCursor,
        loading: false,
        loadingMore: false,
      })
      this.loadedAt = Date.now()
    } catch {
      if (version !== this.requestVersion) return
      this.setData({
        error: '暫時無法載入公告，請再試一次',
        retryAppend: append,
        loading: false,
        loadingMore: false,
      })
    }
  },
})
