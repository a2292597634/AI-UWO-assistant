interface ScrollHintPage {
  data: { moreOnRight: Record<string, boolean> }
  setData(patch: { moreOnRight: Record<string, boolean> }): void
  createSelectorQuery?(): WechatMiniprogram.SelectorQuery
}

interface ScrollMeasurement {
  widths: Map<string, number>
  positions: Map<string, number>
}

interface ScrollFrame {
  id: string
  width: number
  scrollLeft: number
  scrollWidth?: number
}

const measurements = new WeakMap<ScrollHintPage, ScrollMeasurement>()

// 捲動座標可為小數；一個邏輯像素內視作已到盡頭。
const moreContent = (content: number, viewport: number, offset: number) =>
  viewport > 0 && content - viewport - Math.max(0, offset) > 1

export function measureScrollHints(page: ScrollHintPage, viewport: string, content: string): void {
  const query = page.createSelectorQuery?.()
  if (!query) return
  const measurement: ScrollMeasurement = { widths: new Map(), positions: new Map() }
  measurements.set(page, measurement)
  query.selectAll(viewport).fields({ id: true, size: true, scrollOffset: true })
  query.selectAll(content).fields({ size: true })
  query.exec(([frames, contents]: [ScrollFrame[], Array<{ width: number }>]) => {
    if (measurements.get(page) !== measurement) return
    const moreOnRight: Record<string, boolean> = {}
    frames?.forEach((frame, i) => {
      if (!frame.width) return
      measurement.widths.set(frame.id, frame.width)
      const width = Math.max(frame.scrollWidth || 0, contents?.[i]?.width || 0)
      if (
        moreContent(
          width,
          frame.width,
          measurement.positions.get(frame.id) ?? frame.scrollLeft ?? 0,
        )
      ) {
        moreOnRight[frame.id] = true
      }
    })
    const previous = page.data.moreOnRight
    if (
      Object.keys(previous).length !== Object.keys(moreOnRight).length ||
      Object.keys(moreOnRight).some((key) => !previous[key])
    )
      page.setData({ moreOnRight })
  })
}

export function updateScrollHint(
  page: ScrollHintPage,
  id: string,
  contentWidth: number,
  offset: number,
): void {
  const measurement = measurements.get(page)
  if (!measurement) return
  measurement.positions.set(id, offset)
  const width = measurement.widths.get(id)
  if (!width) return
  const show = moreContent(contentWidth, width, offset)
  if (show === Boolean(page.data.moreOnRight[id])) return
  const moreOnRight = { ...page.data.moreOnRight }
  if (show) moreOnRight[id] = true
  else delete moreOnRight[id]
  page.setData({ moreOnRight })
}

export function clearScrollHints(page: ScrollHintPage): void {
  measurements.delete(page)
}
