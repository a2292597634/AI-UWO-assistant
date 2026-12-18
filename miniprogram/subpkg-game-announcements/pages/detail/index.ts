import { createAnnouncementPoster } from './poster'
import { shareImage, saveImage } from '../../../runtime/share-image'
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
  posterVersion: 0,
  previewTitle: '',
  data: {
    ...createReminderData(),
    moreOnRight: {} as Record<string, boolean>,
    title: '',
    shareStatus: 'idle',
    shareImagePath: '',
    shareHasCode: false,
    singlePage: false,
    timeLabel: '',
    loading: true,
    error: '',
    blocks: [] as ReturnType<typeof buildAnnouncementBlocks>,
    failedImageIndexes: {} as Record<string, boolean>,
    loadedImageIndexes: {} as Record<string, boolean>,
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = query.id ?? query.scene
    wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    if (!isAnnouncementId(id)) {
      this.setData({ error: '公告連結無效', loading: false })
      return
    }
    this.id = id
    const singlePage = (wx.getEnterOptionsSync?.() ?? wx.getLaunchOptionsSync?.())?.scene === 1154
    if (singlePage && query.preview) {
      // 只作单页离线预览文字，不当作可信正文，也不再对外转发。
      try {
        this.previewTitle = decodeURIComponent(query.preview)
      } catch {
        this.previewTitle = query.preview
      }
      this.previewTitle = Array.from(this.previewTitle).slice(0, 64).join('').replace(/\s+/g, ' ')
    }
    this.setData({ singlePage })
    void this.loadArticle()
  },

  onShow() {
    if (this.id && !this.data.singlePage && !this.data.reminderBusy) void this.loadReminder()
  },

  onShareAppMessage() {
    const { title, loading, error } = this.data
    if (this.data.singlePage || loading || error || !title) return
    return {
      title,
      path: '/subpkg-game-announcements/pages/detail/index?id=' + this.id,
    }
  },

  onShareTimeline() {
    const { title, loading, error } = this.data
    if (this.data.singlePage || loading || error || !title) return
    const preview = Array.from(title).slice(0, 64).join('')
    return { title, query: 'id=' + this.id + '&preview=' + encodeURIComponent(preview) }
  },

  openShare() {
    if (!this.data.title || this.data.loading || this.data.error || this.data.singlePage) return
    this.setData({ shareStatus: 'options' })
  },

  closeShare() {
    this.posterVersion++
    this.setData({ shareStatus: 'idle', shareImagePath: '', shareHasCode: false })
  },

  async createPoster() {
    if (!['options', 'error'].includes(this.data.shareStatus)) return
    const version = ++this.posterVersion
    this.setData({ shareStatus: 'generating' })
    try {
      const result = await createAnnouncementPoster(
        this.createSelectorQuery(),
        this.id,
        this.data.title,
      )
      if (version === this.posterVersion)
        this.setData({
          shareStatus: 'ready',
          shareImagePath: result.file,
          shareHasCode: result.hasCode,
        })
    } catch {
      if (version === this.posterVersion) this.setData({ shareStatus: 'error' })
    }
  },

  onShareImage() {
    return shareImage(
      this.data.shareImagePath,
      'subpkg-game-announcements/pages/detail/index?id=' + this.id,
    )
  },

  onSaveImage() {
    return saveImage(this.data.shareImagePath)
  },

  onUnload() {
    this.posterVersion++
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
      if (!this.data.singlePage) wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    } catch (error) {
      if (version !== this.requestVersion) return
      if (
        this.data.singlePage &&
        this.previewTitle &&
        !(error instanceof Error && error.message === '找不到這則公告')
      ) {
        this.setData({ title: this.previewTitle, timeLabel: '分享标题预览 · 当前无法加载正文' })
        return
      }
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
