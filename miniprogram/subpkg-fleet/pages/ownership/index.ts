import { getDictionaries } from '../../../runtime/main-data-store'
import { buildCatalogFilterOptions } from '../../../presenters/catalog-presenter'
import {
  createEmptyFilterState,
  hasActiveFilters,
  toggleArrayFilter,
} from '../../../domain/filter-state'
import type { CatalogFilterState } from '../../../contracts/filter-state'
import { isCatalogFilterField } from '../../../contracts/page-events'
import { reverseChange } from '../../../domain/ownership'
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
      filtered: !!this.data.filter || hasActiveFilters(this.data.catalogFilters),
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
