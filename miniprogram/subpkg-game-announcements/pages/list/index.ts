import { retryCloudInitialization } from '../../../runtime/shared-cloud-client'
import { foreground, inVisit } from '../../../runtime/foreground'
import { announcementReminder, createReminderData } from '../../reminder/index'
import {
  formatAnnouncementTime,
  isAnnouncementId,
  type AnnouncementCursor,
  type AnnouncementSummary,
} from '../../../runtime/game-announcements-service'
import { announcements, nextCheck, unavailable, type NewsList, type Display } from '../../reading'
import { openArticle } from '../../navigation'
import { retained } from '../../shelf'
import { freshAt } from '../../time'
type ListItem = AnnouncementSummary & { timeLabel: string }
const display = (page: NewsList) =>
  page.items.map((item) => ({ ...item, timeLabel: formatAnnouncementTime(item.publishedAt) }))
Page({
  requestVersion: 0,
  ...announcementReminder,
  loadedAt: 0,
  listEpoch: 0,
  visible: false,
  checkTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  data: {
    keyword: '',
    activeKeyword: '',
    items: [] as ListItem[],
    cursor: null as AnnouncementCursor | null,
    loading: true,
    loadingMore: false,
    error: '',
    retryAppend: false,
    noticeHint: '',
    ...createReminderData(),
  },
  onShow() {
    this.visible = true
    void this.loadReminder(false)
    if (
      !this.loadedAt ||
      !freshAt(this.loadedAt) ||
      this.listEpoch !== announcements().listEpoch ||
      this.data.noticeHint
    ) {
      void this.loadList(this.data.activeKeyword)
    } else this.scheduleCheck()
  },
  scheduleCheck() {
    clearTimeout(this.checkTimer)
    if (this.visible && !this.data.noticeHint)
      this.checkTimer = nextCheck(this.loadedAt, () => {
        if (this.visible) void this.loadList(this.data.activeKeyword)
      })
  },
  onHide() {
    this.pauseReminder()
    this.visible = false
    this.reconnectEpoch++
    this.reconnecting = false
    clearTimeout(this.checkTimer)
  },
  onUnload() {
    this.onHide()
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
  reconnectEpoch: 0,
  reconnecting: false,
  async onRetry() {
    if (this.reconnecting || !this.visible || this.data.loading || this.data.loadingMore) return
    const visit = foreground(),
      request = this.requestVersion
    const epoch = this.reconnectEpoch
    const current = () =>
      this.visible &&
      this.reconnectEpoch === epoch &&
      inVisit(visit) &&
      this.requestVersion === request
    this.reconnecting = true
    try {
      await retryCloudInitialization()
    } catch {
      if (current()) this.setData({ error: '雲端連線尚未恢復，請核對網路後再試。' })
      return
    } finally {
      if (epoch === this.reconnectEpoch) this.reconnecting = false
    }
    if (current()) await this.loadList(this.data.activeKeyword, this.data.retryAppend, true)
  },
  async onPullDownRefresh() {
    try {
      await Promise.all([this.loadList(this.data.activeKeyword, false, true), this.loadReminder()])
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  onReachBottom() {
    if (!this.data.error) this.onLoadMore()
  },
  onLoadMore() {
    if (this.data.cursor && !this.data.loading && !this.data.loadingMore)
      void this.loadList(this.data.activeKeyword, true)
  },
  onOpen(event: WechatMiniprogram.BaseEvent) {
    const { id } = event.currentTarget.dataset
    if (isAnnouncementId(id)) openArticle(id)
  },
  async loadList(keyword: string, append = false, force = false) {
    clearTimeout(this.checkTimer)
    const reader = announcements()
    const version = ++this.requestVersion
    const invalid =
      this.listEpoch !== reader.listEpoch || (!!this.loadedAt && !retained(this.loadedAt))
    const same = keyword === this.data.activeKeyword && !invalid
    const more = append && same && freshAt(this.loadedAt) && !!this.data.cursor
    const cursor = more ? this.data.cursor : null
    if (!same) this.loadedAt = 0
    this.setData({
      activeKeyword: keyword,
      loading: !more,
      loadingMore: more,
      error: '',
      noticeHint: '',
      ...(!same ? { items: [], cursor: null } : {}),
    })
    const preview = (old: Display<NewsList>) => {
      if (version === this.requestVersion && !more && !this.data.items.length) {
        this.setData({
          items: display(old.value),
          cursor: old.value.nextCursor,
          noticeHint: old.hint,
        })
      }
    }
    try {
      const { value: page, at, hint } = await reader.list(keyword, cursor, force, preview)
      if (version !== this.requestVersion) return
      const previous = more ? this.data.items : []
      const ids = new Set(previous.map((item) => item.id))
      const incoming = display(page).filter((item) => {
        if (ids.has(item.id)) return false
        ids.add(item.id)
        return true
      })
      this.setData({
        items: [...previous, ...incoming],
        cursor: page.nextCursor,
        loading: false,
        loadingMore: false,
        noticeHint: hint,
        error:
          hint && keyword && !incoming.length && !more
            ? '離線時無法核對完整搜尋結果，請連線後重試'
            : '',
      })
      if (!more) {
        this.loadedAt = at
        this.listEpoch = reader.listEpoch
      }
    } catch (error) {
      if (version !== this.requestVersion) return
      const forget =
        unavailable(error) ||
        invalid ||
        (this.loadedAt && !retained(this.loadedAt)) ||
        this.listEpoch !== reader.listEpoch
      if (forget) this.loadedAt = 0
      this.setData({
        ...(forget ? { items: [], cursor: null } : {}),
        noticeHint: '',
        error: keyword ? '暫時無法完成搜尋，請連線後重試' : '暫時無法載入公告，請再試一次',
        retryAppend: more && !forget,
        loading: false,
        loadingMore: false,
      })
    } finally {
      if (version === this.requestVersion) this.scheduleCheck()
    }
  },
})
