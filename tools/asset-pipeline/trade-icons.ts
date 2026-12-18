import type { CanonicalTradeGood } from '../import/types'

export interface TradeIconSource {
  imageId: string
  filename: string
  url: string
  tradeIds: string[]
}

export const resolveTradeIconImageId = (
  trade: Pick<CanonicalTradeGood, 'id' | 'iconId' | 'sourceRefs'>,
): string | undefined =>
  trade.iconId ?? ('voyageTw' in trade.sourceRefs ? trade.sourceRefs.voyageTw : undefined)

export const tradeIconFilename = (imageId: string): string => `trade_${imageId}.png`

export const tradeIconUrl = (imageId: string): string =>
  `https://voyage.tw/img/trade/uwo_${imageId}.png`

const compareUtf8 = (left: string, right: string): number =>
  Buffer.from(left, 'utf8').compare(Buffer.from(right, 'utf8'))

/** 已發布的手工補圖也參與依賴索引，但不從 Voyage 下載。 */
export const buildTradeIconIndex = (
  trades: readonly CanonicalTradeGood[],
): Omit<TradeIconSource, 'url'>[] => {
  const sources = new Map<string, string[]>()

  for (const trade of trades) {
    const imageId = resolveTradeIconImageId(trade)
    if (!imageId) continue
    const tradeIds = sources.get(imageId) ?? []
    tradeIds.push(trade.id)
    sources.set(imageId, tradeIds)
  }

  return [...sources.entries()]
    .sort(([left], [right]) => compareUtf8(left, right))
    .map(([imageId, tradeIds]) => ({
      imageId,
      filename: tradeIconFilename(imageId),
      tradeIds: tradeIds.sort(compareUtf8),
    }))
}

export const buildTradeIconSources = (trades: readonly CanonicalTradeGood[]): TradeIconSource[] =>
  buildTradeIconIndex(trades.filter((trade) => 'voyageTw' in trade.sourceRefs)).map((entry) => ({
    ...entry,
    url: tradeIconUrl(entry.imageId),
  }))
