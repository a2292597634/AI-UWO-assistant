import { createAnnouncementPoster } from './poster'
import { shareImage, saveImage } from '../../../runtime/share-image'
import { announcementReminder, createReminderData } from '../../reminder/index'
import {
  announcementRevision,
  announcementWithdrawn,
  formatAnnouncementTime,
  isAnnouncementId,
  type AnnouncementDetail,
} from '../../../runtime/game-announcements-service'
import { buildAnnouncementBlocks } from './article-blocks'
import {
  clearScrollHints,
  measureScrollHints,
  updateScrollHint,
} from '../../../controllers/horizontal-scroll-hints'

import { freshAt, validUntil } from '../../time'
import { announcements, hint, unavailable, isOffline, type Display } from '../../reading'
import { fromList } from '../../navigation'
Page({
  ...announcementReminder,
  id: '',
  requestVersion: 0,
  posterVersion: 0,
  replacedPoster: 0,
  previewTitle: '',
  visible: false,
  stopWatching: undefined as (() => void) | undefined,
  offline: false,
  networkCheck: 0,
  suspended: false,
  networkListener: undefined as ((state: { isConnected: boolean }) => void) | undefined,
  contentRevision: '',
  checkedAt: 0,
  articleEpoch: 0,
  articleReader: undefined as ReturnType<typeof announcements> | undefined,
  checkTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  data: {
    ...createReminderData(),
    moreOnRight: {} as Record<string, boolean>,
    noticeHint: '',
    title: '',
    shareStatus: 'idle',
    shareImagePath: '',
    shareHasCode: false,
    singlePage: false,
    timeLabel: '',
    updatedLabel: '',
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
    this.stopWatching = announcements().watch((changed) => {
      if (changed && changed !== this.id) return
      // 只標記由本次改版收起的海報。手動關閉、撤回、拒絕和其他請求不沿用。
      const revision = changed && announcementRevision(changed)
      this.replacedPoster =
        this.data.shareStatus === 'generating' && revision && revision !== this.contentRevision
          ? this.posterVersion
          : 0
      this.checkedAt = 0
      this.blockSharing()
      this.setData({
        title: '',
        blocks: [],
        timeLabel: '',
        updatedLabel: '',
        noticeHint: '',
        error: '公告已變更，請重新確認',
      })
    })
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
    void this.loadArticle(!fromList(id) || singlePage)
  },

  onShow() {
    this.visible = true
    this.suspended = false
    if (
      !this.networkListener &&
      typeof wx.onNetworkStatusChange === 'function' &&
      typeof wx.offNetworkStatusChange === 'function'
    ) {
      this.networkListener = ({ isConnected }: { isConnected: boolean }) => {
        this.networkCheck++
        this.offline = !isConnected
        if (!this.visible || !this.checkedAt) return
        if (!isConnected) {
          this.blockSharing()
          this.setData({ noticeHint: hint(this.checkedAt) + ' · 離線閱讀' })
        } else if (this.data.noticeHint && !this.data.loading) void this.loadArticle(true)
      }
      wx.onNetworkStatusChange(this.networkListener)
    }
    this.checkReminderVisit()
    const switched = this.articleReader && !this.articleReader.isCurrent()
    if (switched) {
      this.checkedAt = 0
      this.setData({ title: '', timeLabel: '', updatedLabel: '', blocks: [] })
    }
    if (switched || (this.checkedAt && (!this.canReadCurrent() || this.data.noticeHint)))
      void this.loadArticle(false)
    else {
      this.scheduleCheck()
      if (this.checkedAt && !this.data.singlePage) {
        // 頁面隱藏時不監聽網路。回來先核對本機網路狀態，再恢復原生分享入口。
        this.offline = true
        const serial = ++this.networkCheck
        void isOffline().then((offline) => {
          if (!this.visible || serial !== this.networkCheck || !this.checkedAt) return
          this.offline = offline
          if (offline) {
            this.blockSharing()
            this.setData({ noticeHint: hint(this.checkedAt) + ' · 離線閱讀' })
          } else if (this.canShare())
            wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
        })
      }
    }
  },

  scheduleCheck() {
    clearTimeout(this.checkTimer)
    if (this.visible && this.checkedAt && !this.data.noticeHint) {
      this.checkTimer = setTimeout(
        () => {
          // 到期只收起過期的分享圖，沒有額外的輪詢或預取。
          if (this.visible && !this.canReadCurrent()) this.blockSharing()
        },
        Math.max(1, validUntil(this.checkedAt) - Date.now()),
      )
    }
  },

  blockSharing() {
    if (this.data.shareStatus !== 'idle') this.closeShare()
    wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
  },

  onHide() {
    this.pauseReminder()
    if (this.networkListener) wx.offNetworkStatusChange?.(this.networkListener)
    this.networkListener = undefined
    this.networkCheck++
    this.suspended = true
    this.offline = false
    this.visible = false
    clearTimeout(this.checkTimer)
  },

  async onPullDownRefresh() {
    try {
      if (this.id) await this.loadArticle(true)
    } finally {
      wx.stopPullDownRefresh()
    }
  },

  canReadCurrent() {
    const revision = announcementRevision(this.id)
    return (
      !announcementWithdrawn(this.id) &&
      (!revision || revision === this.contentRevision) &&
      freshAt(this.checkedAt) &&
      this.articleEpoch === announcements().articleEpoch
    )
  },
  canShare() {
    return (
      !this.suspended &&
      !this.offline &&
      !this.data.singlePage &&
      !this.data.noticeHint &&
      !this.data.loading &&
      !this.data.error &&
      !!this.data.title &&
      this.canReadCurrent()
    )
  },

  onShareAppMessage() {
    const { title } = this.data
    if (!this.canShare()) return
    return {
      title,
      path: '/subpkg-game-announcements/pages/detail/index?id=' + this.id,
    }
  },

  onShareTimeline() {
    const { title } = this.data
    if (!this.canShare()) return
    const preview = Array.from(title).slice(0, 64).join('')
    return { title, query: 'id=' + this.id + '&preview=' + encodeURIComponent(preview) }
  },

  openShare() {
    if (!this.canShare()) {
      if (this.id && !this.data.loading && !this.data.singlePage) void this.loadArticle(true)
      return
    }
    this.setData({ shareStatus: 'options' })
  },

  closeShare() {
    this.posterVersion++
    this.setData({ shareStatus: 'idle', shareImagePath: '', shareHasCode: false })
  },

  async createPoster() {
    if (!this.canShare() || !['options', 'error'].includes(this.data.shareStatus)) return
    const request = this.requestVersion
    const version = ++this.posterVersion
    const reader = announcements()
    const currentPoster = () => version === this.posterVersion && reader.isCurrent()
    this.setData({ shareStatus: 'generating' })
    try {
      // 舊雲可能仍無制碼能力。匯出獨立圖片前必須先確認文章仍公開。
      const current = await reader.detail(this.id, true, undefined, true)
      if (!currentPoster()) {
        // 原海報保持關閉，僅在仍屬原頁且目錄確認同版時，直接顯示強驗已取得的正文。
        if (
          this.replacedPoster === version &&
          this.posterVersion === version + 1 &&
          request === this.requestVersion &&
          this.visible &&
          !this.offline &&
          reader.isCurrent() &&
          !current.hint &&
          freshAt(current.at) &&
          !announcementWithdrawn(this.id) &&
          current.value.contentRevision &&
          current.value.contentRevision === announcementRevision(this.id)
        ) {
          await this.loadArticle(false, current)
        }
        return
      }
      if (
        !this.canShare() ||
        current.hint ||
        (current.value.contentRevision ?? '') !== this.contentRevision ||
        current.value.title !== this.data.title ||
        formatAnnouncementTime(current.value.publishedAt) !== this.data.timeLabel
      ) {
        this.closeShare()
        await this.loadArticle(false)
        return
      }
      const result = await createAnnouncementPoster(
        this.createSelectorQuery(),
        this.id,
        this.data.title,
        reader,
      )
      if (!currentPoster()) return
      if (this.canShare())
        this.setData({
          shareStatus: 'ready',
          shareImagePath: result.file,
          shareHasCode: result.hasCode,
        })
      else this.blockSharing()
    } catch (error) {
      if (!currentPoster()) return
      if (unavailable(error)) reader.invalidate(this.id, error)
      else this.setData({ shareStatus: 'error' })
    }
  },

  onShareImage() {
    if (!this.canShare()) return
    return shareImage(
      this.data.shareImagePath,
      'subpkg-game-announcements/pages/detail/index?id=' + this.id,
    )
  },

  onSaveImage() {
    if (!this.canShare()) return
    return saveImage(this.data.shareImagePath)
  },

  onUnload() {
    this.onHide()
    this.stopWatching?.()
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

  async loadArticle(force = true, verified?: Display<AnnouncementDetail>) {
    if (!this.id) return
    clearTimeout(this.checkTimer)
    const version = ++this.requestVersion
    const reader = announcements()
    this.articleReader = reader
    const current = () => version === this.requestVersion && reader.isCurrent()
    this.blockSharing()
    this.setData({ loading: true, error: '', noticeHint: '' })
    const present = ({ value: article, at, hint }: Display<AnnouncementDetail>) => {
      if (!current()) return
      this.contentRevision = article.contentRevision ?? ''
      this.checkedAt = at
      this.articleEpoch = reader.articleEpoch
      clearScrollHints(this)
      this.setData(
        {
          title: article.title,
          error: '',
          noticeHint: hint,
          loading: false,
          timeLabel: formatAnnouncementTime(article.publishedAt),
          updatedLabel: article.updatedAt ? formatAnnouncementTime(article.updatedAt) : '',
          blocks: buildAnnouncementBlocks(article.body),
          failedImageIndexes: {},
          loadedImageIndexes: {},
          moreOnRight: {},
        },
        () => {
          if (current()) this.measureTables()
        },
      )
    }
    try {
      const entry =
        verified ??
        (await reader.detail(this.id, !!force, force && !this.checkedAt ? undefined : present))
      if (!current()) return
      present(entry)
      if (this.canShare()) wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
      this.scheduleCheck()
    } catch (error) {
      if (!current()) return
      this.checkedAt = 0
      this.setData({ title: '', timeLabel: '', updatedLabel: '', blocks: [], noticeHint: '' })
      if (
        this.data.singlePage &&
        this.previewTitle &&
        !unavailable(error) &&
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
      if (current()) this.setData({ loading: false })
    }
  },
})
