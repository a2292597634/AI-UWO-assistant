import { describe, expect, it } from 'vitest'
import { checkOfficerReferences, localReferences } from '../../tools/release/officer-references'

describe('航海士名冊與雲端參考表', () => {
  it('主線生成物一致，但部署參考表落後時，須列出具體差集及版本', () => {
    const local = localReferences()
    const old = structuredClone(local.maintenance)
    old.dataVersion = 'officer-intake-20261113-complete-648'
    const missing = [
      'officer_wo_offline_cyriacus_ancona',
      'officer_wo_offline_marietta',
      'officer_wo_offline_vivian',
    ]
    old.officerIds = old.officerIds.filter((id) => !missing.includes(id))
    const result = checkOfficerReferences(local, { maintenance: old, custom: local.custom })
    expect(result.local).toEqual([])
    expect(result.active.matches).toBe(false)
    expect(result.active.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'dataVersion',
          expected: local.maintenance.dataVersion,
          actual: old.dataVersion,
        }),
        expect.objectContaining({ field: 'officerIds', missing, extra: [] }),
      ]),
    )
    expect(result.legacy.matches).toBe(true)
  })
  it('部署前以集合核對全部欄位，舊投稿落後單獨記錄，不能把未知欄位覆寫掉', () => {
    const local = localReferences()
    const maintenance = structuredClone(local.maintenance)
    maintenance.officerIds.reverse()
    const custom = structuredClone(local.custom)
    const omitted = custom.jobIds.pop()!
    const result = checkOfficerReferences(local, { maintenance, custom })
    expect(result.local).toEqual([])
    expect(result.active.matches).toBe(true)
    expect(result.legacy.differences).toContainEqual({
      field: 'jobIds',
      missing: [omitted],
      extra: [],
      duplicates: [],
    })
    expect(
      checkOfficerReferences(local, { maintenance: { ...maintenance, futureData: [] }, custom })
        .active.matches,
    ).toBe(false)
  })

  it('數量相同的錯置 ID、重複、缺少整表和無效欄位均不得通過', () => {
    const local = localReferences()
    const online = structuredClone(local.maintenance)
    const lost = online.skillIds[0]!
    online.skillIds[0] = online.skillIds[1]!
    const result = checkOfficerReferences(local, { maintenance: online, custom: null })
    expect(result.active.differences).toContainEqual({
      field: 'skillIds',
      missing: [lost],
      extra: [],
      duplicates: [online.skillIds[1]],
    })
    expect(result.legacy.matches).toBe(false)
    expect(
      checkOfficerReferences(local, {
        maintenance: { ...local.maintenance, jobIds: [null] },
        custom: local.custom,
      }).active.matches,
    ).toBe(false)
    const moved = structuredClone(local)
    moved.catalog[0] = 'officer_not_in_master'
    moved.maintenanceVersion = '舊版'
    moved.custom.languageIds = [...local.maintenance.languageIds]
    const issues = checkOfficerReferences(moved, {
      maintenance: local.maintenance,
      custom: local.custom,
    }).local
    expect(issues.map((i) => i.field).sort()).toEqual([
      'catalog',
      'languageIds',
      'maintenanceVersion',
    ])
  })
})
