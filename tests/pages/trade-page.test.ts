import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { getTradeGoods } from '../../miniprogram/subpkg-trade/runtime/trade-data-store'

vi.mock('../../miniprogram/subpkg-trade/runtime/trade-data-store', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../miniprogram/subpkg-trade/runtime/trade-data-store')>()
  return { ...actual, getTradeGoods: vi.fn(actual.getTradeGoods) }
})

interface TradeListItem {
  id: string
  name: string
  categoryId: string
  categoryName: string
  salesMode: string
  salesPortCount: number
  peakLabel: string
  lowLabel: string
  salesLabel: string
  iconPath: string
  iconFailed: boolean
}

interface TradePageData {
  moreOnRight: Record<string, boolean>
  searchText: string
  activeCategoryId: string | null
  categories: Array<{ id: string; name: string }>
  visibleGoods: TradeListItem[]
  resultCount: number
  hasMore: boolean
  scrollTarget: string
  pageError: string | null
}

interface TradePageConfig {
  data: TradePageData
  onLoad(): void
  loadMore(): void
  retryLoad(): void
  onFiltersScroll(event: WechatMiniprogram.ScrollViewScroll): void
  onUnload(): void
  onSearchClear(): void
  onSearchInput(event: WechatMiniprogram.Input): void
  onCategoryTap(event: WechatMiniprogram.BaseEvent): void
  onTradeTap(event: WechatMiniprogram.BaseEvent): void
  onTradeIconError(event: WechatMiniprogram.BaseEvent): void
}

interface TradePageInstance extends TradePageConfig {
  data: TradePageData
  setData(update: Record<string, unknown>, callback?: () => void): void
  flushUpdates(): void
}

let tradePage: TradePageConfig
const wxStub = {
  navigateTo: vi.fn(),
  setNavigationBarTitle: vi.fn(),
}

const createPageInstance = (): TradePageInstance => {
  const instance = Object.create(tradePage) as TradePageInstance
  instance.data = structuredClone(tradePage.data)
  const callbacks: Array<() => void> = []
  instance.flushUpdates = () => callbacks.splice(0).forEach((callback) => callback())
  instance.setData = vi.fn((update, callback) => {
    for (const [field, value] of Object.entries(update)) {
      const match = /^visibleGoods\[(\d+)\]\.iconFailed$/.exec(field)
      if (match) instance.data.visibleGoods[Number(match[1])]!.iconFailed = Boolean(value)
      else {
        const rowMatch = /^visibleGoods\[(\d+)\]$/.exec(field)
        if (rowMatch) instance.data.visibleGoods[Number(rowMatch[1])] = value as TradeListItem
        else Object.assign(instance.data, { [field]: value })
      }
    }
    if (callback) callbacks.push(callback)
  })
  return instance
}

const inputEvent = (value: string): WechatMiniprogram.Input => ({ detail: { value } }) as never

const categoryEvent = (categoryId: string): WechatMiniprogram.BaseEvent =>
  ({ currentTarget: { dataset: { categoryId } } }) as never

const assetManifest = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../data/assets/cloudbase-manifest.json'), 'utf8'),
) as { assets: Array<{ filename: string; publicUrl: string }> }
const expectedWineIconPath = assetManifest.assets.find(
  (asset) => asset.filename === 'trade_trade0615.png',
)!.publicUrl

beforeAll(async () => {
  vi.stubGlobal('Page', (config: TradePageConfig) => {
    tradePage = config
  })
  vi.stubGlobal('wx', wxStub)

  await import('../../miniprogram/subpkg-trade/pages/index/index')
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('trade page', () => {
  it('搜尋和選分類不重置橫滑位置，已卸載的頁面不再量度', () => {
    const page = createPageInstance()
    const query = {
      selectAll: () => query,
      fields: () => query,
      exec: (done: (result: unknown[]) => void) =>
        done([[{ id: 'filters', width: 320, scrollLeft: 0 }], [{ width: 510 }]]),
    }
    const measure = vi.fn(() => query)
    Object.assign(page, { createSelectorQuery: measure })
    page.onLoad()
    page.flushUpdates()
    expect(page.data.moreOnRight.filters).toBe(true)
    page.onFiltersScroll({ detail: { scrollLeft: 190, scrollWidth: 510 } } as never)
    page.onSearchInput(inputEvent('葡萄酒'))
    page.onCategoryTap(categoryEvent('06'))
    page.flushUpdates()
    expect(page.data.moreOnRight.filters).toBeFalsy()
    expect(measure).toHaveBeenCalledTimes(1)
    const abandoned = createPageInstance()
    Object.assign(abandoned, { createSelectorQuery: measure })
    abandoned.onLoad()
    abandoned.onUnload()
    abandoned.flushUpdates()
    expect(measure).toHaveBeenCalledTimes(1)
  })
  it('loads the trade index and category reference', () => {
    const page = createPageInstance()

    page.onLoad()

    expect(page.data.searchText).toBe('')
    expect(page.data.visibleGoods).toHaveLength(30)
    expect(page.data.visibleGoods[29]?.id).toBe('trade0130')
    expect(page.data.resultCount).toBe(getTradeGoods().length)
    expect(page.data.hasMore).toBe(true)
    expect(page.data.categories).toContainEqual({
      id: '06',
      name: '酒類',
      iconPath: '/subpkg-trade/assets/category-icons/06.png',
    })
    expect(page.data.pageError).toBeNull()
    page.onSearchInput(inputEvent('葡萄酒'))
    expect(page.data.visibleGoods).toContainEqual(
      expect.objectContaining({
        id: 'trade0615',
        iconPath: expectedWineIconPath,
        iconFailed: false,
      }),
    )
  })

  it('filters by trade name and category while preserving the result count', () => {
    const page = createPageInstance()
    page.onLoad()

    page.onSearchInput(inputEvent('葡萄酒'))
    expect(page.data.visibleGoods).toContainEqual(
      expect.objectContaining({ id: 'trade0615', name: '葡萄酒' }),
    )
    expect(page.data.resultCount).toBeGreaterThanOrEqual(1)

    page.onSearchInput(inputEvent(''))
    page.onCategoryTap(categoryEvent('06'))
    expect(page.data.activeCategoryId).toBe('06')
    expect(page.data.visibleGoods.every((item) => item.categoryId === '06')).toBe(true)
  })

  it('navigates to the trade detail subpackage', () => {
    const page = createPageInstance()
    page.onLoad()

    page.onTradeTap({ currentTarget: { dataset: { tradeId: 'trade0615' } } } as never)

    expect(wxStub.navigateTo).toHaveBeenCalledWith({
      url: '/subpkg-trade/pages/detail/index?id=trade0615',
    })
  })

  it('only marks the failed trade icon with its fallback state', () => {
    const page = createPageInstance()
    page.onLoad()

    page.onSearchInput(inputEvent('葡萄酒'))
    vi.mocked(page.setData).mockClear()
    const index = page.data.visibleGoods.findIndex((item) => item.id === 'trade0615')
    const failIcon = (tradeId: string) =>
      page.onTradeIconError({ currentTarget: { dataset: { tradeId } } } as never)

    failIcon('trade0615')
    failIcon('trade0615')
    failIcon('not-in-results')

    expect(page.setData).toHaveBeenCalledExactlyOnceWith({
      [`visibleGoods[${index}].iconFailed`]: true,
    })
    const wine = page.data.visibleGoods.find((item) => item.id === 'trade0615')
    expect(wine?.iconFailed).toBe(true)
    expect(page.data.resultCount).toBe(page.data.visibleGoods.length)

    page.onTradeIconError({} as never)
    expect(page.data.visibleGoods.find((item) => item.id === 'trade0615')?.iconFailed).toBe(true)
    page.onSearchClear()
    page.onSearchInput(inputEvent('葡萄酒'))
    expect(page.data.visibleGoods.find((item) => item.id === 'trade0615')?.iconFailed).toBe(true)
  })

  it('appends ordered indexed batches, handles the short final batch, and ignores exhaustion', () => {
    const page = createPageInstance()
    page.onLoad()
    page.flushUpdates()
    page.onTradeIconError({ currentTarget: { dataset: { tradeId: 'trade0101' } } } as never)
    vi.mocked(page.setData).mockClear()

    expect(page.data.visibleGoods).toHaveLength(30)
    page.loadMore()
    expect(page.data.visibleGoods).toHaveLength(60)
    expect(page.data.visibleGoods[0]?.iconFailed).toBe(true)
    expect(page.setData).toHaveBeenCalledWith(
      expect.objectContaining({ 'visibleGoods[30]': expect.objectContaining({ id: 'trade0131' }) }),
    )
    expect(vi.mocked(page.setData).mock.calls[0]?.[0]).not.toHaveProperty('visibleGoods')

    for (let batch = 0; batch < 19; batch += 1) page.loadMore()
    expect(page.data.visibleGoods).toHaveLength(630)
    page.loadMore()
    expect(page.data.visibleGoods).toHaveLength(660)
    page.loadMore()
    expect(page.data.visibleGoods.map((row) => row.id)).toEqual(
      getTradeGoods().map((entry) => entry.id),
    )
    expect(new Set(page.data.visibleGoods.map((row) => row.id)).size).toBe(getTradeGoods().length)
    expect(page.data.hasMore).toBe(false)

    vi.mocked(page.setData).mockClear()
    page.loadMore()
    page.loadMore()
    expect(page.setData).not.toHaveBeenCalled()
  })

  it('uses full-index search and resets the batch after rapid changes to criteria', () => {
    const page = createPageInstance()
    page.onLoad()
    page.flushUpdates()
    expect(page.data.visibleGoods).toHaveLength(30)
    page.loadMore()
    page.onSearchInput(inputEvent('上級手銃'))
    expect(page.data.visibleGoods.map((row) => row.id)).toEqual(['trade20T913'])
    expect(page.data.hasMore).toBe(false)
    page.onCategoryTap(categoryEvent('06'))
    expect(page.data.resultCount).toBe(0)
    page.onSearchClear()
    page.onCategoryTap(categoryEvent('06'))

    vi.mocked(page.setData).mockClear()
    page.flushUpdates()
    expect(page.setData).toHaveBeenCalledExactlyOnceWith({ scrollTarget: 'trade-results-start' })
    expect(page.data.visibleGoods).toHaveLength(30)
    expect(page.data.visibleGoods[29]?.id).toBe('trade0130')
    expect(page.data.resultCount).toBe(getTradeGoods().length)
    page.loadMore()
    expect(page.data.visibleGoods[30]?.id).toBe('trade0131')
  })

  it('clears previous batches on load failure and retries with the current search', () => {
    const page = createPageInstance()
    page.onLoad()
    page.flushUpdates()
    expect(page.data.hasMore).toBe(true)
    vi.mocked(getTradeGoods).mockImplementationOnce(() => {
      throw new Error('trade data unavailable')
    })

    page.onSearchInput(inputEvent('上級手銃'))
    expect(page.data.pageError).toBeTruthy()
    expect(page.data.visibleGoods).toHaveLength(0)
    expect(page.data.resultCount).toBe(0)
    expect(page.data.hasMore).toBe(false)
    page.loadMore()
    expect(page.data.visibleGoods).toHaveLength(0)

    page.retryLoad()
    expect(page.data.pageError).toBeNull()
    expect(page.data.visibleGoods.map((row) => row.id)).toEqual(['trade20T913'])
  })
})

describe('trade page markup', () => {
  const pageDir = path.resolve('miniprogram/subpkg-trade/pages/index')
  const tradeWxml = fs.readFileSync(path.join(pageDir, 'index.wxml'), 'utf8')
  const tradeWxss = fs.readFileSync(path.join(pageDir, 'index.wxss'), 'utf8')

  it('exposes the agreed information architecture and local design tokens', () => {
    expect(tradeWxml).toContain('aria-label="搜尋貿易品"')
    expect(tradeWxml).toMatch(/<scroll-view\b[^>]*bindscrolltolower="loadMore"/)
    expect(tradeWxml).toMatch(/<button\b[^>]*wx:elif="{{hasMore}}"[^>]*bindtap="loadMore"/)
    expect(tradeWxml).toMatch(/<button\b[^>]*bindtap="retryLoad"/)
    expect(tradeWxml).toContain('貿易品清單')
    expect(tradeWxml).toContain('無結果')
    expect(tradeWxml).toContain('data-trade-id')
    expect(tradeWxml).toContain('<image')
    expect(tradeWxml).toContain('lazy-load')
    expect(tradeWxml).toContain('binderror="onTradeIconError"')
    expect(tradeWxml).toContain('trade-result__icon')
    expect(tradeWxml).toContain('圖示載入失敗')
    expect(tradeWxss).toContain('var(--uwo-color-canvas)')
    expect(tradeWxss).toContain('var(--uwo-space-')
  })
})
