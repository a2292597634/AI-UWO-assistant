import { queryTradeGoods } from '../../domain/trade-query'
import { getTradeGoods, getTradeReference } from '../../runtime/trade-data-store'
import { getTradeCategoryIconPath } from '../../trade-category-icons'
import {
  clearScrollHints,
  measureScrollHints,
  updateScrollHint,
} from '../../../controllers/horizontal-scroll-hints'
import type {
  RuntimeTradeGoodIndexEntry,
  RuntimeTradeReference,
} from '../../../contracts/runtime-data'

interface TradeListItem extends RuntimeTradeGoodIndexEntry {
  iconFailed: boolean
  peakLabel: string
  lowLabel: string
  salesLabel: string
  rankLabel: string
}

interface TradePageData {
  moreOnRight: Record<string, boolean>
  searchText: string
  activeCategoryId: string | null
  categories: Array<{ id: string; name: string; iconPath: string | null }>
  visibleGoods: TradeListItem[]
  resultCount: number
  hasMore: boolean
  scrollTarget: string
  pageError: string | null
}

interface TradePageController {
  data: TradePageData
  setData(update: Record<string, unknown>, callback?: () => void): void
  createSelectorQuery?(): WechatMiniprogram.SelectorQuery
}

interface TradeQueryResults {
  goods: RuntimeTradeGoodIndexEntry[]
  reference: RuntimeTradeReference
}

const PAGE_SIZE = 30
const pageResults = new WeakMap<TradePageController, TradeQueryResults>()
const failedIcons = new WeakMap<TradePageController, Set<string>>()

const getEventDataset = (event: WechatMiniprogram.BaseEvent): Record<string, unknown> => {
  const dataset = (event as { currentTarget?: { dataset?: unknown } } | undefined)?.currentTarget
    ?.dataset
  return (dataset as Record<string, unknown>) ?? {}
}

const seasonLabel = (seasonIds: readonly string[], reference: RuntimeTradeReference): string => {
  if (seasonIds.length === 0) return '未設定'
  return seasonIds.map((seasonId) => reference.seasonNames[seasonId] ?? seasonId).join('、')
}

const salesLabel = (entry: RuntimeTradeGoodIndexEntry): string => {
  if (entry.salesMode === 'fixed-port') {
    return `${entry.salesPortCount} 個固定銷售港口`
  }

  if (entry.salesMode === 'barter') {
    return '交換取得 · 無固定銷售港口'
  }

  return '特殊資料 · 無固定銷售港口'
}

const rankLabel = (rank: number | null): string => (rank === null ? '等級待補' : `名產 Lv.${rank}`)

const toListItem = (
  entry: RuntimeTradeGoodIndexEntry,
  reference: RuntimeTradeReference,
  iconFailed: boolean,
): TradeListItem => ({
  ...entry,
  iconFailed,
  peakLabel: entry.seasonDataPending ? '待確認' : seasonLabel(entry.peakSeasonIds, reference),
  lowLabel: entry.seasonDataPending ? '待確認' : seasonLabel(entry.lowSeasonIds, reference),
  salesLabel: salesLabel(entry),
  rankLabel: rankLabel(entry.rank),
})

const refreshResults = (
  page: TradePageController,
  searchText: string,
  categoryId: string | null,
): void => {
  const criteria = { searchText, categoryId }
  try {
    const reference = getTradeReference()
    const goods = queryTradeGoods(getTradeGoods(), criteria)
    const results = { goods, reference }
    const failed = failedIcons.get(page)
    const visibleGoods = goods
      .slice(0, PAGE_SIZE)
      .map((entry) => toListItem(entry, reference, failed?.has(entry.id) ?? false))
    const hasCategories = page.data.categories.length > 0
    const categories = hasCategories
      ? page.data.categories
      : reference.tradeTypes.map((type) => ({
          id: type.id,
          name: type.name,
          iconPath: getTradeCategoryIconPath(type.id),
        }))

    pageResults.set(page, results)
    page.setData(
      {
        searchText,
        activeCategoryId: categoryId,
        categories,
        visibleGoods,
        resultCount: goods.length,
        hasMore: visibleGoods.length < goods.length,
        pageError: null,
        scrollTarget: '',
      },
      () => {
        if (!hasCategories && pageResults.has(page)) {
          measureScrollHints(page, '.trade-filters', '.trade-filters__items')
        }
        if (pageResults.get(page) === results) page.setData({ scrollTarget: 'trade-results-start' })
      },
    )
  } catch {
    pageResults.delete(page)
    page.setData({
      searchText,
      activeCategoryId: categoryId,
      visibleGoods: [],
      resultCount: 0,
      hasMore: false,
      scrollTarget: '',
      pageError: '貿易品資料暫時無法載入，請稍後再試。',
    })
  }
}

Page({
  data: {
    moreOnRight: {},
    searchText: '',
    activeCategoryId: null,
    categories: [],
    visibleGoods: [],
    resultCount: 0,
    hasMore: false,
    scrollTarget: '',
    pageError: null,
  } as TradePageData,

  onLoad() {
    failedIcons.set(this, new Set())
    refreshResults(this, '', null)
    wx.setNavigationBarTitle({ title: '貿易品淡旺季查詢' })
  },

  retryLoad() {
    refreshResults(this, this.data.searchText, this.data.activeCategoryId)
  },

  onResize() {
    measureScrollHints(this, '.trade-filters', '.trade-filters__items')
  },

  onFiltersScroll(event: WechatMiniprogram.ScrollViewScroll) {
    updateScrollHint(this, 'filters', event.detail.scrollWidth, event.detail.scrollLeft)
  },

  onUnload() {
    pageResults.delete(this)
    clearScrollHints(this)
  },

  loadMore() {
    const results = pageResults.get(this)
    const offset = this.data.visibleGoods.length
    if (!results || offset >= results.goods.length) return

    const failed = failedIcons.get(this)
    const batch = results.goods.slice(offset, offset + PAGE_SIZE)
    const update: Record<string, unknown> = {
      hasMore: offset + batch.length < results.goods.length,
    }
    batch.forEach((entry, index) => {
      update[`visibleGoods[${offset + index}]`] = toListItem(
        entry,
        results.reference,
        failed?.has(entry.id) ?? false,
      )
    })
    this.setData(update)
  },

  onSearchInput(event: WechatMiniprogram.Input) {
    const searchText = event.detail.value
    refreshResults(this, searchText, this.data.activeCategoryId)
  },

  onSearchClear() {
    refreshResults(this, '', this.data.activeCategoryId)
  },

  onCategoryTap(event: WechatMiniprogram.BaseEvent) {
    const rawCategoryId = getEventDataset(event).categoryId
    if (typeof rawCategoryId !== 'string') return

    const categoryId = rawCategoryId === '' ? null : rawCategoryId
    const nextCategoryId = categoryId === this.data.activeCategoryId ? null : categoryId
    refreshResults(this, this.data.searchText, nextCategoryId)
  },

  onTradeTap(event: WechatMiniprogram.BaseEvent) {
    const tradeId = getEventDataset(event).tradeId
    if (typeof tradeId !== 'string' || !tradeId) return

    wx.navigateTo({ url: '/subpkg-trade/pages/detail/index?id=' + tradeId })
  },

  onTradeIconError(event: WechatMiniprogram.BaseEvent) {
    const tradeId = getEventDataset(event).tradeId
    if (typeof tradeId !== 'string' || !tradeId) return

    const index = this.data.visibleGoods.findIndex((item) => item.id === tradeId)
    if (index < 0 || this.data.visibleGoods[index]?.iconFailed) return
    failedIcons.get(this)?.add(tradeId)
    this.setData({ [`visibleGoods[${index}].iconFailed`]: true })
  },
})
