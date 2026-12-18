import { reverseChange } from '../../../domain/ownership'
import { ownership } from '../../../runtime/ownership-service'
import { roster, type RosterRole } from './roster'
const defaults = { role: 'admiral' as RosterRole, filter: 0, q: '', cat: '' }
const undo = new WeakMap<object, { ids: string[]; after: string[]; key?: string }>()
Page({
  data: {
    ...defaults,
    ...roster(defaults, [], []),
    groups: [] as ReturnType<typeof roster>['groups'],
    limit: 30,
    filters: ['全部', '已取得', '未取得'],
    ready: false,
    status: '讀取中',
    syncState: 'loading' as ReturnType<typeof ownership.snapshot>['syncState'],
    canUndo: false,
    fromFleet: false,
    newCount: 0,
  },
  onLoad(options) {
    this.setData({ fromFleet: options.from === 'fleet' })
  },
  onShow() {
    this.retry()
  },
  onStatusTap() {
    if (this.data.syncState === 'retry') this.retry()
  },
  retry() {
    this.show(ownership.refresh())
  },
  more() {
    if (this.data.role === 'admiral' || this.data.limit >= this.data.ids.length) return
    this.setData({ limit: this.data.limit + 30 })
    this.draw()
  },
  draw() {
    const { owned, fresh, ready, status, syncState, key } = ownership.snapshot()
    if (undo.get(this)?.key !== key) undo.delete(this)
    const model = roster(this.data, owned, fresh)
    // 批量範圍仍取全部搜尋結果；分批掛載頭像，編年史不拆組。
    let count = 0
    const groups = model.groups.filter((g) => {
      const visible = count < this.data.limit
      count += g.items.length
      return visible
    })
    if (this.data.role !== 'admiral' && !model.chapter && groups[0])
      groups[0].items = groups[0].items.slice(0, this.data.limit)
    this.setData({
      ...model,
      groups,
      ready,
      status,
      syncState,
      newCount: fresh.length,
      canUndo: undo.has(this),
    })
  },
  show(done: Promise<void>) {
    this.draw()
    void done.then(() => this.draw())
  },
  search(e: WechatMiniprogram.Input) {
    this.setData({ limit: 30, q: e.detail.value })
    this.draw()
  },
  filterBy(e: WechatMiniprogram.PickerChange) {
    this.setData({ limit: 30, filter: Number(e.detail.value) })
    this.draw()
  },
  tab(e: WechatMiniprogram.BaseEvent) {
    const target = this.data.tabs[Number(e.currentTarget.dataset.index)]
    if (!target || target.role === this.data.role) return
    this.setData({ ...defaults, limit: 30, role: target.role })
    this.draw()
  },
  category(e: WechatMiniprogram.BaseEvent) {
    this.setData({
      limit: 30,
      cat: e.currentTarget.dataset.index ? e.currentTarget.dataset.cat : '',
    })
    this.draw()
  },
  clear() {
    this.setData({ limit: 30, ...defaults, role: this.data.role })
    this.draw()
  },
  change(e: WechatMiniprogram.BaseEvent) {
    const { id, group, action } = e.currentTarget.dataset
    const { owned, key, ready } = ownership.snapshot()
    if (!ready) return
    const family = this.data.groups.find((g) => g.id === group)
    const ids = id ? [String(id)] : family ? family.items.map((i) => i.id) : this.data.ids
    const on = id ? !owned.includes(id) : family ? !family.all : action === 'add'
    const done = ownership.edit(ids, on)
    const delta = ownership.snapshot().owned.length - owned.length
    if (!delta) {
      wx.showToast({ title: on ? '已選完可取得人物，請核對前置' : '沒有變更', icon: 'none' })
      return
    }
    undo.set(this, { ids: owned, after: ownership.snapshot().owned, key })
    if (ids.length > 1 || Math.abs(delta) > 1)
      wx.showToast({ title: (on ? '已選取 ' : '已取消 ') + Math.abs(delta) + ' 位', icon: 'none' })
    this.show(done)
  },
  restore() {
    const previous = undo.get(this)
    if (!previous || previous.key !== ownership.snapshot().key) return
    undo.delete(this)
    this.show(
      ownership.replace(reverseChange(ownership.snapshot().owned, previous.ids, previous.after)),
    )
  },
  seen() {
    const { owned, fresh } = ownership.snapshot()
    this.show(ownership.replace(owned, fresh))
  },
  back() {
    if (this.data.fromFleet) wx.navigateBack()
    else wx.redirectTo({ url: '/subpkg-fleet/pages/index/index' })
  },
})
