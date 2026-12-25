import { getDictionaries, getCatalog } from '../../../runtime/main-data-store'
import { buildCatalogFilterOptions } from '../../../presenters/catalog-presenter'
import {
  createEmptyFilterState,
  hasActiveFilters,
  toggleArrayFilter,
} from '../../../domain/filter-state'
import type { CatalogFilterState } from '../../../contracts/filter-state'
import { isCatalogFilterField } from '../../../contracts/page-events'
import { reverseChange } from '../../../domain/ownership'
import { foreground, inVisit } from '../../../runtime/foreground'
import { ownership } from '../../../runtime/ownership-service'
import { roster, type RosterRole } from './roster'
const dicts = getDictionaries()
const sections = [
  {
    title: '稀有度',
    field: 'selectedRarities',
    options: buildCatalogFilterOptions(dicts.rarities, 'rarity'),
  },
  {
    title: '類型',
    field: 'selectedTypes',
    options: buildCatalogFilterOptions(dicts.types, 'type'),
  },
  {
    title: '性別',
    field: 'selectedGenders',
    options: buildCatalogFilterOptions(dicts.genders, 'gender'),
  },
  { title: '語言', field: 'selectedLanguages', options: dicts.languages },
  { title: '技能', field: 'selectedSkillCategories', options: dicts.skillCategories },
] as const
const skillKinds = [
  { id: 'all', name: '全部' },
  { id: 'active', name: '主動' },
  { id: 'passive', name: '被動' },
]
function selectedOptions(draft: CatalogFilterState) {
  return Object.fromEntries(
    sections.map(({ field }) => [field, Object.fromEntries(draft[field].map((id) => [id, true]))]),
  )
}
const defaults = {
  catalogFilters: createEmptyFilterState(),
  role: 'admiral' as RosterRole,
  filter: 0,
  q: '',
  cat: '',
}
const undo = new WeakMap<object, { ids: string[]; after: string[]; key?: string }>()
Page({
  disposed: false,
  data: {
    ...defaults,
    ...roster(defaults, [], []),
    groups: [] as ReturnType<typeof roster>['groups'],
    limit: 30,
    sections,
    skillKinds,
    filterOpen: false,
    filtered: false,
    draft: createEmptyFilterState(),
    draftOwned: 0,
    draftCount: 0,
    selected: selectedOptions(createEmptyFilterState()),
    filters: ['全部', '已取得', '未取得'],
    ready: false,
    status: '讀取中',
    syncState: 'loading' as ReturnType<typeof ownership.snapshot>['syncState'],
    canUndo: false,
    dirty: false,
    saving: false,
    needsCheck: false,
    localOnly: false,
    localFailure: false,
    cloudNotice: '',
    newCount: 0,
  },
  onLoad() {
    this.disposed = false
  },
  onShow() {
    this.show(ownership.refresh())
  },
  onUnload() {
    this.disposed = true
    undo.delete(this)
  },
  saveToCloud() {
    const { dirty, saving, needsCheck, syncState, key, ready, localFailure } = ownership.snapshot()
    if (saving || !ready || localFailure) return
    if (syncState === 'conflict' || needsCheck) return this.onStatusTap()
    if (!dirty) {
      wx.showToast({ title: '沒有待儲存的變更', icon: 'none' })
      return
    }
    const visit = foreground()
    const done = ownership.save()
    this.show(done)
    void done.then(() => {
      const next = ownership.snapshot()
      if (
        !this.disposed &&
        inVisit(visit) &&
        next.key === key &&
        next.ready &&
        !next.dirty &&
        !next.localFailure &&
        next.syncState !== 'retry'
      )
        wx.showToast({ title: '已儲存至雲端', icon: 'success' })
    })
  },
  readCloud() {
    const before = ownership.snapshot()
    if (before.saving || !before.ready) return
    if (before.needsCheck || before.localFailure || before.syncState === 'conflict')
      return this.onStatusTap()
    const visit = foreground()
    const load = async () => {
      const current = ownership.snapshot()
      if (
        this.disposed ||
        !inVisit(visit) ||
        current.key !== before.key ||
        current.editSerial !== before.editSerial ||
        current.saving
      )
        return
      const done = ownership.loadCloud()
      this.draw()
      await done
      if (this.disposed || !inVisit(visit)) return
      const after = ownership.snapshot()
      const loaded =
        after.ready &&
        !after.localFailure &&
        after.syncState === 'synced' &&
        !after.dirty &&
        !after.localOnly &&
        after.editSerial === before.editSerial
      if (loaded) undo.delete(this)
      this.draw()
      wx.showToast({
        title: loaded
          ? '已載入雲端名單'
          : after.localOnly && after.syncState === 'synced'
            ? '雲端尚無名單'
            : '未載入，請重新核對',
        icon: 'none',
      })
    }
    if (!before.dirty) return void load()
    wx.showModal({
      title: '讀取雲端名單？',
      content: '使用雲端名單會取代尚未上傳的本機變更。',
      cancelText: '保留本機',
      confirmText: '使用雲端',
      success: ({ confirm }) => {
        if (confirm) void load()
      },
    })
  },
  onStatusTap() {
    const review = ownership.conflict()
    if (!review && ownership.snapshot().localFailure) {
      ownership.retryLocal()
      this.draw()
      return
    }
    if (!review) {
      if (!['loading', 'saving'].includes(this.data.syncState)) this.retry()
      return
    }
    const names = review.ids
      .slice(0, 3)
      .map((id) => getCatalog().find((r) => r.id === id)?.name ?? id)
      .join('、')
    const count = review.ids.length > 3 ? '等 ' + review.ids.length + ' 位' : ''
    const items = review.canApply ? ['套用本機差異並儲存', '使用雲端名單'] : ['使用雲端名單']
    wx.showActionSheet({
      itemList: items,
      success: ({ tapIndex }) => {
        if (this.disposed || ownership.conflict() !== review) return
        const local = items[tapIndex] === '套用本機差異並儲存'
        wx.showModal({
          title: items[tapIndex],
          content:
            names +
            count +
            '。' +
            (local ? '本機的勾選差異將套用到最新名單。' : '將放棄尚未同步的本機差異。') +
            '取消可保留待核對狀態。',
          confirmText: '確認',
          cancelText: '取消',
          success: ({ confirm }) => {
            if (!confirm || this.disposed || ownership.conflict() !== review) return
            undo.delete(this)
            this.show(ownership.resolve(local ? 'local' : 'cloud'))
          },
        })
      },
    })
  },
  retry() {
    this.show(ownership.refresh(true))
  },
  more() {
    if (this.data.role === 'admiral' || this.data.limit >= this.data.ids.length) return
    this.setData({ limit: this.data.limit + 30 })
    this.draw()
  },
  draw() {
    if (this.disposed) return
    const {
      owned,
      fresh,
      ready,
      status,
      syncState,
      key,
      dirty,
      saving,
      needsCheck,
      localOnly,
      localFailure,
    } = ownership.snapshot()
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
      filtered: !!this.data.filter || hasActiveFilters(this.data.catalogFilters),
      groups,
      ready,
      status,
      syncState,
      dirty,
      saving,
      needsCheck,
      localOnly,
      localFailure,
      cloudNotice:
        localFailure || syncState === 'conflict' || syncState === 'retry' || needsCheck || saving
          ? status
          : '',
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
  openFilters() {
    this.preview(this.data.catalogFilters, this.data.filter)
  },
  preview(draft: CatalogFilterState, draftOwned: number) {
    const { owned, fresh } = ownership.snapshot()
    const draftCount = roster(
      { ...this.data, filter: draftOwned, catalogFilters: draft },
      owned,
      fresh,
    ).ids.length
    this.setData({
      filterOpen: true,
      draft,
      draftOwned,
      draftCount,
      selected: selectedOptions(draft),
    })
  },
  chooseFilter(e: WechatMiniprogram.BaseEvent) {
    const { field, id } = e.currentTarget.dataset
    const { draft, draftOwned } = this.data
    if (field === 'owned') this.preview(draft, Number(id))
    else if (field === 'kind') this.preview({ ...draft, activeFilter: id }, draftOwned)
    else if (isCatalogFilterField(field))
      this.preview({ ...draft, [field]: toggleArrayFilter(draft[field], id) }, draftOwned)
  },
  resetFilters() {
    this.preview(createEmptyFilterState(), 0)
  },
  cancelFilters() {
    this.setData({ filterOpen: false })
  },
  applyFilters() {
    this.setData({
      limit: 30,
      filterOpen: false,
      filter: this.data.draftOwned,
      catalogFilters: this.data.draft,
    })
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
    if (this.data.syncState === 'conflict') {
      this.onStatusTap()
      return
    }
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
    if (this.data.syncState === 'conflict') {
      this.onStatusTap()
      return
    }
    const previous = undo.get(this)
    if (!previous || previous.key !== ownership.snapshot().key) return
    undo.delete(this)
    this.show(
      ownership.replace(reverseChange(ownership.snapshot().owned, previous.ids, previous.after)),
    )
  },
  seen() {
    if (this.data.syncState === 'conflict') {
      this.onStatusTap()
      return
    }
    const { owned, fresh } = ownership.snapshot()
    this.show(ownership.replace(owned, fresh))
  },
  openFleet(event: WechatMiniprogram.BaseEvent) {
    const to = event.currentTarget.dataset.to
    if (to !== 'battle' && to !== 'adventure') return
    const route = to === 'battle' ? 'subpkg-fleet/pages/index/index' : 'pages/adventure-fleet/index'
    const pages = getCurrentPages()
    if (pages[pages.length - 2]?.route === route) wx.navigateBack()
    else wx.redirectTo({ url: '/' + route })
  },
})
