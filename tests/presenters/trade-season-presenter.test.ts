import { describe, expect, it } from 'vitest'
import { presentTradeDetail } from '../../miniprogram/subpkg-trade/presenters/trade-season-presenter'
import type {
  RuntimeTradeGoodDetail,
  RuntimeTradeReference,
} from '../../miniprogram/contracts/runtime-data'

const detail: RuntimeTradeGoodDetail = {
  id: 'trade0615',
  name: '葡萄酒',
  categoryId: '06',
  categoryName: '酒類',
  rank: 4,
  salesMode: 'fixed-port',
  salesPortIds: ['town101', 'town102'],
  peakSeasonIds: ['s4'],
  lowSeasonIds: ['s2'],
  iconId: null,
  iconPath: '/subpkg-assets-0/imgs/trade_trade0615.png',
}

const reference: RuntimeTradeReference = {
  tradeTypes: [],
  ports: [
    { id: 'town101', name: '橫濱', regionName: '日本', seasonProfileId: '0' },
    { id: 'town102', name: '長崎', regionName: '日本', seasonProfileId: '1' },
  ],
  seasonProfiles: [
    {
      id: '0',
      monthSeasonIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's1', 's2', 's3'],
    },
    {
      id: '1',
      monthSeasonIds: ['s4', 's5', 's6', 's7', 's8', 's9', 's1', 's2', 's3', 's4', 's5', 's6'],
    },
  ],
  seasonNames: {
    s1: '春季',
    s2: '夏季',
    s3: '秋季',
    s4: '冬季',
    s5: '旱季',
    s6: '雨季',
    s7: '熱帶',
    s8: '寒帶',
    s9: '聖誕',
  },
  glyphs: {
    season: {
      s1: '🌱',
      s2: '🌞',
      s3: '🍁',
      s4: '⛄',
      s5: '🌵',
      s6: '💧',
      s7: '🥵',
      s8: '🥶',
      s9: '🎅',
    },
    status: { peak: '▲', low: '▼', normal: '🅞' },
  },
}

describe('trade season presenter', () => {
  it('combines trade metadata and a twelve-month matrix for each port', () => {
    const view = presentTradeDetail(detail, reference, 12)

    expect(view.title.name).toBe('葡萄酒')
    expect(view.title.iconPath).toBe('/subpkg-assets-0/imgs/trade_trade0615.png')
    expect(view.title.categoryName).toBe('酒類')
    expect(view.currentGameMonth).toBe(12)
    expect(view.currentMonthLabel).toBe('12月')
    expect(view.ports).toHaveLength(detail.salesPortIds.length)
    expect(view.ports.every((port) => port.months.length === 12)).toBe(true)
    expect(view.ports[0]?.months[11]?.isCurrent).toBe(true)
    expect(view.legend.season).toContainEqual({ id: 's6', name: '雨季', glyph: '💧' })
    expect(view.legend.status).toContainEqual({ key: 'peak', name: '旺季', glyph: '▲' })
  })

  it('保留已確認的港口，將尚無來源的季節資料標為待補', () => {
    const view = presentTradeDetail(
      {
        ...detail,
        peakSeasonIds: [],
        lowSeasonIds: [],
        seasonDataPending: true,
      },
      reference,
      12,
    )

    expect(view.title.peakLabel).toBe('待確認')
    expect(view.title.lowLabel).toBe('待確認')
    expect(view.hasPorts).toBe(true)
    expect(view.ports.map(({ portName }) => portName)).toEqual(['橫濱', '長崎'])
    expect(
      view.ports.flatMap(({ months }) => months).every(({ status }) => status === 'unknown'),
    ).toBe(true)
  })

  it('keeps goods without fixed sales ports in an explicit empty state', () => {
    const view = presentTradeDetail(
      { ...detail, salesMode: 'barter', salesPortIds: [] },
      reference,
      12,
    )

    expect(view.hasPorts).toBe(false)
    expect(view.ports).toEqual([])
    expect(view.barterOnly).toBe(true)
    expect(view.emptyMessage).toBe('換貨材料待確認')
  })
})

it('換貨詳情分開呈現出售偏好及交換材料，隱去未知數量', () => {
  const view = presentTradeDetail(
    {
      ...detail,
      salesMode: 'barter',
      salesPortIds: [],
      preferredPorts: ['威尼斯', '安科納'],
      exchanges: [
        {
          village: '希盧克族的村莊',
          materials: ['青金石', '乳香黃連木', '考里松', '橄欖油'].map((name, i) => ({
            name,
            id: String(i),
          })),
          conditions: ['出售戰略 Lv.24'],
        },
      ],
    },
    reference,
    2,
  )
  expect(view.preferredPorts).toBe('威尼斯、安科納')
  expect(view.exchanges[0]).toEqual({
    village: '希盧克族的村莊',
    materials: ['青金石', '乳香黃連木', '考里松', '橄欖油'].map((name, i) => ({
      name,
      id: String(i),
      iconPath: '',
    })),
    expired: false,
    conditions: '出售戰略 Lv.24',
    amount: '',
  })
  expect(view.hasPorts).toBe(false)
  expect(
    presentTradeDetail(
      {
        ...detail,
        salesMode: 'barter',
        salesPortIds: [],
        exchanges: [{ village: '新村', materials: [], conditions: [] }],
      },
      reference,
      2,
    ).exchanges[0].materials,
  ).toEqual([])
})

it('按港列明購買條件，過期限時配方和矛盾數量明確提示', () => {
  const view = presentTradeDetail(
    {
      ...detail,
      purchaseConditions: { town101: ['商業 Lv.4'] },
      exchanges: [
        {
          village: '村',
          materials: [{ id: 'a', name: '糖', quantity: 2 }],
          conditions: ['賽季 7 限定，2026/12/09 維護前'],
          quantity: 25,
          maxQuantity: 20,
        },
      ],
    },
    reference,
    1,
    Date.UTC(2026, 11, 10),
  )
  expect(view.barterOnly).toBe(false)
  expect(view.ports.map((p) => p.conditions)).toEqual(['商業 Lv.4', ''])
  expect(view.exchanges[0].expired).toBe(true)
  expect(view.exchanges[0].amount).toContain('數量待確認')
})
