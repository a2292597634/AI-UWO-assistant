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

export function presentWorldMapDetail(
  place: RuntimeMapPlace,
  position: Point,
  thumbnail: (id: string) => TradeThumbnail | null,
) {
  const { latitude, longitude } = unprojectMapCoordinate(getMapDisplayPoint(place, position))
  const lat = `${latitude >= 0 ? '北緯' : '南緯'} ${Math.abs(latitude).toFixed(2)}°`
  const lon = `${longitude >= 0 ? '東經' : '西經'} ${Math.abs(longitude).toFixed(2)}°`
  const rank = place.rank ? ` · ${place.rank} 級` : ''
  const withIcon = <T extends MapItem>(item: T) => ({ ...item, icon: thumbnail(item.id) })
  return {
    id: place.id,
    title: place.name,
    layer: place.layer,
    caption: describeMapPlace(place) + rank,
    coordinates: `${lat} · ${lon}`,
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
