import type { RuntimeMapPlace } from './map-data'
import type { Point } from './viewport'

export function getMapDisplayPoint(
  place: Pick<RuntimeMapPlace, 'layer' | 'name' | 'category' | 'method' | 'location'>,
  position: Point,
): Point {
  if (place.location) return position
  if (place.layer === 'port') {
    // Voyage 港口格網記錄的是容器左上角。依繁中標籤寬度取圖標底緣中點。
    const wrapperWidth = Math.max(62, [...place.name].length * 11 + 10)
    return { x: position.x + wrapperWidth / 2, y: position.y + 20.25 }
  }
  if (place.method === '線索' || place.category === '天文') return position
  // 探索圖標左移 20 像素，以原站最高倍率下的 10 像素圖心對齊底圖。
  return { x: position.x - 15, y: position.y + 10 }
}
