import { getCatalog } from '../runtime/main-data-store'

import { paidOfficers, paidIds } from '../runtime/paid-store'
export const regularIds = new Set(
  getCatalog()
    .map((o) => o.id)
    .filter((id) => !paidIds.has(id)),
)
export const rosterIds = new Set([...paidIds, ...regularIds])
export interface OwnershipRecord {
  /** 舊記錄不含此欄，普通人物預設全部取得。known 與 owned 仍只保存付費 ID。 */
  regularExcluded?: string[]
  version: number
  key: string
  known: string[]
  owned: string[]
}
const validIds = (v: unknown, allowed = paidIds): v is string[] =>
  Array.isArray(v) && v.every((id) => allowed.has(id)) && new Set(v).size === v.length
export function validRecord(input: unknown): input is OwnershipRecord {
  const r = input as OwnershipRecord
  return (
    !!r &&
    typeof r.key === 'string' &&
    !!r.key &&
    Number.isSafeInteger(r.version) &&
    r.version >= 0 &&
    validIds(r.known) &&
    validIds(r.owned) &&
    (r.regularExcluded === undefined || validIds(r.regularExcluded, regularIds)) &&
    r.owned.every((id) => r.known.includes(id))
  )
}
// 快取、同步與撤銷只重播實際差集，不把歷史提督或新增人物當成這次勾選。
export function applyOwnershipDelta(
  current: readonly string[],
  remove: readonly string[],
  add: readonly string[],
) {
  const next = new Set(current)
  for (const id of remove) next.delete(id)
  for (const id of add) next.add(id)
  return paidOfficers
    .filter((r) => next.has(r.id) && r.requires.every((k) => next.has(k)))
    .map((r) => r.id)
    .concat([...regularIds].filter((id) => next.has(id)))
}
// 只有本次由未取得變為已取得的提督才帶入整條編年史，與搜尋範圍無關。
export function changeOwned(current: readonly string[], ids: readonly string[], on: boolean) {
  if (!on) return applyOwnershipDelta(current, ids, [])
  const added = new Set(ids.filter((id) => !current.includes(id)))
  const group = paidOfficers
    .filter(({ requires }) => requires.length > 0 && added.has(requires[requires.length - 1]))
    .map((r) => r.id)
  return applyOwnershipDelta(current, [], [...ids, ...group])
}
export function reconcile(r: OwnershipRecord) {
  return {
    ...r,
    owned: applyOwnershipDelta(r.owned, [], []),
    fresh: [...paidIds].filter((id) => !r.known.includes(id)),
  }
}

export function lockedConflicts(
  ships: readonly { id: string; label: string; lockedOfficerIds: readonly string[] }[],
  missing: readonly string[],
  selected?: readonly string[],
) {
  const name = (id: string) => getCatalog().find((o) => o.id === id)?.name ?? id
  return ships.flatMap((ship) =>
    selected && !selected.includes(ship.id)
      ? []
      : ship.lockedOfficerIds
          .filter((id) => missing.includes(id))
          .map((id) => {
            const parent = paidOfficers
              .find((o) => o.id === id)
              ?.requires.find((k) => missing.includes(k))
            return {
              id,
              shipId: ship.id,
              label: ship.label,
              name: name(id),
              blocked: parent ? name(parent) : '',
            }
          }),
  )
}

// 在最新狀態上反轉本次差集，保留其他裝置已合併的選擇。
export function reverseChange(current: string[], before: string[], after: string[]) {
  const remove = after.filter((id) => !before.includes(id))
  const add = before.filter((id) => !after.includes(id))
  return applyOwnershipDelta(current, remove, add)
}
