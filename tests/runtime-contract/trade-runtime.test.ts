import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  getTradeGoods,
  getTradeReference,
} from '../../miniprogram/subpkg-trade/runtime/trade-data-store'
import { getTradeDetail } from '../../miniprogram/subpkg-trade/runtime/trade-detail-store'

describe('貿易品 runtime contract', () => {
  it('exposes the complete local index and reference data through stores', () => {
    const goods = getTradeGoods()
    const reference = getTradeReference()
    const wine = goods.find((item) => item.id === 'trade0615')

    expect(goods).toHaveLength(663)
    expect(goods.filter((item) => !item.iconPath).map((item) => item.name)).toEqual([
      '阿爾巴雷洛',
      '達卡薄紗',
      '青椒',
      '肉豆蔻箱',
      '煙燻番紅花',
    ])
    expect(wine).toMatchObject({
      name: '葡萄酒',
      categoryId: '06',
      salesMode: 'fixed-port',
    })
    expect(reference.ports).toHaveLength(225)
    expect(reference.seasonProfiles).toHaveLength(10)
    expect(reference.glyphs.status).toEqual({ peak: '▲', low: '▼', normal: '🅞' })
  })

  it('loads a complete trade detail from the detail subpackage store', () => {
    const goods = getTradeGoods()
    const wine = getTradeDetail('trade0615')

    expect(wine).toMatchObject({
      id: 'trade0615',
      name: '葡萄酒',
      salesPortIds: ['town2201', 'town2203'],
    })
    expect(
      goods.every((item) => {
        const detail = getTradeDetail(item.id)
        return detail !== null && detail.iconPath === item.iconPath
      }),
    ).toBe(true)
    expect(getTradeDetail('trade-does-not-exist')).toBeNull()
  })
})

it('十二月兩種交易品在清單及詳情使用相同的已發布 CDN 圖示', () => {
  const manifest = JSON.parse(readFileSync('data/assets/cloudbase-manifest.json', 'utf8')) as {
    cdnOrigin: string
    assets: Array<{ filename: string; publicUrl: string; cloudPath: string }>
  }
  for (const id of ['tradeOfficialBalasRuby', 'tradeOfficialUltramarine']) {
    const entry = getTradeGoods().find((t) => t.id === id)!
    expect(entry.iconPath.startsWith(manifest.cdnOrigin + '/assets/')).toBe(true)
    const image = manifest.assets.find((a) => a.filename === 'trade_' + id + '.png')!
    expect(entry.iconPath).toBe(image.publicUrl)
    expect(getTradeDetail(id)?.iconPath).toBe(image.publicUrl)
  }
})
