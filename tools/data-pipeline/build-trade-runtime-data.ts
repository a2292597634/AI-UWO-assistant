import type { RuntimeMapPlace } from '../../miniprogram/subpkg-world-map/map-data'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import type {
  RuntimeTradeExchange,
  RuntimeTradeGoodDetail,
  RuntimeTradeGoodIndexEntry,
  RuntimeTradePortReference,
  RuntimeTradeReference,
  RuntimeTradeSeasonProfile,
  RuntimeTradeType,
} from '../../miniprogram/contracts/runtime-data'
import type { CanonicalTradeDataset, CanonicalTradeGood, CanonicalTradePort } from '../import/types'
import { resolveTradeIconImageId } from '../asset-pipeline/trade-icons'
import type { AssetDependencyIndex } from './asset-dependencies'
import {
  filenameFromPath,
  publicAssetUrl,
  type RuntimeAssetUrlManifest,
} from './build-runtime-data'

const compareText = (left: string, right: string): number =>
  Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))

const sortedGoods = (dataset: CanonicalTradeDataset): CanonicalTradeGood[] =>
  [...dataset.tradeGoods].sort((left, right) => compareText(left.id, right.id))

const sortedPorts = (dataset: CanonicalTradeDataset): CanonicalTradePort[] =>
  [...dataset.ports].sort((left, right) => compareText(left.id, right.id))

const tradeIconPath = (
  trade: CanonicalTradeGood,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): string => {
  const resolvedImageId = resolveTradeIconImageId(trade)
  if (!resolvedImageId) return ''
  const path =
    dependencies === undefined
      ? `/subpkg-assets-0/imgs/trade_${resolvedImageId}.png`
      : dependencies.tradeIcons[trade.id]?.path
  if (!path) throw new Error(`貿易品圖示依賴缺失或路徑為空：${trade.id}`)
  return publicAssetUrl(filenameFromPath(path), manifest) ?? path
}

export const buildTradeGoodsIndex = (
  dataset: CanonicalTradeDataset,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
): RuntimeTradeGoodIndexEntry[] =>
  sortedGoods(dataset).map((trade) => ({
    id: trade.id,
    name: trade.name,
    categoryId: trade.categoryId,
    categoryName: trade.categoryName,
    rank: trade.rank,
    salesMode: trade.salesMode,
    salesPortCount: trade.salesPortIds.length,
    peakSeasonIds: [...trade.peakSeasonIds],
    lowSeasonIds: [...trade.lowSeasonIds],
    ...(trade.seasonDataPending && { seasonDataPending: true }),
    searchAliases: [...new Set([trade.name, ...(trade.searchAliases ?? [])])],
    iconPath: tradeIconPath(trade, dependencies, manifest),
  }))

export const buildTradeReference = (dataset: CanonicalTradeDataset): RuntimeTradeReference => {
  const tradeTypes: RuntimeTradeType[] = [...dataset.tradeTypes]
    .sort((left, right) => compareText(left.id, right.id))
    .map((type) => ({
      id: type.id,
      name: type.name,
      peakSeasonIds: [...type.peakSeasonIds],
      lowSeasonIds: [...type.lowSeasonIds],
    }))
  const ports: RuntimeTradePortReference[] = sortedPorts(dataset).map((port) => ({
    id: port.id,
    name: port.name,
    regionName: port.regionName,
    seasonProfileId: port.seasonProfileId,
  }))
  const seasonProfiles: RuntimeTradeSeasonProfile[] = [...dataset.seasonProfiles]
    .sort((left, right) => compareText(left.id, right.id))
    .map((profile) => ({
      id: profile.id,
      monthSeasonIds: [...profile.monthSeasonIds],
    }))

  return {
    tradeTypes,
    ports,
    seasonProfiles,
    seasonNames: { ...dataset.seasonNames },
    glyphs: {
      season: { ...dataset.glyphs.season },
      status: { ...dataset.glyphs.status },
    },
  }
}

export const buildTradeGoodDetails = (
  dataset: CanonicalTradeDataset,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
  places: readonly RuntimeMapPlace[] = [],
): Record<string, RuntimeTradeGoodDetail> => {
  const portNames = new Map(dataset.ports.map((port) => [port.id, port.name]))
  const conditions = new Map<string, Record<string, string[]>>()
  const exchanges = new Map<string, RuntimeTradeExchange[]>()
  for (const place of places) {
    for (const good of place.goods ?? []) {
      if (!good.conditions?.length) continue
      const ports = conditions.get(good.id) ?? {}
      ports[place.id] = [...good.conditions]
      conditions.set(good.id, ports)
    }
    for (const barter of place.barters ?? []) {
      const entries = exchanges.get(barter.product.id) ?? []
      entries.push({
        village: place.name,
        materials: barter.requirements.map(({ id, name, quantity }) => ({
          id,
          name,
          ...(quantity && { quantity }),
        })),
        conditions: barter.conditions ?? [],
        ...(barter.product.quantity && { quantity: barter.product.quantity }),
        ...(barter.maxQuantity && { maxQuantity: barter.maxQuantity }),
      })
      exchanges.set(barter.product.id, entries)
    }
  }
  const details: Record<string, RuntimeTradeGoodDetail> = {}
  for (const trade of sortedGoods(dataset)) {
    details[trade.id] = {
      id: trade.id,
      name: trade.name,
      categoryId: trade.categoryId,
      categoryName: trade.categoryName,
      rank: trade.rank,
      salesMode: trade.salesMode,
      salesPortIds: [...trade.salesPortIds],
      ...(trade.preferredPortIds && {
        preferredPorts: trade.preferredPortIds.map((id) => {
          const name = portNames.get(id)
          if (!name) throw new Error('找不到出售偏好港口：' + id)
          return name
        }),
      }),
      ...(conditions.has(trade.id) && { purchaseConditions: conditions.get(trade.id) }),
      ...(exchanges.has(trade.id) && { exchanges: exchanges.get(trade.id) }),
      peakSeasonIds: [...trade.peakSeasonIds],
      lowSeasonIds: [...trade.lowSeasonIds],
      ...(trade.seasonDataPending && { seasonDataPending: true }),
      iconId: trade.iconId,
      iconPath: tradeIconPath(trade, dependencies, manifest),
    }
  }
  return details
}

export const tradeDetailShard = (tradeId: string): number => {
  let hash = 0
  for (let index = 0; index < tradeId.length; index += 1) {
    hash = (hash * 31 + tradeId.charCodeAt(index)) >>> 0
  }
  return hash % 10
}

const writeModule = (path: string, value: unknown): void => {
  writeFileSync(path, 'module.exports = ' + JSON.stringify(value) + '\n', 'utf8')
}

export const writeTradeRuntimeData = (
  dataset: CanonicalTradeDataset,
  legacyOutputDir: string,
  subpackageDir: string,
  dependencies?: AssetDependencyIndex,
  manifest?: RuntimeAssetUrlManifest,
  places: readonly RuntimeMapPlace[] = [],
): void => {
  mkdirSync(legacyOutputDir, { recursive: true })
  mkdirSync(subpackageDir, { recursive: true })

  // 貿易品搜尋與詳情同屬貿易品分包；清除早期版本曾寫入主包的舊輸出，
  // 避免生成檢查或微信打包時把完整索引意外帶入主包。
  for (const filename of ['trade-goods.js', 'trade-reference.js']) {
    const legacyPath = legacyOutputDir + '/' + filename
    if (existsSync(legacyPath)) unlinkSync(legacyPath)
  }

  const index = buildTradeGoodsIndex(dataset, dependencies, manifest)
  const reference = buildTradeReference(dataset)
  const details = buildTradeGoodDetails(dataset, dependencies, manifest, places)
  for (const item of index) {
    const offers = details[item.id].exchanges
    if (!offers?.length) continue
    item.exchangeCount = new Set(offers.map((o) => o.village)).size
    if (offers.length === 1) item.materialCount = offers[0].materials.length
  }
  writeModule(subpackageDir + '/trade-goods.js', index)
  writeModule(subpackageDir + '/trade-reference.js', reference)

  const shards: Record<string, RuntimeTradeGoodDetail>[] = Array.from({ length: 10 }, () => ({}))
  const detailIndex: Record<string, number> = {}
  for (const trade of sortedGoods(dataset)) {
    const shard = tradeDetailShard(trade.id)
    shards[shard]![trade.id] = details[trade.id]!
    detailIndex[trade.id] = shard
  }
  for (let shard = 0; shard < 10; shard += 1) {
    writeModule(subpackageDir + '/trade-details-' + shard + '.js', shards[shard])
  }
  writeModule(subpackageDir + '/trade-detail-index.js', detailIndex)

  const loaderLines = [
    'var loaders = [',
    ...Array.from(
      { length: 10 },
      (_, shard) => "  function () { return require('./trade-details-" + shard + ".js') },",
    ),
    ']',
    '',
    'module.exports = function loadTradeDetail(id, index) {',
    '  var shard = index[id]',
    '  if (typeof shard !== "number" || !loaders[shard]) return null',
    '  return loaders[shard]()[id] || null',
    '}',
    '',
  ]
  writeFileSync(subpackageDir + '/trade-detail-loaders.js', loaderLines.join('\n'), 'utf8')
}
