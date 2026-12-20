import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { validateTradeDataset } from '../../tools/import/validate-trades'
import {
  buildTradeGoodDetails,
  buildTradeGoodsIndex,
  buildTradeReference,
} from '../../tools/data-pipeline/build-trade-runtime-data'
import { buildWorldMapPlaces } from '../../tools/data-pipeline/build-world-map'
import { buildTradePortMatrix } from '../../miniprogram/subpkg-trade/domain/trade-season'
import type { CanonicalTradeDataset } from '../../tools/import/types'
import type { WorldMapData } from '../../miniprogram/subpkg-world-map/map-data'

const read = () =>
  JSON.parse(readFileSync('data/master/trade-goods.json', 'utf8')) as CanonicalTradeDataset
const world = JSON.parse(readFileSync('data/master/world-map.json', 'utf8')) as WorldMapData
it('十二月兩種換貨品的出售偏好不變成進貨港，兩個舊商品可從新增港口購入', () => {
  const dataset = read()
  const manifest = JSON.parse(readFileSync('data/assets/cloudbase-manifest.json', 'utf8'))
  const entries = buildTradeGoodsIndex(dataset, undefined, manifest)
  expect(entries).toHaveLength(663)
  for (const [name, categoryName, ports] of [
    ['群青', '染料', ['威尼斯', '安科納']],
    ['巴拉斯紅寶石', '寶石', ['森納爾', '愛丁堡', '都柏林']],
  ] as const) {
    const entry = entries.find((i) => i.name === name)!
    expect(entry).toMatchObject({
      categoryName,
      salesMode: 'barter',
      salesPortCount: 0,
      rank: null,
      seasonDataPending: true,
    })
    expect(entry.iconPath.endsWith('/trade_' + entry.id + '.png')).toBe(true)
    const good = dataset.tradeGoods.find((g) => g.id === entry.id)!
    expect(
      good.preferredPortIds?.map((id) => dataset.ports.find((p) => p.id === id)?.name),
    ).toEqual(ports)
    expect(good.salesPortIds).toEqual([])
  }
  expect(dataset.tradeGoods.find((g) => g.name === '糖')?.salesPortIds).toEqual([
    'town1104',
    'town1105',
    'town12102',
    'town12109',
    'town17301',
  ])
  expect(dataset.tradeGoods.find((g) => g.name === '銅板')?.salesPortIds).toEqual([
    'town3102',
    'town3303',
    'town6301',
  ])
  expect(validateTradeDataset(dataset)).toEqual([])
  dataset.tradeGoods.find((g) => g.name === '群青')!.preferredPortIds = ['missing']
  expect(validateTradeDataset(dataset).map((f) => f.code)).toContain('UNKNOWN_PREFERRED_PORT')
})

it('森納爾保留四種玩家回報的貨品，未知季節不會清空其餘港口', () => {
  const data = read(),
    ref = buildTradeReference(data)
  expect(ref.ports.find((p) => p.id === 'townSennar')).toMatchObject({
    name: '森納爾',
    seasonProfileId: null,
  })
  expect(ref.ports).toHaveLength(225)
  const places = buildWorldMapPlaces(world, data.ports, data.tradeGoods)
  expect(places.find((p) => p.id === 'townSennar')?.goods?.map((t) => t.name)).toEqual([
    '紅豆',
    '莎草紙',
    '雪花石膏',
    '孜然芹',
  ])
  const matrix = buildTradePortMatrix(buildTradeGoodDetails(data).trade0913, ref, 1)
  expect(matrix.map((p) => p.portName)).toEqual(['開羅', '森納爾'])
  expect(matrix[0].months[0].seasonName).toBeTruthy()
  expect(matrix[1].months.every((m) => m.status === 'unknown')).toBe(true)
  expect(validateTradeDataset(data)).toEqual([])
  data.ports[0].seasonProfileId = null
  expect(validateTradeDataset(data).map((f) => f.code)).toContain('UNKNOWN_SEASON_PROFILE_ID')
})

it('村莊換貨與交易品詳情共用同一材料表，新舊村的魚不混用配方', () => {
  const data = read()
  const places = buildWorldMapPlaces(world, data.ports, data.tradeGoods)
  const details = buildTradeGoodDetails(data, undefined, undefined, places)
  const blue = details.tradeOfficialUltramarine
  const ruby = details.tradeOfficialBalasRuby
  expect(blue.preferredPorts).toEqual(['威尼斯', '安科納'])
  expect(blue.exchanges?.map((o) => ({ ...o, materials: o.materials.map((m) => m.name) }))).toEqual(
    [
      {
        village: '希盧克族的村莊',
        materials: ['青金石', '乳香黃連木', '考里松', '橄欖油'],
        conditions: ['出售戰略 Lv.24'],
      },
    ],
  )
  expect(ruby.preferredPorts).toEqual(['森納爾', '愛丁堡', '都柏林'])
  expect(ruby.exchanges?.map((o) => ({ ...o, materials: o.materials.map((m) => m.name) }))).toEqual(
    [
      {
        village: '卡什加族村莊',
        materials: ['鑽石', '銅板', '糖', '青花白瓷'],
        conditions: ['賽季限定，2027 年 3 月 10 日維護前可兌換'],
      },
    ],
  )
  const fish = details.trade01T008.exchanges!
  expect(fish.map((x) => x.village)).toEqual(['古希拿族的村莊', '希盧克族的村莊'])
  expect(fish[0].materials).toHaveLength(3)
  expect(fish[1].materials.map((m) => m.name)).toEqual(['雞肉', '黃麻', '投槍'])
  const village = places.find((p) => p.name === '希盧克族的村莊')!
  expect(village.barters?.map((b) => b.product.name)).toEqual(['群青', '尼羅尖吻鱸'])
  expect(village.barters?.[1].requirementsPending).toBeFalsy()
  expect(village.barters?.[1].requirements).toEqual([
    { id: 'trade0111', name: '雞肉' },
    { id: 'trade1120', name: '黃麻' },
    { id: 'trade1913', name: '投槍' },
  ])
  expect(places.find((p) => p.name === '威尼斯')?.goods?.some((g) => g.name === '群青')).toBe(false)
  expect(places.find((p) => p.name === '威尼斯')?.preferredGoods?.map((g) => g.name)).toEqual([
    '群青',
  ])
  const incorrect = structuredClone(world)
  incorrect.places.find((p) => p.id === village.id)!.barters![1].requirements = []
  expect(() => buildWorldMapPlaces(incorrect, data.ports, data.tradeGoods)).toThrow('換貨方案')
})

it('全部村莊材料可逐級查詢、雙來源保留港口，購買條件綁定對應港口', () => {
  const data = read()
  const places = buildWorldMapPlaces(world, data.ports, data.tradeGoods)
  const details = buildTradeGoodDetails(data, undefined, undefined, places)
  const all = Object.values(details)
  const offers = all.flatMap((t) => t.exchanges ?? [])
  expect(offers).toHaveLength(199)
  expect(all.filter((t) => t.salesMode === 'barter' && t.exchanges)).toHaveLength(93)
  expect(all.filter((t) => t.salesPortIds.length && t.exchanges)).toHaveLength(8)
  const materials = offers.flatMap((o) => o.materials)
  expect(materials).toHaveLength(565)
  for (const m of materials) expect(details[m.id]?.name).toBe(m.name)
  expect(details.trade1315.purchaseConditions).toEqual({ town19304: ['商業 Lv.4', '投資 480 萬'] })
  expect(details.trade0106.salesPortIds).toContain('town3204')
  expect(details.trade0106.purchaseConditions).toEqual({ town5101: ['商業 Lv.3', '投資 18 萬'] })
  for (const detail of all) {
    const expected = Object.fromEntries(
      world.places
        .filter((p) => p.purchaseConditions?.[detail.id])
        .map((p) => [p.id, p.purchaseConditions![detail.id]]),
    )
    expect(detail.purchaseConditions ?? {}).toEqual(expected)
  }
  const item = all.find((t) => t.name === '雅庫特刀')!
  const next = (id: string) => details[id].exchanges![0].materials[0]
  expect(next(next(next(item.id).id).id).name).toBe('鋼鐵')
})

it('字典與五個購買條件統一使用繁體「費雷羅戶主」', () => {
  const dict = readFileSync('data/master/dictionaries.json', 'utf8')
  expect(dict).toContain('費雷羅戶主')
  const names = world.places
    .flatMap((p) => Object.values(p.purchaseConditions ?? {}).flat())
    .filter((s) => s.startsWith('費雷羅'))
  expect(names).toEqual(Array(5).fill('費雷羅戶主'))
})
