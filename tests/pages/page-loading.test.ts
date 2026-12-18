import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

it('首頁只預下載兌換與公告兩個小分包', () => {
  const app = JSON.parse(readFileSync('miniprogram/app.json', 'utf8'))
  expect(app.preloadRule?.['pages/home/index']).toEqual({
    network: 'all',
    packages: ['coupon', 'game-announcements'],
  })
})
it('取時刻表參照時無須讀入交易品列表', async () => {
  const local = createRequire(import.meta.url)
  const store = await import('../../miniprogram/subpkg-trade/runtime/trade-data-store')
  expect(store.getTradeReference()).toBeTruthy()
  const goods = local.resolve('../../miniprogram/subpkg-trade/trade-goods.js')
  expect(!!local.cache[goods]).toBe(false)
  expect(store.getTradeGoods().length).toBeGreaterThan(0)
})
it('地圖註冊時不解碼點位，首屏直接量測，搜尋才需要時亦能讀到資料', async () => {
  type MapPage = {
    onReady(): void
    onSearch(event: unknown): void
    setData: ReturnType<typeof vi.fn>
  }
  let page!: MapPage
  vi.stubGlobal('Page', (definition: MapPage) => {
    page = definition
  })
  const query = {
    select: vi.fn().mockReturnThis(),
    fields: vi.fn().mockReturnThis(),
    exec: vi.fn(),
  }
  vi.stubGlobal('wx', { createSelectorQuery: () => query })
  await import('../../miniprogram/subpkg-world-map/pages/index/index')
  const local = createRequire(import.meta.url)
  const places = local.resolve('../../miniprogram/subpkg-world-map/generated/places.js')
  expect(!!local.cache[places]).toBe(false)
  page.setData = vi.fn()
  page.onReady()
  expect(query.exec).toHaveBeenCalledOnce()
  expect(page.setData).not.toHaveBeenCalled()
  page.onSearch({ detail: { value: '雅典' } })
  expect(page.setData.mock.calls[0][0].matchCount).toBeGreaterThan(0)
})

it('連續平移重用相同字體的標籤寬度，沒有選取點時不排重繪', async () => {
  const { WorldChart } = await import('../../miniprogram/subpkg-world-map/chart')
  const measureText = vi.fn(() => ({ width: 28 }))
  const noop = () => {}
  const context = {
    measureText,
    setTransform: noop,
    fillRect: noop,
    drawImage: noop,
    beginPath: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    strokeText: noop,
    fillText: noop,
  }
  const image = { onload: noop }
  const canvas = {
    getContext: () => context,
    createImage: () => image,
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: noop,
  }
  vi.stubGlobal('wx', { getWindowInfo: () => ({ pixelRatio: 2 }) })
  const chart = new WorldChart(
    canvas as unknown as WechatMiniprogram.Canvas,
    { width: 375, height: 540 },
    noop,
  )
  const center = { x: 4986, y: 2943 }
  chart.setPlaces([{ id: 'test', name: '雅典', layer: 'port', positions: [center] }] as never)
  chart.load(noop, noop)
  image.onload()
  chart.locate(center, 12)
  chart.flush()
  chart.pan({ x: 5, y: 1 })
  chart.flush()
  expect(measureText).toHaveBeenCalledOnce()
  canvas.requestAnimationFrame.mockClear()
  chart.setSelected()
  expect(canvas.requestAnimationFrame).not.toHaveBeenCalled()
  // 廣告進出後仍聚焦同一點，畫布像素、比例與點按座標都要跟隨可見高度。
  for (const height of [418, 540]) {
    chart.resize({ width: 375, height })
    expect(canvas).toMatchObject({ width: 750, height: height * 2 })
    expect(chart.zoomLevel).toBeCloseTo(12)
    expect(chart.hit({ x: 375 / 2 + 5, y: height / 2 })?.ids).toEqual(['test'])
  }
  chart.destroy()
})
