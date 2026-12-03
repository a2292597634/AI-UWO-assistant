import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { presentDetail } from '../../miniprogram/subpkg-detail/runtime/detail-presenter'
import { loadCanonicalOfficers } from '../../tools/data-pipeline/load-officers'
import { buildDetails } from '../../tools/data-pipeline/build-runtime-data'
import type { DictionaryItem } from '../../tools/import/types'

const dictionaries: Record<string, DictionaryItem[]> = JSON.parse(
  readFileSync('data/master/dictionaries.json', 'utf8'),
)
const details = buildDetails(loadCanonicalOfficers(), [], dictionaries)

describe('正式航海士招募資訊投影', () => {
  it('依主資料順序顯示格蕾絲的六名前置航海士', () => {
    expect(presentDetail(details.officer_chasab001!).officer!.recruitment.requiredOfficerText).toBe(
      '道納爾·羅皮歐帕、死神·魯道夫、安妮·道里奇、多麗特·尼珀爾斯、羅萊丹娜·馬塞洛、瑪格麗特·德瓦盧瓦',
    )
  })

  it('無前置航海士時不產生前置文字', () => {
    expect(presentDetail(details.officer_chasbb029!).officer!.recruitment.requiredOfficerText).toBe(
      '',
    )
  })

  it('顏思齊的未知條件顯示待確認，所有條件名稱都與內部 ID 分離', () => {
    expect(presentDetail(details.officer_chasbb029!).officer!.recruitment.requirementName).toBe(
      '條件待確認',
    )
    for (const row of dictionaries.requirements!) {
      expect(row.name).not.toBe(row.id)
      expect(row.name).not.toBe(row.sourceRefs.voyageTw)
    }
  })
})
