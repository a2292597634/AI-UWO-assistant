import {
  MAX_CONFIGS_PER_SCOPE,
  MAX_CONFIG_NAME_LENGTH,
  normalizeConfigName,
  resolveConfigScope,
} from '../../miniprogram/contracts/fleet-config'

export const fleetNameKey = ['ownerUid', 'scope', 'normalizedName'] as const
const identityKey = ['ownerUid', 'configId']
// 與 fleet-config-service.js 的 isValidIdentifier 保持一致，盤點不讀取配隊正文。
const MAX_CONFIG_ID_LENGTH = 100
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

// 按欄位確認約束；索引名稱可自訂，倒序或調換欄位仍會造成同樣的唯一性衝突。
export function inspectFleetIndexes(snapshot: unknown) {
  if (
    !record(snapshot) ||
    !Array.isArray(snapshot.Indexes) ||
    snapshot.Indexes.length !== snapshot.IndexNum
  )
    throw Error('fleet_configs 索引清單缺失或截斷')
  const names = new Set<string>()
  const old: string[] = [],
    scoped: string[] = [],
    identity: string[] = [],
    review: string[] = []
  for (const raw of snapshot.Indexes) {
    if (
      !record(raw) ||
      !text(raw.Name) ||
      names.has(raw.Name) ||
      typeof raw.Unique !== 'boolean' ||
      !Array.isArray(raw.Keys) ||
      !raw.Keys.length
    )
      throw Error('索引定義不完整或名稱重複')
    names.add(raw.Name)
    const fields: string[] = [],
      directions: string[] = []
    for (const key of raw.Keys) {
      if (
        !record(key) ||
        !text(key.Name) ||
        fields.includes(key.Name) ||
        (typeof key.Direction !== 'string' && typeof key.Direction !== 'number') ||
        !['1', '-1'].includes(String(key.Direction))
      )
        throw Error('索引欄位或方向無效')
      fields.push(key.Name)
      directions.push(String(key.Direction))
    }
    if (!raw.Unique) continue
    const complete =
      raw.Sparse === false &&
      raw.PartialFilterExpression === '' &&
      directions.every((d) => d === '1')
    const exact = (wanted: readonly string[]) =>
      fields.length === wanted.length && fields.every((k, i) => k === wanted[i])
    if (complete && exact(fleetNameKey)) scoped.push(raw.Name)
    else if (complete && exact(identityKey)) identity.push(raw.Name)
    else if (
      fields.length === 2 &&
      fields.includes('ownerUid') &&
      fields.includes('normalizedName')
    )
      old.push(raw.Name)
    else if (!exact(['_id'])) review.push(raw.Name)
  }
  return {
    matches: scoped.length === 1 && identity.length === 1 && !old.length && !review.length,
    scoped,
    identity,
    old,
    review,
  }
}

// 只輸出統計。分析時缺失或無效的分類按既有規則列入待分類，不能據此改寫原件。
export function inspectFleetInventory(input: unknown) {
  if (
    !record(input) ||
    input.complete !== true ||
    !Array.isArray(input.rows) ||
    input.rows.length !== input.total
  )
    throw Error('需要完整的配隊清單及獨立總筆數')
  let missingScope = 0,
    invalidScope = 0,
    missingNormalized = 0,
    mismatchedNormalized = 0,
    invalidRows = 0
  const counts = { battle: 0, adventure: 0, unclassified: 0 }
  const ownerCounts = new Map<string, number>()
  const configs = new Map<string, number>()
  const scopedNames = new Map<string, number>()
  const oldNames = new Map<string, Set<string>>()
  const increment = (m: Map<string, number>, ...parts: string[]) => {
    const key = JSON.stringify(parts)
    m.set(key, (m.get(key) ?? 0) + 1)
  }
  for (const row of input.rows) {
    if (!record(row)) {
      invalidRows++
      continue
    }
    const scope = resolveConfigScope(row.scope)
    counts[scope]++
    if (row.scope === undefined || row.scope === null || row.scope === '') missingScope++
    else if (row.scope !== scope) invalidScope++
    const originalName = typeof row.name === 'string' ? row.name : ''
    const name = normalizeConfigName(originalName)
    if (!text(row.normalizedName)) missingNormalized++
    else if (row.normalizedName !== name) mismatchedNormalized++
    if (
      !text(row.ownerUid) ||
      !text(row.configId) ||
      [...row.configId].length > MAX_CONFIG_ID_LENGTH ||
      !name ||
      [...originalName].length > MAX_CONFIG_NAME_LENGTH ||
      !Number.isSafeInteger(row.version) ||
      Number(row.version) < 1
    )
      invalidRows++
    if (!text(row.ownerUid)) continue
    if (text(row.configId)) increment(configs, row.ownerUid, row.configId)
    if (scope !== 'unclassified') increment(ownerCounts, row.ownerUid, scope)
    if (!name) continue
    increment(scopedNames, row.ownerUid, scope, name)
    const old = JSON.stringify([row.ownerUid, name])
    const groups = oldNames.get(old) ?? new Set<string>()
    groups.add(scope)
    oldNames.set(old, groups)
  }
  const duplicateConfigIds = [...configs.values()].filter((c) => c > 1).length
  const sameScopeNames = [...scopedNames.values()].filter((c) => c > 1).length
  const crossScopeNames = [...oldNames.values()].filter((group) => group.size > 1).length
  const overLimit = [...ownerCounts.values()].filter((c) => c > MAX_CONFIGS_PER_SCOPE).length
  const canBuildScopedKey = !(
    missingScope ||
    invalidScope ||
    missingNormalized ||
    mismatchedNormalized ||
    invalidRows ||
    duplicateConfigIds ||
    sameScopeNames ||
    overLimit
  )
  return {
    total: input.rows.length,
    counts,
    missingScope,
    invalidScope,
    missingNormalized,
    mismatchedNormalized,
    invalidRows,
    duplicateConfigIds,
    sameScopeNames,
    crossScopeNames,
    overLimit,
    canBuildScopedKey,
    canRestoreOldKey: canBuildScopedKey && crossScopeNames === 0,
  }
}
