import { describe, expect, it } from 'vitest'
import { inspectFleetIndexes, inspectFleetInventory } from '../../tools/release/fleet-index'

const unique = (name: string, ...keys: string[]) => ({
  Name: name,
  Keys: keys.map((Name) => ({ Name, Direction: '1' })),
  Unique: true,
  Sparse: false,
  PartialFilterExpression: '',
})
const identity = unique('owner_config', 'ownerUid', 'configId')
const old = unique('ownerUid_1_normalizedName_1', 'ownerUid', 'normalizedName')
const target = unique('自訂名稱', 'ownerUid', 'scope', 'normalizedName')
const snapshot = (...indexes: unknown[]) => ({ IndexNum: indexes.length, Indexes: indexes })

const row = (configId: string, scope: string, name = '主力', ownerUid = '模擬個人帳號') => ({
  ownerUid,
  configId,
  name,
  normalizedName: name.trim(),
  scope,
  version: 1,
})
const complete = (...rows: unknown[]) => ({ complete: true, total: rows.length, rows })
describe('配隊名稱隔離與回退條件', () => {
  it('戰鬥與冒險可同名，回退舊約束前必須攔截；不同使用者不碰撞', () => {
    const start = complete(row('b', 'battle'), row('c', 'battle', '主力', '另一個人'))
    const before = structuredClone(start)
    expect(inspectFleetInventory(start)).toMatchObject({
      canBuildScopedKey: true,
      canRestoreOldKey: true,
    })
    expect(start).toEqual(before)
    const result = inspectFleetInventory(complete(...start.rows, row('a', 'adventure', ' 主力 ')))
    expect(result).toMatchObject({
      canBuildScopedKey: true,
      canRestoreOldKey: false,
      crossScopeNames: 1,
      sameScopeNames: 0,
    })
    expect(JSON.stringify(result)).not.toMatch(/模擬個人帳號|另一個人|主力/)
  })
  it('版本、姓名及分類缺失均須處理，不自動猜測舊隊類別，重複姓名按 trim 後計算', () => {
    const legacy = { ...row('1', 'unclassified'), scope: undefined, normalizedName: undefined }
    const malformed = { ...row('2', 'other', ' 主力 '), normalizedName: '舊名稱', version: 0 }
    const result = inspectFleetInventory(complete(legacy, malformed, { ownerUid: '', name: null }))
    expect(result).toMatchObject({
      canBuildScopedKey: false,
      canRestoreOldKey: false,
      missingScope: 2,
      invalidScope: 1,
      missingNormalized: 2,
      mismatchedNormalized: 1,
      sameScopeNames: 1,
      invalidRows: 2,
    })
    expect(legacy.scope).toBeUndefined()
    expect(malformed.normalizedName).toBe('舊名稱')
  })
  it('同類別同名、重複配置 ID 與超出每類上限都會阻擋遷移', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row('b' + i, 'battle', '艦隊' + i))
    expect(
      inspectFleetInventory(complete(...rows, row('u', 'unclassified', '舊檔'))).canBuildScopedKey,
    ).toBe(true)
    expect(inspectFleetInventory(complete(...rows, row('b4', 'battle', ' 艦隊1 ')))).toMatchObject({
      canBuildScopedKey: false,
      overLimit: 1,
      sameScopeNames: 1,
      duplicateConfigIds: 1,
    })
  })
  it('未授權或不完整不能當作零筆；明確完整的空集合才可核對', () => {
    for (const v of [
      undefined,
      null,
      {},
      [],
      { total: 1, rows: [], complete: true },
      { total: 0, rows: [], complete: false },
    ]) {
      expect(() => inspectFleetInventory(v)).toThrow()
    }
    expect(inspectFleetInventory(complete()).canBuildScopedKey).toBe(true)
  })
  it('盤點按實際可載入的原始長度判斷 ID 及名稱，按 Unicode 字元計數', () => {
    const limit = row('🚢'.repeat(100), 'adventure', '🚢'.repeat(30))
    expect(inspectFleetInventory(complete(limit)).canBuildScopedKey).toBe(true)
    for (const oversized of [
      { ...limit, configId: limit.configId + 'a' },
      { ...limit, name: ' ' + limit.name },
    ])
      expect(inspectFleetInventory(complete(oversized))).toMatchObject({
        invalidRows: 1,
        canBuildScopedKey: false,
        canRestoreOldKey: false,
      })
  })
})

describe('配隊唯一索引的部署讀回', () => {
  it('需要完整的分類唯一鍵，兩種索引同時存在仍會阻止跨類別同名', () => {
    expect(inspectFleetIndexes(snapshot(identity, old))).toMatchObject({
      matches: false,
      old: [old.Name],
      scoped: [],
    })
    expect(inspectFleetIndexes(snapshot(identity, target, old))).toMatchObject({
      matches: false,
      scoped: [target.Name],
      old: [old.Name],
    })
    expect(inspectFleetIndexes(snapshot(identity, target))).toMatchObject({ matches: true })
    expect(inspectFleetIndexes(snapshot(target)).matches).toBe(false)
  })
  it('倒序舊鍵及同名不同定義不可漏報', () => {
    const reversed = unique('legacy', 'normalizedName', 'ownerUid')
    reversed.Keys[0]!.Direction = '-1'
    expect(inspectFleetIndexes(snapshot(identity, reversed, target)).old).toEqual(['legacy'])
    expect(inspectFleetIndexes(snapshot(identity, { ...old, Name: target.Name })).matches).toBe(
      false,
    )
  })
  it.each([
    { Unique: false },
    { Sparse: true },
    { PartialFilterExpression: 'filter' },
    { Keys: [...target.Keys].reverse() },
  ])('不把缺少完整約束的定義當作目標 %j', (patch) => {
    expect(inspectFleetIndexes(snapshot(identity, { ...target, ...patch })).matches).toBe(false)
  })
  it('拒絕截斷或不完整的索引回應', () => {
    for (const input of [
      null,
      {},
      { IndexNum: 3, Indexes: [identity, target] },
      snapshot(identity, target, {}),
      snapshot(identity, target, { ...target, Keys: [] }),
    ])
      expect(() => inspectFleetIndexes(input)).toThrow()
  })
  it('陣列不能充當索引方向，數字和字串方向均接受', () => {
    const keys = (Direction: unknown) => target.Keys.map((k) => ({ ...k, Direction }))
    expect(inspectFleetIndexes(snapshot(identity, { ...target, Keys: keys(1) })).matches).toBe(true)
    expect(() =>
      inspectFleetIndexes(snapshot(identity, { ...target, Keys: keys(['1']) })),
    ).toThrow()
  })
})
