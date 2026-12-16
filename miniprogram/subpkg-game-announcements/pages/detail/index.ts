import { announcementReminder, createReminderData } from '../../reminder/index'
import {
  formatAnnouncementTime,
  getAnnouncement,
  isAnnouncementId,
} from '../../../runtime/game-announcements-service'
import { buildAnnouncementBlocks } from './article-blocks'
import {
  clearScrollHints,
  measureScrollHints,
  updateScrollHint,
} from '../../../controllers/horizontal-scroll-hints'

Page({
  ...announcementReminder,
  id: '',
  requestVersion: 0,
  data: {
    ...createReminderData(),
    moreOnRight: {} as Record<string, boolean>,
    title: '',
    timeLabel: '',
    loading: true,
    error: '',
    blocks: [] as ReturnType<typeof buildAnnouncementBlocks>,
    failedImageIndexes: {} as Record<string, boolean>,
    loadedImageIndexes: {} as Record<string, boolean>,
  },

  onLoad(query: Record<string, string | undefined>) {
    wx.hideShareMenu({ menus: ['shareAppMessage'] })
    if (!isAnnouncementId(query.id)) {
      this.setData({ error: '公告連結無效', loading: false })
      return
    }
    this.id = query.id
    void this.loadArticle()
  },

  onShow() {
    if (this.id && !this.data.reminderBusy) void this.loadReminder()
  },

  onShareAppMessage() {
    const { title, loading, error } = this.data
    if (loading || error || !title) return
    return {
      title,
      path: '/subpkg-game-announcements/pages/detail/index?id=' + this.id,
    }
  },

  onUnload() {
    this.requestVersion++
    this.disposeReminder()
    clearScrollHints(this)
  },

  measureTables() {
    if (this.data.blocks.some((block) => block.kind === 'table')) {
      measureScrollHints(
        this,
        '.announcement-article__table',
        '.announcement-article__table-content',
      )
    }
  },

  onResize() {
    this.measureTables()
  },

  onTableScroll(event: WechatMiniprogram.ScrollViewScroll) {
    updateScrollHint(
      this,
      event.currentTarget.id,
      event.detail.scrollWidth,
      event.detail.scrollLeft,
    )
  },

  onImageLoad(event: WechatMiniprogram.BaseEvent) {
    const index: unknown = event.currentTarget.dataset.index
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      this.setData({ ['loadedImageIndexes[' + index + ']']: true })
    }
  },

  onImageError(event: WechatMiniprogram.BaseEvent) {
    const index: unknown = event.currentTarget.dataset.index
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      this.setData({ [`failedImageIndexes[${index}]`]: true })
    }
  },

  async loadArticle() {
    if (!this.id || this.data.title) return
    const version = ++this.requestVersion
    this.setData({ loading: true, error: '' })
    try {
      const article = await getAnnouncement(this.id)
      if (version !== this.requestVersion) return
      this.setData({
        title: article.title,
        timeLabel: formatAnnouncementTime(article.publishedAt),
        blocks: buildAnnouncementBlocks(article.body),
      })
      wx.showShareMenu({ menus: ['shareAppMessage'] })
    } catch (error) {
      if (version !== this.requestVersion) return
      this.setData({
        error:
          error instanceof Error && error.message === '找不到這則公告'
            ? error.message
            : '暫時無法載入公告，請再試一次',
      })
    } finally {
      if (version === this.requestVersion)
        this.setData({ loading: false }, () => {
          if (version === this.requestVersion) this.measureTables()
        })
    }
  },
})
