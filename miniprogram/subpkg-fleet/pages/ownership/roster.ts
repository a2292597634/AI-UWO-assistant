import { queryCatalog } from '../../../domain/catalog-query'
import type { CatalogFilterState } from '../../../contracts/filter-state'
import { hasActiveFilters } from '../../../domain/filter-state'
import { paidOfficers, paidIds } from '../../../runtime/paid-store'
import { getCatalog, getSkills } from '../../../runtime/main-data-store'
import { normalizeSearchText } from '../../../domain/search-text'
import { buildOfficerVisuals } from '../../../presenters/officer-visuals'
const catalog = new Map(getCatalog().map((o) => [o.id, o]))
const roles = [
  { role: 'admiral', title: '付費提督' },
  { role: 'officer', title: '付費航海士' },
  { role: 'regular', title: '普通航海士' },
] as const
export type RosterRole = (typeof roles)[number]['role']
const regular = getCatalog()
  .filter((o) => !paidIds.has(o.id))
  .map((o) => ({ id: o.id, adm: false, cats: [] as string[], requires: [] as string[] }))
const rows = [...paidOfficers, ...regular].map((r) => {
  const o = catalog.get(r.id)!
  const root = r.requires[r.requires.length - 1]
  const text = normalizeSearchText(
    [o.name, ...o.searchAliases, o.jobName, ...r.requires.map((id) => catalog.get(id)?.name)].join(
      ' ',
    ),
  )
  const role: RosterRole = r.adm ? 'admiral' : paidIds.has(r.id) ? 'officer' : 'regular'
  return {
    ...r,
    role,
    root,
    text,
    name: o.name,
    portrait: o.portraitPath,
    ...buildOfficerVisuals(o),
  }
})
const parents = rows
  .filter((r) => r.adm)
  .map((r) => ({ ...r, children: rows.filter((c) => c.root === r.id).map((c) => c.id) }))
export function roster(
  {
    cat,
    q,
    role,
    filter,
    catalogFilters,
  }: {
    catalogFilters?: CatalogFilterState
    cat: string
    q: string
    role: RosterRole
    filter: number
  },
  owned: string[],
  fresh: string[],
) {
  const selected = new Set(owned)
  const count = (ids: string[]) => ids.filter((id) => selected.has(id)).length
  const cell = (r: (typeof rows)[number]) => {
    const missing = r.requires.find((id) => !selected.has(id))
    const children = parents.find((p) => p.id === r.id)?.children
    return {
      id: r.id,
      paid: r.role !== 'regular',
      name: r.name,
      portrait: r.portrait,
      frame: r.framePath,
      rarity: r.rarityIconPath,
      type: r.typeIconPath,
      checked: selected.has(r.id),
      fresh: fresh.includes(r.id),
      blocked: missing ? catalog.get(missing)!.name : '',
      hint: children?.length
        ? '編年史 ' + count(children) + '/' + children.length
        : r.root
          ? catalog.get(r.root)?.name
          : '',
    }
  }
  const tabs = roles.map((tab) => {
    const ids = rows.filter((r) => r.role === tab.role).map((r) => r.id)
    return { ...tab, progress: count(ids) + ' / ' + ids.length }
  })
  const canCategorize = role === 'officer'
  const pool = rows.filter((r) => r.role === role)
  const kinds = new Set(pool.flatMap((r) => r.cats))
  const priority = ['付費航海士', '提督編年史']
  const categories = !canCategorize
    ? []
    : [
        '全部類別',
        ...priority.filter((c) => kinds.has(c)),
        ...[...kinds].filter((c) => !priority.includes(c)),
      ]
  const term = normalizeSearchText(q)
  const allowed =
    catalogFilters && hasActiveFilters(catalogFilters)
      ? new Set(queryCatalog(getCatalog(), getSkills(), catalogFilters).map((o) => o.id))
      : null
  const result = pool.filter(
    (r) =>
      (!allowed || allowed.has(r.id)) &&
      r.text.includes(term) &&
      (!filter || selected.has(r.id) === (filter === 1)) &&
      (!canCategorize || !cat || r.cats.includes(cat)),
  )
  const ids = result.map((r) => r.id)
  const chapter = canCategorize && cat === '提督編年史'
  type Cell = ReturnType<typeof cell>
  const groups: { id: string; parent: Cell | null; items: Cell[]; all: boolean }[] = chapter
    ? parents.flatMap((p) => {
        const items = result.filter((r) => r.root === p.id).map(cell)
        return items.length
          ? [{ id: p.id, parent: cell(p), items, all: items.every((i) => i.checked) }]
          : []
      })
    : [{ id: 'all', parent: null, items: result.map(cell), all: false }]
  return {
    tabs,
    categories,
    groups,
    ids,
    chapter,
    count: owned.length,
    total: rows.length,
    matched: count(ids),
  }
}
