import { gameMonthAt } from '../../domain/game-month'
import { presentTradeDetail } from '../../presenters/trade-season-presenter'
import type { TradeDetailPageState } from '../../presenters/trade-season-presenter'
import { getTradeGoods, getTradeReference } from '../../runtime/trade-data-store'
import { getTradeDetail } from '../../runtime/trade-detail-store'

interface TradeDetailPageData extends TradeDetailPageState {
  monthLabels: string[]
  iconFailed: boolean
  loading: boolean
  pageError: string | null
  retryAvailable: boolean
}

interface TradeDetailPageController {
  data: TradeDetailPageData
  setData(update: Partial<TradeDetailPageData>): void
}

interface TradeDetailPageInstanceState {
  tradeId: string | null
  renderedDay?: number
  failedMaterialIds: Set<string>
  navigating?: boolean
  retryCount: number
}

const pageStateByInstance = new WeakMap<object, TradeDetailPageInstanceState>()

const getPageState = (page: object): TradeDetailPageInstanceState => {
  let state = pageStateByInstance.get(page)
  if (!state) {
    state = { tradeId: null, retryCount: 0, failedMaterialIds: new Set() }
    pageStateByInstance.set(page, state)
  }
  return state
}

const emptyView: TradeDetailPageState = {
  title: {
    name: '',
    iconPath: '',
    categoryIconPath: null,
    categoryName: '',
    rankLabel: '',
    peakLabel: '',
    lowLabel: '',
  },
  currentGameMonth: 4,
  currentMonthLabel: '4月',
  ports: [],
  legend: { season: [], status: [] },
  exchanges: [],
  preferredPorts: '',
  barterOnly: false,
  hasPorts: false,
  seasonDataPending: false,
  emptyMessage: '目前沒有固定銷售港口矩陣',
}

const monthLabels = Array.from({ length: 12 }, (_, index) => `${index + 1}月`)

// 配方已含名稱、數量和連結。即使清單索引無法載入，仍保留全部文字及操作。
const materialIcons = (failed: ReadonlySet<string>) => {
  try {
    return new Map(
      getTradeGoods()
        .filter((g) => !failed.has(g.id))
        .map((g) => [g.id, g.iconPath]),
    )
  } catch {
    return new Map<string, string>()
  }
}

// 期限在北京零時切換，遊戲月份則在 09:00 切換。
const beijingDay = (now: number) => Math.floor((now + 8 * 3600000) / 86400000)
const buildView = (state: TradeDetailPageInstanceState, tradeId: string, now: number) => {
  const detail = getTradeDetail(tradeId)
  if (!detail) return null
  const icons = detail.exchanges?.length ? materialIcons(state.failedMaterialIds) : undefined
  const view = presentTradeDetail(detail, getTradeReference(), gameMonthAt(now), now, icons)
  state.renderedDay = beijingDay(now)
  return view
}

const loadDetail = (
  page: TradeDetailPageController,
  options: Record<string, string | undefined>,
): void => {
  const state = getPageState(page)
  const tradeId = options.id?.trim() ?? ''
  if (state.tradeId !== tradeId) state.failedMaterialIds.clear()
  state.tradeId = tradeId || null

  if (!tradeId) {
    page.setData({
      ...emptyView,
      monthLabels,
      iconFailed: false,
      loading: false,
      pageError: '找不到貿易品資料。',
      retryAvailable: false,
    })
    return
  }

  page.setData({ loading: true, pageError: null, retryAvailable: false })

  try {
    const view = buildView(state, tradeId, Date.now())
    if (!view) {
      page.setData({
        loading: false,
        pageError: `找不到貿易品「${tradeId}」的資料。`,
        retryAvailable: state.retryCount < 1,
      })
      return
    }

    page.setData({
      ...view,
      monthLabels,
      iconFailed: false,
      loading: false,
      pageError: null,
      retryAvailable: false,
    })
    wx.setNavigationBarTitle({ title: view.title.name || '貿易品詳情' })
  } catch {
    page.setData({
      loading: false,
      pageError: '貿易品資料載入失敗，請稍後重試。',
      retryAvailable: state.retryCount < 1,
    })
  }
}

const refreshTradeDetail = (page: TradeDetailPageController): void => {
  const state = getPageState(page)
  if (!state.tradeId || page.data.loading || page.data.pageError) return

  const now = Date.now()
  if (page.data.currentGameMonth === gameMonthAt(now) && state.renderedDay === beijingDay(now))
    return
  try {
    const view = buildView(state, state.tradeId, now)
    if (!view) return
    page.setData({
      ...view,
      monthLabels,
      loading: false,
      pageError: null,
      retryAvailable: false,
    })
  } catch {
    // 保留目前可見資料，避免返回頁面時因月份更新暫時失敗而清空矩陣。
  }
}

Page({
  data: {
    ...emptyView,
    monthLabels,
    iconFailed: false,
    loading: false,
    pageError: null,
    retryAvailable: false,
  } as TradeDetailPageData,

  onLoad(options: Record<string, string | undefined> = {}) {
    const state = getPageState(this)
    state.retryCount = 0
    loadDetail(this, options)
  },

  onShow() {
    getPageState(this).navigating = false
    refreshTradeDetail(this)
  },

  onMaterialIconError(event: WechatMiniprogram.BaseEvent) {
    const id = event.currentTarget.dataset.materialId
    const state = getPageState(this)
    if (!id || state.failedMaterialIds.has(id)) return
    state.failedMaterialIds.add(id)
    this.setData({
      exchanges: this.data.exchanges.map((o) => ({
        ...o,
        materials: o.materials.map((m) =>
          m.id === id ? { ...m, iconPath: '', iconFailed: true } : m,
        ),
      })),
    })
  },

  onMaterialTap(event: WechatMiniprogram.BaseEvent) {
    const id = event.currentTarget.dataset.materialId
    const state = getPageState(this)
    if (
      state.navigating ||
      !id ||
      !this.data.exchanges.some((o) => o.materials.some((m) => m.id === id))
    )
      return
    state.navigating = true
    wx.navigateTo({
      url: '/subpkg-trade/pages/detail/index?id=' + encodeURIComponent(id),
      fail: () => {
        state.navigating = false
        wx.showToast({ title: '無法開啟材料詳情，請返回後重試', icon: 'none' })
      },
    })
  },
  retryLoad() {
    const state = getPageState(this)
    if (!state.tradeId || state.retryCount >= 1) return

    state.retryCount += 1
    loadDetail(this, { id: state.tradeId })
  },

  onTradeIconError() {
    this.setData({ iconFailed: true })
  },
})
