import { expect, it } from 'vitest'
import {
  getWorldMapLayer,
  presentWorldMapDetail,
  selectWorldMapPosition,
} from '../../miniprogram/subpkg-world-map/detail-presenter'
import type { RuntimeMapPlace } from '../../miniprogram/subpkg-world-map/map-data'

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
