import { announcementReminder, createReminderData } from '../../reminder/index'
import {
  formatAnnouncementTime,
  isAnnouncementId,
  listAnnouncements,
  type AnnouncementCursor,
  type AnnouncementSummary,
} from '../../../runtime/game-announcements-service'

type ListItem = AnnouncementSummary & { timeLabel: string }

Page({
  requestVersion: 0,
  ...announcementReminder,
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
    ...createReminderData(),
  },

  onShow() {
    if (!this.data.reminderBusy) void this.loadReminder()
    if (!this.loadedAt || Date.now() - this.loadedAt > 90_000) {
      void this.loadList(this.data.activeKeyword)
    }
  },

  onUnload() {
    this.requestVersion++
    this.disposeReminder()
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
