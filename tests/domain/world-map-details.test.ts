import { expect, it } from 'vitest'
import worldMap from '../../data/master/world-map.json'
import { getMapDisplayPoint } from '../../miniprogram/subpkg-world-map/chart-anchors'
import {
  getWorldMapLayer,
  presentWorldMapDetail,
  searchWorldMapPlaces,
  selectWorldMapPosition,
} from '../../miniprogram/subpkg-world-map/detail-presenter'
import { MAP_LAYERS, type RuntimeMapPlace } from '../../miniprogram/subpkg-world-map/map-data'
import { unprojectMapCoordinate } from '../../miniprogram/subpkg-world-map/viewport'

it('用搜尋和圖層查找同處的打撈發現物，並呈現門檻和稀有獎勵', () => {
  const position = { x: 4115, y: 1022 }
  const spot: RuntimeMapPlace = {
    id: 'salvage-atlantic',
    name: '冰島南方打撈點',
    layer: 'salvage',
    category: '初級淺海',
    positions: [position],
    location: { kind: 'game', latitude: 57.13, longitude: -20.05 },
    salvage: {
      aestheticsLevel: 5,
      reward: '淺海的被遺忘箱子',
      findings: [
        { id: 'balmung', name: '巴魯姆克', grade: 'S' },
        { id: 'teutonic', name: '條頓騎士團團長之劍', grade: 'A', note: '名稱暫譯' },
      ],
    },
  }
  expect(MAP_LAYERS).toContainEqual({ id: 'salvage', label: '打撈' })
  expect(getWorldMapLayer([spot], 'salvage')).toEqual([spot])
  expect(searchWorldMapPlaces([spot], '条顿骑士团')).toEqual([spot])
  expect(searchWorldMapPlaces([spot], '巴魯姆克')).toEqual([spot])
  expect(presentWorldMapDetail(spot, position, () => null)).toMatchObject({
    caption: '打撈 · 初級淺海',
    coordinateLabel: '打撈經緯',
    coordinates: '北緯 57.13° · 西經 20.05°',
    salvage: spot.salvage,
  })
})

it.each(['瑪琳切的項鍊', '玛琳切的项炼', '玛琳切的项链'])('可搜尋繁簡和常見寫法 %s', (query) => {
  const spots = worldMap.places.filter(({ layer }) => layer === 'salvage') as RuntimeMapPlace[]
  expect(searchWorldMapPlaces(spots, query).map(({ id }) => id)).toEqual([
    'official-salvage-soda-island',
  ])
})

const site: RuntimeMapPlace = {
  id: 'village',
  name: '百慕達島的村莊',
  layer: 'village',
  method: '村莊',
  positions: [
    { x: 100, y: 300 },
    { x: 500, y: 330 },
  ],
  discoveries: [
    { position: { x: 100, y: 300 }, items: [{ id: 'discov-a', name: '中美貘' }] },
    { position: { x: 500, y: 330 }, items: [{ id: 'discov-b', name: '扇頭鷲' }] },
  ],
  barters: [
    {
      id: 'barter-a',
      product: { id: 'trade01', name: '海螺珍珠', quantity: 20 },
      requirements: [{ id: 'trade02', name: '珊瑚', quantity: 5 }],
      conditions: ['暴風'],
    },
  ],
}

it('港口圓點置於原站城鎮圖標底緣，點按與經緯使用同一錨點', () => {
  const port: RuntimeMapPlace = {
    id: 'town1301',
    name: '里斯本',
    layer: 'port',
    positions: [
      { x: 4350, y: 1772 },
      { x: 4397, y: 1772 },
    ],
  }
  const raw = port.positions[1]
  const anchor = getMapDisplayPoint(port, raw)
  expect(anchor).toEqual({ x: 4428, y: 1792.25 })
  expect(getMapDisplayPoint({ ...port, name: '布宜諾斯艾利斯' }, raw)).toEqual({
    x: 4440.5,
    y: 1792.25,
  })
  expect(getMapDisplayPoint({ ...port, name: '科孚島（柯爾夫）' }, raw).x).toBe(4446)
  expect(selectWorldMapPosition(port, { x: 4381, y: 1792.25 })).toEqual(port.positions[0])
  const detail = presentWorldMapDetail(port, raw, () => null)
  const { latitude, longitude } = unprojectMapCoordinate(anchor)
  expect(detail.coordinates).toBe(`北緯 ${latitude.toFixed(2)}° · 西經 ${(-longitude).toFixed(2)}°`)
  expect(detail.sourceCoordinates).toBe('X 4397 · Y 1772')
})

it('圖像探索標記對齊原站圖心，具座標語義的線索及天文點保留原格網', () => {
  const raw = { x: 8625, y: 1864 }
  const waterfall: RuntimeMapPlace = {
    id: 'discov01a001',
    name: '華嚴瀑布',
    layer: 'sea',
    category: '地理',
    method: '海上探索',
    positions: [raw],
  }
  expect(getMapDisplayPoint(waterfall, raw)).toEqual({ x: 8610, y: 1874 })
  expect(getMapDisplayPoint(site, site.positions[0])).toEqual({ x: 85, y: 310 })
  expect(getMapDisplayPoint({ ...waterfall, method: '線索' }, raw)).toEqual(raw)
  expect(getMapDisplayPoint({ ...waterfall, category: '天文' }, raw)).toEqual(raw)
  expect(presentWorldMapDetail(waterfall, raw, () => null).sourceCoordinates).toBe(
    'X 8625 · Y 1864',
  )
})

it('使用貼圖原始格網命中村莊發現物，即使資料曾附地理校準座標', () => {
  const oldPlace = {
    ...site,
    chartPositions: [
      { x: 482, y: 329, precision: 'estimated' as const },
      { x: 170, y: 280, precision: 'source' as const },
    ],
  }
  const selected = selectWorldMapPosition(oldPlace, { x: 490, y: 329 })
  expect(selected).toEqual({ x: 500, y: 330 })
  const thumbnail = { path: '/thumb.png', style: 'left:0;' }
  const detail = presentWorldMapDetail(site, selected, () => thumbnail)
  expect(detail.sourceCoordinates).toBe('X 500 · Y 330')
  expect(detail.discoveries).toEqual([{ id: 'discov-b', name: '扇頭鷲' }])
  expect(detail.barters[0]).toMatchObject({
    product: { id: 'trade01', name: '海螺珍珠', quantity: 20, icon: thumbnail },
    requirements: [{ id: 'trade02', name: '珊瑚', quantity: 5, icon: thumbnail }],
    conditions: '暴風',
  })
})

it('共址探索物由村莊卡展示，其他位置的探索點仍可單獨定位', () => {
  const discovery: RuntimeMapPlace = {
    id: 'discov-a',
    name: '中美貘',
    layer: 'village',
    method: '村莊探索',
    positions: [
      { x: 100, y: 300 },
      { x: 410, y: 380 },
    ],
  }
  expect(getWorldMapLayer([site, discovery], 'village')).toEqual([
    site,
    {
      ...discovery,
      positions: [{ x: 410, y: 380 }],
    },
  ])
})

it('搜尋星座可找到天文發現及線索，搜尋貨名可找到販售港口及換貨村莊', () => {
  const [position] = site.positions
  const clue: RuntimeMapPlace = {
    id: 'auriga-clue',
    name: '御夫座',
    layer: 'sea',
    method: '沉船線索',
    category: '天文',
    positions: [position],
    location: { kind: 'game', latitude: 60.41, longitude: -2.6 },
  }
  const discovery: RuntimeMapPlace = {
    ...clue,
    id: 'auriga',
    method: '海上探索',
  }
  const port: RuntimeMapPlace = {
    id: 'port',
    name: '伯南布哥',
    layer: 'port',
    goods: [{ id: 'trade3', name: '青椒' }],
    positions: [position],
  }
  const places = [clue, discovery, site, port]
  expect(searchWorldMapPlaces(places, '星座')).toEqual([clue, discovery])
  expect(searchWorldMapPlaces(places, '星座线索')).toEqual([clue])
  expect(searchWorldMapPlaces(places, '御夫座')).toEqual([clue, discovery])
  expect(searchWorldMapPlaces(places, '青椒')).toEqual([port])
  expect(searchWorldMapPlaces(places, '海螺珍珠')).toEqual([site])
  expect(searchWorldMapPlaces(places, '珊瑚')).toEqual([])
  const renamed = { ...site, name: '黑海附近村莊', searchAliases: ['庫德人村莊'] }
  expect(searchWorldMapPlaces([renamed], '库德人村庄')).toEqual([renamed])
  expect(presentWorldMapDetail(clue, position, () => null)).toMatchObject({
    coordinateLabel: '線索經緯',
    coordinates: '北緯 60.41° · 西經 2.60°',
    locationNote: expect.stringContaining('調查沉船'),
  })
  const reference = { ...site, location: { kind: 'reference' as const } }
  expect(getMapDisplayPoint(reference, position)).toEqual(position)
  expect(presentWorldMapDetail(reference, position, () => null).coordinateLabel).toBe('參考位置')
})
