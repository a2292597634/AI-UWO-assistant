import { buildTradePortMatrix } from '../domain/trade-season'
import type { TradePortMatrixView } from '../domain/trade-season'
import { getTradeCategoryIconPath } from '../trade-category-icons'
import type { RuntimeTradeGoodDetail, RuntimeTradeReference } from '../../contracts/runtime-data'

export interface TradeDetailPageState {
  title: {
    name: string
    iconPath: string
    categoryIconPath: string | null
    categoryName: string
    rankLabel: string
    peakLabel: string
    lowLabel: string
  }
  currentGameMonth: number
  currentMonthLabel: string
  barterOnly: boolean
  ports: (TradePortMatrixView & { conditions: string })[]
  legend: {
    season: Array<{ id: string; name: string; glyph: string }>
    status: Array<{ key: string; name: string; glyph: string }>
  }
  exchanges: Array<{
    village: string
    expired: boolean
    materials: Array<{
      id: string
      name: string
      quantity?: number
      iconPath?: string
      iconFailed?: boolean
    }>
    conditions: string
    amount: string
  }>
  preferredPorts: string
  hasPorts: boolean
  seasonDataPending: boolean
  emptyMessage: string | null
}

const seasonSummary = (seasonIds: readonly string[], reference: RuntimeTradeReference): string => {
  if (seasonIds.length === 0) return '未設定'
  return seasonIds.map((seasonId) => reference.seasonNames[seasonId] ?? seasonId).join('、')
}

const seasonNumber = (seasonId: string): number => {
  const match = /^s(\d+)$/.exec(seasonId)
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER
}

const buildSeasonLegend = (reference: RuntimeTradeReference) => {
  const seasonIds = Array.from(
    new Set([...Object.keys(reference.seasonNames), ...Object.keys(reference.glyphs.season)]),
  ).sort((left, right) => seasonNumber(left) - seasonNumber(right) || left.localeCompare(right))

  return seasonIds.map((id) => ({
    id,
    name: reference.seasonNames[id] ?? id,
    glyph: reference.glyphs.season[id] ?? '',
  }))
}

// 維護時間未明，當日保留原始期限，次日（北京時間）起標示已過期。
const expired = (condition: string, now: number) => {
  const match = condition.match(/(\d{4})\s*[年/]\s*(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?\s*維護前/)
  return (
    !!match && now >= Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1, -8)
  )
}

export const presentTradeDetail = (
  detail: RuntimeTradeGoodDetail,
  reference: RuntimeTradeReference,
  gameMonth: number,
  now = Date.now(),
  icons?: ReadonlyMap<string, string>,
): TradeDetailPageState => {
  const barterOnly = detail.salesMode === 'barter' && !detail.salesPortIds.length
  const ports = buildTradePortMatrix(detail, reference, gameMonth).map((p) => ({
    ...p,
    conditions: detail.purchaseConditions?.[p.portId]?.join('、') ?? '',
  }))
  const seasonDataPending = detail.seasonDataPending === true

  return {
    title: {
      name: detail.name,
      iconPath: detail.iconPath,
      categoryIconPath: getTradeCategoryIconPath(detail.categoryId),
      categoryName: detail.categoryName,
      rankLabel: detail.rank === null ? '等級待補' : `名產 Lv.${detail.rank}`,
      peakLabel: seasonDataPending ? '待確認' : seasonSummary(detail.peakSeasonIds, reference),
      lowLabel: seasonDataPending ? '待確認' : seasonSummary(detail.lowSeasonIds, reference),
    },
    currentGameMonth: gameMonth,
    currentMonthLabel: `${gameMonth}月`,
    barterOnly,
    ports,
    legend: {
      season: buildSeasonLegend(reference),
      status: [
        { key: 'peak', name: '旺季', glyph: reference.glyphs.status.peak },
        { key: 'low', name: '淡季', glyph: reference.glyphs.status.low },
        { key: 'normal', name: '一般', glyph: reference.glyphs.status.normal },
      ],
    },
    exchanges: (detail.exchanges ?? []).map((offer) => ({
      village: offer.village,
      expired: offer.conditions.some((c) => expired(c, now)),
      conditions: offer.conditions.join('、'),
      amount: [
        offer.quantity ? '基本換得量 ' + offer.quantity + ' 件' : '',
        offer.maxQuantity ? '單次交換上限 ' + offer.maxQuantity + ' 件' : '',
        offer.quantity && offer.maxQuantity && offer.quantity > offer.maxQuantity
          ? '數量待確認'
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
      materials: offer.materials.map((m) => ({
        ...m,
        iconPath: icons?.get(m.id) ?? '',
        ...(icons && !icons.has(m.id) && { iconFailed: true }),
      })),
    })),
    preferredPorts: detail.preferredPorts?.join('、') ?? '',
    hasPorts: ports.length > 0,
    seasonDataPending,
    emptyMessage:
      ports.length || detail.exchanges?.length
        ? null
        : barterOnly
          ? '換貨材料待確認'
          : '目前沒有固定銷售港口矩陣',
  }
}
