import { createEmptyFilterState } from '../../miniprogram/domain/filter-state'
import { getCatalog } from '../../miniprogram/runtime/main-data-store'
import { paidIds } from '../../miniprogram/runtime/paid-store'
import { it, expect } from 'vitest'
import { roster } from '../../miniprogram/subpkg-fleet/pages/ownership/roster'
it('分類依資料生成，支援混搜、依提督分組與持有篩選', () => {
  const model = (cat = '', q = '', adm = false) =>
    roster({ cat, q, role: adm ? 'admiral' : 'officer', filter: 2 }, [], [])
  expect(model().ids).toHaveLength(193)
  expect(model('提督編年史').groups).toHaveLength(28)
  expect(model('提督編年史', '安妮·邦妮').ids).toHaveLength(7)
  expect(model('', '卡利克斯').groups[0].items[0].blocked).toBe('奧雷利')
  expect(model('', '维傑').ids.length).toBeGreaterThan(0)
  expect(model('', '', true).ids).toHaveLength(35)
  expect(model().categories).toEqual([
    '全部類別',
    '付費航海士',
    '提督編年史',
    '聯動限定',
    'STEP UP',
  ])
  expect(model('付費航海士').ids).toHaveLength(50)
  expect(model('提督編年史', '拉希德').groups[0].parent?.name).toBe('伊歐琳·潘德萊肯')
  expect(model('提督編年史', '拉希德').groups[0].items[0].blocked).toBe('伊歐琳·潘德萊肯')
  expect(model('', '', true).categories).toEqual([])
  expect(model('提督編年史', '', true).ids).toHaveLength(35)
})

it('付費提督置首，三頁互斥，普通頁含 423 人並支援簡繁搜尋和持有篩選', () => {
  const catalog = getCatalog()
  const ids = catalog.map((o) => o.id)
  const free = ids.filter((id) => !paidIds.has(id))
  const model = (q = '', filter = 0) =>
    roster(
      { role: 'regular', q, cat: '提督編年史', filter },
      ids.filter((id) => id !== free[0]),
      [],
    )
  const view = model()
  expect(view.tabs.map((t) => t.title)).toEqual(['付費提督', '付費航海士', '普通航海士'])
  expect(view.tabs.map((t) => t.progress)).toEqual(['35 / 35', '193 / 193', '422 / 423'])
  expect(view.total).toBe(651)
  expect(view.ids).toEqual(free)
  expect(view.categories).toEqual([])
  expect(view.chapter).toBe(false)
  expect(model('', 2).ids).toEqual([free[0]])
  expect(model('奥托·斯賓').ids).toContain(catalog.find((o) => o.name === '奧托·斯賓諾拉')?.id)
  expect(view.groups[0].items.every((r) => !r.paid && !r.blocked)).toBe(true)
})

it('名鑒條件和持有、分頁及搜尋取交集，批量操作只取得符合的 ID', () => {
  const regular = getCatalog().filter((o) => !paidIds.has(o.id))
  const first = regular[0]
  const other = regular.find((o) => o.rarityId !== first.rarityId)!
  const query = {
    role: 'regular' as const,
    q: '',
    cat: '',
    filter: 1,
    catalogFilters: { ...createEmptyFilterState(), selectedRarities: [first.rarityId] },
  }
  const owned = [first.id, other.id]
  const result = roster(query, owned, [])
  expect(result.ids).toEqual([first.id])
  expect(result.groups[0].items.map((i) => i.id)).toEqual([first.id])
  expect(result.count).toBe(2)
  expect(roster({ ...query, q: other.name }, owned, []).ids).toEqual([])
  expect(roster({ ...query, filter: 2 }, owned, []).ids).not.toContain(first.id)
})
