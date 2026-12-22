import { expect, it } from 'vitest'
import { loadCanonicalOfficers } from '../../tools/data-pipeline/load-officers'
import {
  buildCatalog,
  buildDetails,
  buildFleetOfficers,
} from '../../tools/data-pipeline/build-runtime-data'
import { queryCatalog } from '../../miniprogram/domain/catalog-query'
import { presentDetail } from '../../miniprogram/subpkg-detail/runtime/detail-presenter'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import { buildBattleFleetShareViewModel } from '../../miniprogram/presenters/fleet-share-presenter'

it('同一人物在名冊、搜尋、詳情與配隊分享一致，不改動來源及名稱內部空白', () => {
  const source = loadCanonicalOfficers()
  const target = source.find((row) => row.id === 'officer_chast096')!
  const extra = { ...target, id: 'officer_display_name', name: '　甲  乙·丙 丁　' }
  const officers = [...source, extra]
  const originals = officers.map((o) => [o.id, o.name])
  const catalog = buildCatalog(officers, [], {})
  const fleet = buildFleetOfficers(officers, [], {})
  const details = buildDetails(officers, [], {})
  expect(catalog.map((o) => [o.id, o.name])).toEqual(fleet.map((o) => [o.id, o.name]))
  expect(catalog.map((o) => [o.id, o.name])).toEqual(officers.map((o) => [o.id, o.name.trim()]))
  for (const row of catalog) expect(details[row.id]!.n).toBe(row.name)
  for (const [id, name] of [
    [target.id, '維托里奧·薩托里'],
    [extra.id, '甲  乙·丙 丁'],
  ] as const) {
    const found = queryCatalog(
      catalog,
      {},
      {
        searchText: name,
        selectedRarities: [],
        selectedTypes: [],
        selectedGenders: [],
        selectedLanguages: [],
        selectedSkillCategories: [],
        activeFilter: 'all',
        selectedSkillId: null,
      },
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ id, name })
    expect(presentDetail(details[id]!).officer!.name).toBe(name)
    const state = createFleetState()
    state.ships[0]!.officerIds = [id]
    const view = buildBattleFleetShareViewModel(state, fleet, {}, '測試', '')
    expect(view.ships[0]!.officerSlots[0]).toMatchObject({ id, name })
  }
  expect(officers.map((o) => [o.id, o.name])).toEqual(originals)
})
