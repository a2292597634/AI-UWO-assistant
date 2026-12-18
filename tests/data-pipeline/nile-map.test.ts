import {
  searchWorldMapPlaces,
  presentWorldMapDetail,
} from '../../miniprogram/subpkg-world-map/detail-presenter'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { buildWorldMapPlaces, worldMapModule } from '../../tools/data-pipeline/build-world-map'
import type { WorldMapData } from '../../miniprogram/subpkg-world-map/map-data'
import type { CanonicalTradeDataset } from '../../tools/import/types'

const map = JSON.parse(readFileSync('data/master/world-map.json', 'utf8')) as WorldMapData
const trade = JSON.parse(
  readFileSync('data/master/trade-goods.json', 'utf8'),
) as CanonicalTradeDataset

it('海圖分包省去重複欄名，讀取後逐筆保留多點、港貨、選填欄位和中文標點', () => {
  const records = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  const source = worldMapModule(records)
  const target = { exports: [] }
  runInNewContext(source, { module: target })
  expect(target.exports).toEqual(records)
  expect(worldMapModule(records)).toBe(source)
  expect(Buffer.byteLength(source)).toBeLessThan(Buffer.byteLength(JSON.stringify(records)) - 90000)
})

it('森納爾位於青尼羅河南端港灣，沿途村莊可查實機河道方向', () => {
  const places = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  const port = searchWorldMapPlaces(places, '森纳尔').find((p) => p.id === 'townSennar')!
  expect(port.positions).toEqual([{ x: 5719, y: 2690 }])
  const detail = presentWorldMapDetail(port, port.positions[0], () => null)
  expect(detail.coordinates).toBe('北緯 9.70° · 東經 37.86°')
  expect(detail.locationNote).toContain('東南方的支流')
  expect(places.find((p) => p.id === 'village-shilluk')?.note).toContain('森納爾北方')
})

it('三處陸探區、新村、海上路線與三個觀測點可追溯到同一批發現物', () => {
  const all = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  const added = all.filter((p) => p.id.startsWith('nile-'))
  expect(added).toHaveLength(22)
  for (const [name, n] of [
    ['吉薩，太陽王的陵墓區', 3],
    ['阿布辛貝根據地', 5],
    ['青尼羅河河口', 4],
    ['希盧克族的村莊', 3],
  ] as const) {
    const site = all.find((p) => p.name === name)!
    expect(site.findings).toHaveLength(n)
    for (const item of site.findings!) {
      const link = all.find((p) => p.id === item.id)!
      expect(link.positions).toEqual(site.positions)
      expect(link.hasImage).toBe(true)
      expect(link.region).toBe(name)
    }
  }
  expect(
    added.filter((p) => p.method === '陸地探索').every((p) => p.location?.kind === 'reference'),
  ).toBe(true)
  expect(added.find((p) => p.name === '古夫金字塔')?.location).toEqual({
    kind: 'game',
    latitude: 27.36,
    longitude: 30.46,
  })
  expect(added.find((p) => p.name === '古夫金字塔')?.positions).toEqual([{ x: 5514, y: 2172 }])
  expect(added.filter((p) => p.hasImage)).toHaveLength(19)
  expect(added.filter((p) => p.namePending)).toHaveLength(16)
  expect(added.filter((p) => p.category === '天文').map((p) => [p.name, p.location])).toEqual([
    ['波江座', { kind: 'game', latitude: 19.91, longitude: 30.46 }],
    ['巨爵座', { kind: 'game', latitude: 17.26, longitude: 34.03 }],
    ['南魚座', { kind: 'game', latitude: 9.01, longitude: 32.55 }],
  ])
  expect(added.filter((p) => p.category === '天文').every((p) => p.method === '海上探索')).toBe(
    true,
  )
})

it('只搜尋地點與發現物，手冊名稱不再展開收集名單', () => {
  const all = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  for (const query of ['手冊', '冒险手册', '尼羅河的贈禮', '吉薩大金字塔', '奥西里斯复活神话'])
    expect(searchWorldMapPlaces(all, query)).toEqual([])
  expect(worldMapModule(all)).not.toMatch(/handbooks|冒險手冊/)
  expect(searchWorldMapPlaces(all, '星座')).toHaveLength(101)
  expect(searchWorldMapPlaces(all, '星座線索').every((p) => !p.id.startsWith('nile-'))).toBe(true)
  expect(searchWorldMapPlaces(all, '巴拉斯红宝石').map((p) => p.name)).toEqual(['卡什加族村莊'])
  expect(searchWorldMapPlaces(all, '群青').map((p) => p.name)).toEqual(['希盧克族的村莊'])
  const star = searchWorldMapPlaces(all, '波江座')[0]
  const view = presentWorldMapDetail(star, star.positions[0], () => null)
  expect(view.coordinateLabel).toBe('觀測參考')
  expect(view.iconPath).toContain('/nile-ast059.png')
  const pyramid = searchWorldMapPlaces(all, '古夫金字塔')[0]
  const route = presentWorldMapDetail(pyramid, pyramid.positions[0], () => null)
  expect(route.coordinates).toBe('北緯 27.36° · 東經 30.46°')
  expect(route.locationNote).toContain('西南方')
  expect(route.iconPath).toContain('/nile-relb032.png')
})

it('新村莊與陸地區沿用原本名稱標籤，不建立手冊或帶圖按鈕', () => {
  const all = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  for (const place of all.filter((p) => p.findings?.length)) {
    const view = presentWorldMapDetail(place, place.positions[0], () => null)
    expect(view.findings).toEqual(place.findings)
    expect(view).not.toHaveProperty('handbooks')
  }
  const page = readFileSync('miniprogram/subpkg-world-map/pages/index/index.wxml', 'utf8')
  expect(page).not.toMatch(/手冊|map-book|map-link|map-discovery|\bwebp\b/)
  expect(page).toContain('items: detail.findings')
  const invalid = structuredClone(map)
  invalid.places.find((p) => p.findingIds)!.findingIds = ['bad-id']
  expect(() => buildWorldMapPlaces(invalid, trade.ports, trade.tradeGoods)).toThrow('探險區發現物')
})

it('海圖詳情與換貨用分包內可解碼的 PNG，群青和寶石不依賴 WebP', async () => {
  const all = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  const items = all.filter((p) => p.hasImage)
  expect(items).toHaveLength(31)
  const place = searchWorldMapPlaces(all, '群青')[0]
  const product = presentWorldMapDetail(place, place.positions[0], () => null).barters[0].product
  expect(product.iconPath).toBe('/subpkg-world-map/assets/trades/tradeOfficialUltramarine.png')
  const iconPaths = items.map((p) => presentWorldMapDetail(p, p.positions[0], () => null).iconPath)
  expect(new Set(iconPaths).size).toBe(31)
  for (const path of iconPaths) {
    expect(path).toMatch(/\.png$/)
    const { info } = await sharp('miniprogram' + path)
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect(info.width).toBeGreaterThanOrEqual(60)
    expect(info.width).toBe(info.height)
  }
  const villageProducts = all
    .flatMap((place) => place.barters?.map((b) => b.product) ?? [])
    .filter((item) => item.iconPath)
  expect(villageProducts.map((item) => item.name)).toEqual(['巴拉斯紅寶石', '群青'])
  for (const item of villageProducts) {
    expect(item.iconPath).toBe('/subpkg-world-map/assets/trades/' + item.id + '.png')
    const icon = readFileSync('miniprogram' + item.iconPath)
    expect((await sharp(icon).metadata()).format).toBe('png')
  }
})

it('常用譯名仍定位到同一個繁中發現物，不新增重複圖釘', () => {
  const all = buildWorldMapPlaces(map, trade.ports, trade.tradeGoods)
  expect(searchWorldMapPlaces(all, '胡夫权杖').map((p) => p.name)).toEqual(['古夫王的手杖'])
  expect(searchWorldMapPlaces(all, '哈夫拉王坐像').map((p) => p.name)).toEqual(['卡夫拉王坐像'])
  expect(searchWorldMapPlaces(all, '胡夫象牙像').map((p) => p.name)).toEqual(['古夫王的象牙雕像'])
})
