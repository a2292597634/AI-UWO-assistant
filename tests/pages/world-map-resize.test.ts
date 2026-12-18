import { afterEach, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'

afterEach(() => vi.unstubAllGlobals())

it('廣告延遲佔位與收起時重新量測地圖，隱藏與卸載後不處理舊回呼', async () => {
  type PageInstance = {
    onReady(): void
    onShow(): void
    onHide(): void
    onUnload(): void
    measureViewport(): void
    state?: {
      chart?: { resize: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }
      origin: { x: number; y: number }
    }
    data: { canvasHeight: number }
    setData(obj: object): void
  }
  let page!: PageInstance
  const events: (() => void)[] = []
  const observer = {
    relativeTo: vi.fn().mockReturnThis(),
    observe: vi.fn((_s: string, fn: () => void) => events.push(fn)),
    disconnect: vi.fn(),
  }
  const rect = { width: 390, height: 551, top: 104, left: 0 }
  let selector = ''
  const query = {
    select: (s: string) => {
      selector = s
      return query
    },
    fields: () => query,
    exec: (cb: (r: object[]) => void) => {
      if (page.state?.chart)
        cb([
          { ...rect, node: {} },
          { ...rect, node: {} },
        ])
    },
  }
  vi.stubGlobal('Page', (def: PageInstance) => {
    page = def
  })
  vi.stubGlobal('wx', {
    createSelectorQuery: () => query,
    createIntersectionObserver: () => observer,
  })
  await import('../../miniprogram/subpkg-world-map/pages/index/index')
  page.setData = (update) => Object.assign(page.data, update)
  page.onReady()
  const chart = { resize: vi.fn(), destroy: vi.fn() }
  page.state!.chart = chart
  expect(events).toHaveLength(1)
  rect.height = 429
  events[0]()
  expect(chart.resize).toHaveBeenLastCalledWith({ width: 390, height: 429 })
  expect(page.data.canvasHeight).toBe(429)
  page.onHide()
  expect(observer.disconnect).toHaveBeenCalledOnce()
  rect.height = 551
  events[0]()
  expect(chart.resize).toHaveBeenCalledTimes(1)
  page.onShow()
  expect(chart.resize).toHaveBeenLastCalledWith({ width: 390, height: 551 })
  expect(page.data.canvasHeight).toBe(551)
  expect(events).toHaveLength(2)
  expect(selector).toBe('#world-chart')
  page.onUnload()
  expect(chart.destroy).toHaveBeenCalledOnce()
  expect(observer.disconnect).toHaveBeenCalledTimes(2)
  events[1]()
  expect(chart.resize).toHaveBeenCalledTimes(2)
  const wxml = readFileSync('miniprogram/subpkg-world-map/pages/index/index.wxml', 'utf8')
  expect(wxml).toContain('map__size-probe')
  expect(wxml).toContain('canvasHeight')
})
