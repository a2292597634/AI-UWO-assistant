import { normalizeSearchText } from '../domain/search-text'
import { getMapDisplayPoint } from './chart-anchors'
import {
  MAP_LAYERS,
  type MapCoordinateResources,
  type MapItem,
  type MapLayer,
  type RuntimeMapPlace,
} from './map-data'
import type { TradeThumbnail } from './trade-thumbnails'
import { type Point, unprojectMapCoordinate } from './viewport'

const layerNames = new Map(MAP_LAYERS.map(({ id, label }) => [id, label]))
const positionKey = ({ x, y }: Point) => `${x}_${y}`

export function selectWorldMapPosition(place: RuntimeMapPlace, nearby?: Point): Point {
  if (!nearby) return place.positions[0]
  const distance = (position: Point) => {
    const { x, y } = getMapDisplayPoint(place, position)
    return Math.hypot(nearby.x - x, nearby.y - y)
  }
  return place.positions.reduce((nearest, candidate) =>
    distance(candidate) < distance(nearest) ? candidate : nearest,
  )
}

export function getWorldMapLayer(
  places: readonly RuntimeMapPlace[],
  layer: MapLayer,
): RuntimeMapPlace[] {
  const members = places.filter((place) => place.layer === layer)
  if (layer !== 'village') return members

  // 同址的發現物由村莊卡片列出。只隱藏已被村莊涵蓋的那個座標。
  const villages = new Set(
    members
      .filter(({ method }) => method === '村莊')
      .flatMap(({ positions }) => positions.map(positionKey)),
  )
  return members.flatMap((place) => {
    if (place.method !== '村莊探索') return [place]
    const positions = place.positions.filter((position) => !villages.has(positionKey(position)))
    return positions.length ? [{ ...place, positions }] : []
  })
}

function isConstellationClue({ category, method }: RuntimeMapPlace): boolean {
  return category === '天文' && (method === '線索' || method === '沉船線索')
}

export function searchWorldMapPlaces(
  places: readonly RuntimeMapPlace[],
  query: string,
): RuntimeMapPlace[] {
  const value = normalizeSearchText(query)
  if (!value) return []
  if (value === normalizeSearchText('星座線索')) {
    return places.filter(isConstellationClue)
  }
  if (value === '星座' || value === '天文') {
    return places.filter(({ category }) => category === '天文')
  }

  const matches = (name: string) => normalizeSearchText(name).includes(value)
  return places.filter(
    ({ name, searchAliases, goods, barters, salvage }) =>
      matches(name) ||
      searchAliases?.some(matches) ||
      goods?.some((good) => matches(good.name)) ||
      barters?.some(({ product }) => matches(product.name)) ||
      salvage?.findings.some((finding) => matches(finding.name)),
  )
}

export function describeMapPlace(place: RuntimeMapPlace): string {
  return [...new Set([place.method ?? layerNames.get(place.layer), place.region ?? place.category])]
    .filter(Boolean)
    .join(' · ')
}

function atPosition(records: MapCoordinateResources[] | undefined, position: Point): MapItem[] {
  return (
    records?.find(
      ({ position: candidate }) => candidate.x === position.x && candidate.y === position.y,
    )?.items ?? []
  )
}

const discoveryIcon = (target: RuntimeMapPlace) =>
  target.hasImage ? '/subpkg-world-map/assets/discoveries/' + target.id + '.png' : ''

export function presentWorldMapDetail(
  place: RuntimeMapPlace,
  position: Point,
  thumbnail: (id: string) => TradeThumbnail | null,
) {
  const constellationClue = isConstellationClue(place)
  const salvage = place.salvage ?? null
  const { latitude, longitude } =
    place.location?.kind === 'game'
      ? place.location
      : unprojectMapCoordinate(getMapDisplayPoint(place, position))
  const lat = `${latitude >= 0 ? '北緯' : '南緯'} ${Math.abs(latitude).toFixed(2)}°`
  const lon = `${longitude >= 0 ? '東經' : '西經'} ${Math.abs(longitude).toFixed(2)}°`
  const rank = place.rank ? ` · ${place.rank} 級` : ''
  const withIcon = <T extends MapItem>(item: T) => ({ ...item, icon: thumbnail(item.id) })
  return {
    id: place.id,
    title: place.name,
    iconPath: discoveryIcon(place),
    namePending: !!place.namePending,
    origin: place.location?.kind === 'reference' ? (place.location.origin ?? '') : '',
    findings: place.findings ?? [],
    preferredGoods: (place.preferredGoods ?? []).map(withIcon),
    layer: place.layer,
    caption: describeMapPlace(place) + rank,
    coordinateLabel: salvage
      ? '打撈經緯'
      : place.location?.kind === 'reference'
        ? '參考位置'
        : place.category === '天文' &&
            place.method === '海上探索' &&
            place.location?.kind === 'game'
          ? '觀測參考'
          : constellationClue
            ? '線索經緯'
            : '海圖經緯',
    coordinates: `${lat} · ${lon}`,
    sourceCoordinateLabel: place.location ? '海圖格網' : '來源格網',
    locationNote: constellationClue
      ? (place.method === '沉船線索' ? '在標示位置附近調查沉船。' : '') +
        '取得線索後，可在遊戲世界地圖查看發現位置。'
      : (place.note ?? ''),
    salvage,
    sourceCoordinates: `X ${position.x} · Y ${position.y}`,
    languages: place.languages?.join('、') ?? '',
    belief: place.belief ?? '',
    resources: atPosition(place.resources, position),
    discoveries: atPosition(place.discoveries, position),
    goods: (place.goods ?? []).map((good) => ({
      ...withIcon(good),
      conditions: good.conditions?.join('、') ?? '',
    })),
    barters: (place.barters ?? []).map((exchange) => ({
      ...exchange,
      product: withIcon(exchange.product),
      requirements: exchange.requirements.map(withIcon),
      conditions: exchange.conditions?.join('、') ?? '',
    })),
  }
}

export type WorldMapDetailView = ReturnType<typeof presentWorldMapDetail>
