import {
  MAP_LAYERS,
  type MapCoordinateResources,
  type MapPlace,
  type MapPortGood,
  type MapSalvageDetails,
  type MapTradeQuantity,
  type MapTradeQuantityReference,
  type RuntimeMapPlace,
  type WorldMapData,
} from '../../miniprogram/subpkg-world-map/map-data'
import {
  MAP_HEIGHT,
  MAP_WIDTH,
  projectMapCoordinate,
  type Point,
} from '../../miniprogram/subpkg-world-map/viewport'

const isNonEmptyText = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim())

const isTextList = (values: unknown): values is string[] =>
  Array.isArray(values) && values.length > 0 && values.every(isNonEmptyText)

const isQuantity = (value: number) => Number.isSafeInteger(value) && value > 0

function isCoordinateResourceList(
  groups: MapCoordinateResources[] | undefined,
  positions: Point[],
) {
  return (
    groups === undefined ||
    (Array.isArray(groups) &&
      groups.every(
        (group) =>
          group?.position &&
          positions.some(({ x, y }) => x === group.position.x && y === group.position.y) &&
          Array.isArray(group.items) &&
          group.items.length > 0 &&
          group.items.every((item) => isNonEmptyText(item?.id) && isNonEmptyText(item?.name)),
      ))
  )
}

function isSalvageDetails(salvage: MapSalvageDetails | undefined): boolean {
  if (
    !salvage ||
    !isQuantity(salvage.aestheticsLevel) ||
    !isNonEmptyText(salvage.reward) ||
    !Array.isArray(salvage.findings)
  ) {
    return false
  }
  return (
    salvage.findings.every(
      (item) =>
        isNonEmptyText(item?.id) &&
        isNonEmptyText(item.name) &&
        ['S', 'A', 'B', 'C', 'D'].includes(item.grade) &&
        (item.note === undefined || isNonEmptyText(item.note)),
    ) && new Set(salvage.findings.map(({ id }) => id)).size === salvage.findings.length
  )
}

function isSalvagePlace({ positions, location, category, salvage }: MapPlace): boolean {
  if (
    positions.length !== 1 ||
    location?.kind !== 'game' ||
    !isNonEmptyText(category) ||
    !isSalvageDetails(salvage)
  ) {
    return false
  }
  const projected = projectMapCoordinate(location.longitude, location.latitude)
  const [position] = positions
  return Math.round(projected.x) === position.x && Math.round(projected.y) === position.y
}

export function buildWorldMapPlaces(
  data: WorldMapData,
  ports: readonly { id: string; name: string }[],
  tradeGoods: readonly {
    id: string
    name: string
    salesPortIds: string[]
    preferredPortIds?: string[]
    localMapIcon?: true
  }[],
): RuntimeMapPlace[] {
  if (
    !data ||
    typeof data.sourceSnapshot !== 'string' ||
    !data.sourceSnapshot.trim() ||
    !Array.isArray(data.places) ||
    !data.places.length
  ) {
    throw new Error('世界地圖資料缺少來源快照或點位')
  }
  const names = new Map(ports.map(({ id, name }) => [id, name]))
  const trades = new Map(
    tradeGoods.map(({ id, name, localMapIcon }) => [
      id,
      {
        id,
        name,
        ...(localMapIcon && { iconPath: '/subpkg-world-map/assets/trades/' + id + '.png' }),
      },
    ]),
  )
  const preferred = new Map<string, MapPortGood[]>()
  for (const trade of tradeGoods) {
    for (const port of trade.preferredPortIds ?? []) {
      if (!names.has(port)) throw new Error('無效的出售偏好港口：' + port)
      const list = preferred.get(port) ?? []
      list.push(trades.get(trade.id)!)
      preferred.set(port, list)
    }
  }
  const goodsByPort = new Map<string, MapPortGood[]>()
  for (const { id, name, salesPortIds } of tradeGoods) {
    for (const portId of salesPortIds) {
      const goods = goodsByPort.get(portId) ?? []
      goods.push({ id, name })
      goodsByPort.set(portId, goods)
    }
  }

  const ids = new Set<string>()
  const barterIds = new Set<string>()
  const layers = new Set(MAP_LAYERS.map(({ id }) => id))
  const resolveTrade = (trade: MapTradeQuantityReference, barterId: string): MapTradeQuantity => {
    const good = trades.get(trade?.id)
    if (!good || (trade.quantity !== undefined && !isQuantity(trade.quantity))) {
      throw new Error(`換貨方案的交易品或數量無效：${barterId} / ${trade?.id}`)
    }
    return { ...trade, ...good }
  }
  const sourceById = new Map(data.places.map((p) => [p.id, p]))
  return data.places.map(({ purchaseConditions, barters, findingIds, ...place }) => {
    const { id, name, layer, positions } = place
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      ids.has(id) ||
      typeof name !== 'string' ||
      !name.trim() ||
      !layers.has(layer) ||
      !Array.isArray(positions) ||
      !positions.length ||
      positions.some(
        ({ x, y }) =>
          !Number.isInteger(x) ||
          !Number.isInteger(y) ||
          x < 0 ||
          x > MAP_WIDTH ||
          y < 0 ||
          y > MAP_HEIGHT ||
          (x === 0 && y === 0),
      )
    ) {
      throw new Error(`無效的世界地圖點位：${id}`)
    }
    const {
      region,
      category,
      method,
      belief,
      languages,
      rank,
      note,
      resources,
      discoveries,
      location,
      salvage,
    } = place
    if (
      [region, category, method, belief].some(
        (value) => value !== undefined && typeof value !== 'string',
      ) ||
      (languages !== undefined &&
        (!Array.isArray(languages) || languages.some((value) => typeof value !== 'string'))) ||
      (rank !== undefined && (!Number.isInteger(rank) || rank < 1)) ||
      (location !== undefined &&
        location?.kind !== 'reference' &&
        (location?.kind !== 'game' ||
          !Number.isFinite(location.latitude) ||
          Math.abs(location.latitude) > 90 ||
          !Number.isFinite(location.longitude) ||
          Math.abs(location.longitude) > 180)) ||
      (note !== undefined && !isNonEmptyText(note)) ||
      (place.searchAliases !== undefined && !isTextList(place.searchAliases)) ||
      !isCoordinateResourceList(resources, positions) ||
      !isCoordinateResourceList(discoveries, positions) ||
      (discoveries !== undefined && layer !== 'village') ||
      (layer === 'salvage' ? !isSalvagePlace(place) : salvage !== undefined)
    ) {
      throw new Error(`無效的世界地圖詳情欄位：${id}`)
    }
    if (
      (place.namePending !== undefined && place.namePending !== true) ||
      (place.hasImage !== undefined && (place.hasImage !== true || !/^[a-z0-9-]+$/.test(id))) ||
      (location?.kind === 'reference' &&
        location.origin !== undefined &&
        !isNonEmptyText(location.origin))
    ) {
      throw new Error('無效的地圖圖鑑欄位：' + id)
    }
    ids.add(id)
    const site: RuntimeMapPlace = place
    if (findingIds !== undefined) {
      if (
        !isTextList(findingIds) ||
        new Set(findingIds).size !== findingIds.length ||
        !['village', 'land'].includes(layer)
      )
        throw new Error('無效的探險區清單：' + id)
      site.findings = findingIds.map((childId) => {
        const target = sourceById.get(childId)
        if (
          !target ||
          target.layer !== layer ||
          target.id === id ||
          target.region !== name ||
          !target.positions.some((pt) => positions.some((p) => pt.x === p.x && pt.y === p.y))
        )
          throw new Error('探險區發現物未匹配位置：' + childId)
        return { id: target.id, name: target.name }
      })
    }
    if (barters !== undefined) {
      if (layer !== 'village' || !Array.isArray(barters)) {
        throw new Error(`無效的世界地圖換貨方案：${id}`)
      }
      return {
        ...site,
        barters: barters.map((barter) => {
          if (
            !isNonEmptyText(barter?.id) ||
            barterIds.has(barter.id) ||
            !Array.isArray(barter.requirements) ||
            (barter.requirementsPending === true
              ? barter.requirements.length !== 0
              : !barter.requirements.length) ||
            (barter.requirementsPending !== undefined && barter.requirementsPending !== true) ||
            (barter.showInTrade !== undefined && barter.showInTrade !== true) ||
            (barter.conditions !== undefined && !isTextList(barter.conditions)) ||
            (barter.maxQuantity !== undefined && !isQuantity(barter.maxQuantity))
          ) {
            throw new Error(`無效的世界地圖換貨方案：${id} / ${barter?.id}`)
          }
          barterIds.add(barter.id)
          return {
            ...barter,
            product: resolveTrade(barter.product, barter.id),
            requirements: barter.requirements.map((trade) => resolveTrade(trade, barter.id)),
          }
        }),
      }
    }
    if (layer !== 'port') return site
    const portName = names.get(id)
    if (!portName) throw new Error(`世界地圖港口未對應交易品港口資料：${id}`)
    const goods = goodsByPort.get(id) ?? []
    const preferredGoods = preferred.get(id)
    const port = { ...place, name: portName, ...(preferredGoods && { preferredGoods }) }
    if (purchaseConditions === undefined) return { ...port, goods }
    if (
      !purchaseConditions ||
      typeof purchaseConditions !== 'object' ||
      Array.isArray(purchaseConditions) ||
      Object.entries(purchaseConditions).some(
        ([id, conditions]) => !isTextList(conditions) || !goods.some((good) => good.id === id),
      )
    ) {
      throw new Error(`港口購買條件未對應販售貨表：${id}`)
    }
    return {
      ...port,
      goods: goods.map((good) => {
        const conditions = purchaseConditions[good.id]
        return conditions ? { ...good, conditions } : good
      }),
    }
  })
}

// 將高頻欄位改為固定順序，稀疏欄位照原樣保留。只在海圖第一次載入時還原。
export function worldMapModule(places: readonly RuntimeMapPlace[]): string {
  const rows = places.map(({ id, name, layer, positions, method, category, rank, ...extra }) => [
    id,
    name,
    layer,
    positions.map(({ x, y }) => [x, y]),
    method,
    category,
    rank,
    extra,
  ])
  return (
    'module.exports = ' +
    JSON.stringify(rows) +
    `.map(function(row) {
  var place = row[7]
  place.id = row[0]
  place.name = row[1]
  place.layer = row[2]
  place.positions = row[3].map(function(p) { return {x:p[0],y:p[1]} })
  if (row[4] !== null) place.method = row[4]
  if (row[5] !== null) place.category = row[5]
  if (row[6] !== null) place.rank = row[6]
  return place
})
`
  )
}
