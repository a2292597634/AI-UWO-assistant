import type { MapMarker, ViewSize } from './viewport'

interface Bounds {
  left: number
  right: number
  top: number
  bottom: number
}

export interface MapLabel extends Bounds {
  marker: MapMarker
  name: string
}

const EDGE = 3
const HALF_HEIGHT = 8
const OFFSET = 12
const ROW = 17

function overlaps(first: Bounds, other: Bounds, gap: number): boolean {
  return (
    first.left < other.right + gap &&
    first.right > other.left - gap &&
    first.top < other.bottom + gap &&
    first.bottom > other.top - gap
  )
}

export function layoutMapLabels(
  markers: readonly MapMarker[],
  names: ReadonlyMap<string, string>,
  size: ViewSize,
  measure: (name: string) => number,
): MapLabel[] {
  const occupied = markers.map(({ x, y, ids }) => {
    const radius = ids.length > 1 ? 14 : 6
    return { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }
  })
  const labels: MapLabel[] = []
  for (const marker of markers) {
    if (marker.ids.length !== 1) continue
    const name = names.get(marker.ids[0])
    if (!name) continue
    const width = Math.ceil(measure(name))
    if (width > size.width - 2 * EDGE || size.height < 2 * (EDGE + HALF_HEIGHT)) continue

    const { x, y } = marker
    const left = x - width - OFFSET
    const right = x + OFFSET
    const middle = x - width / 2
    // 邊緣和密集區輪流試左右與上下空位，畫出的標籤保留完整名稱。
    const positions = [
      [right, y],
      [left, y],
      [middle, y - ROW],
      [middle, y + ROW],
      [right, y - ROW],
      [left, y - ROW],
      [right, y + ROW],
      [left, y + ROW],
      [middle, y - 2 * ROW],
      [middle, y + 2 * ROW],
      [right, y - 2 * ROW],
      [left, y - 2 * ROW],
      [right, y + 2 * ROW],
      [left, y + 2 * ROW],
      [middle, y - 3 * ROW],
      [middle, y + 3 * ROW],
    ]
    for (const [labelX, labelY] of positions) {
      const labelLeft = Math.max(EDGE, Math.min(size.width - width - EDGE, labelX))
      const labelCenter = Math.max(
        EDGE + HALF_HEIGHT,
        Math.min(size.height - EDGE - HALF_HEIGHT, labelY),
      )
      const bounds = {
        left: labelLeft,
        right: labelLeft + width,
        top: labelCenter - HALF_HEIGHT,
        bottom: labelCenter + HALF_HEIGHT,
      }
      if (occupied.some((dot) => overlaps(bounds, dot, 1))) continue
      if (labels.some((label) => overlaps(bounds, label, 3))) continue
      labels.push({ ...bounds, marker, name })
      break
    }
  }
  return labels
}
