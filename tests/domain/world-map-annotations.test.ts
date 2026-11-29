import { describe, expect, it } from 'vitest'
import worldMap from '../../data/master/world-map.json'
import { getMapDisplayPoint } from '../../miniprogram/subpkg-world-map/chart-anchors'
import { layoutMapLabels } from '../../miniprogram/subpkg-world-map/chart-labels'
import type { WorldMapData } from '../../miniprogram/subpkg-world-map/map-data'
import {
  fitMap,
  focusMap,
  getMapMarkers,
  getMapScaleBar,
  MAP_WIDTH,
  projectMapCoordinate,
} from '../../miniprogram/subpkg-world-map/viewport'

const size = { width: 320, height: 420 }
const marker = (x: number, y: number, id: string) => ({ x, y, ids: [id] })

describe('世界地圖標籤', () => {
  it('畫面四邊顯示完整長地名，並保留點位關聯', () => {
    const points = [
      marker(1, 1, 'left-top'),
      marker(319, 1, 'right-top'),
      marker(1, 419, 'left-bottom'),
      marker(319, 419, 'right-bottom'),
    ]
    const names = new Map(points.map((point) => [point.ids[0], '洪加東加－洪加哈派島海底火山']))
    const labels = layoutMapLabels(points, names, size, () => 168)
    expect(labels).toHaveLength(points.length)
    expect(labels.map((label) => label.marker)).toEqual(points)
    for (const label of labels) {
      expect(label.name).toBe('洪加東加－洪加哈派島海底火山')
      expect(label.left).toBeGreaterThanOrEqual(2)
      expect(label.right).toBeLessThanOrEqual(size.width - 2)
      expect(label.top).toBeGreaterThanOrEqual(2)
      expect(label.bottom).toBeLessThanOrEqual(size.height - 2)
    }
  })

  it('附近港口可換方向避讓，稀疏畫面可以有超過 18 個標籤', () => {
    const points = Array.from({ length: 24 }, (_, index) =>
      marker(22 + (index % 3) * 96, 18 + Math.floor(index / 3) * 53, `port-${index}`),
    )
    points.push(marker(36, 22, 'nearby'))
    const labels = layoutMapLabels(
      points,
      new Map(points.map((point) => [point.ids[0], '測試港口'])),
      size,
      () => 48,
    )
    expect(labels).toHaveLength(points.length)
    expect(labels.some(({ marker }) => marker.ids[0] === 'nearby')).toBe(true)
  })

  it.each(['雅典', '哥本哈根'])('窄屏 24 倍以%s為中心時保留靠邊的鄰港名稱', (center) => {
    const ports = (worldMap as WorldMapData).places.filter(({ layer }) => layer === 'port')
    const place = ports.find(({ name }) => name === center)!
    const camera = focusMap(fitMap(size), getMapDisplayPoint(place, place.positions[0]), 24, size)
    const markers = getMapMarkers(
      ports.map((port) => ({ ...getMapDisplayPoint(port, port.positions[0]), id: port.id })),
      camera,
      size,
    )
    const labels = layoutMapLabels(
      markers,
      new Map(ports.map(({ id, name }) => [id, name])),
      size,
      (name) => [...name].length * 12,
    )
    expect(labels).toHaveLength(markers.length)
  })
})

describe('海圖比例尺', () => {
  it('赤道和北緯 60 度使用不同海里數，寬度對應實際海圖像素', () => {
    const equator = focusMap(fitMap(size), projectMapCoordinate(0, 0), 16, size)
    const north = focusMap(equator, projectMapCoordinate(0, 60), 16, size)
    const tropicalBar = getMapScaleBar(equator, size)
    const northBar = getMapScaleBar(north, size)
    const equatorMilesPerPixel = 21600 / (MAP_WIDTH * equator.scale)
    expect(tropicalBar.nauticalMiles).toBeGreaterThan(northBar.nauticalMiles)
    expect(tropicalBar.width).toBe(Math.round(tropicalBar.nauticalMiles / equatorMilesPerPixel))
    expect(northBar.width).toBe(Math.round(northBar.nauticalMiles / (equatorMilesPerPixel / 2)))
    expect(tropicalBar.width).toBeLessThanOrEqual(80)
  })

  it('放大時比例尺代表的距離減少', () => {
    const point = projectMapCoordinate(0, 0)
    const overview = getMapScaleBar(fitMap(size), size)
    const detail = getMapScaleBar(focusMap(fitMap(size), point, 32, size), size)
    expect(detail.nauticalMiles).toBeLessThan(overview.nauticalMiles)
    expect(detail.width).toBeGreaterThan(0)
  })
})
