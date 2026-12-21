import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { localReferences } from '../../tools/release/officer-references'
import { checkSnapshot, runCloudCheck } from '../../tools/release/check-cloud-contracts'
import { CLOUDBASE_ENV_ID } from '../../miniprogram/runtime/cloudbase-config'

const folders: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const write = (dir: string, name: string, source: unknown) => {
  const bytes = JSON.stringify(source)
  writeFileSync(join(dir, name), bytes)
  return createHash('sha256').update(bytes).digest('hex')
}
const index = (...keys: string[]) => ({
  Name: keys.join('_'),
  Unique: true,
  Sparse: false,
  PartialFilterExpression: '',
  Keys: keys.map((Name) => ({ Name, Direction: '1' })),
})
const old = index('ownerUid', 'normalizedName')
const scoped = index('ownerUid', 'scope', 'normalizedName')
function sample() {
  const dir = mkdtempSync(join(tmpdir(), 'uwo-contracts-'))
  folders.push(dir)
  const data = localReferences()
  data.custom.officerIds.pop()
  const refs = (name: string, body: unknown) => ({
    zipSha256: 'a'.repeat(64),
    referenceSha256: write(dir, name + '.json', body),
  })
  const meta = {
    envId: CLOUDBASE_ENV_ID,
    appid: 'wxd0bc7afdc9cd334a',
    capturedAt: new Date().toISOString(),
    functions: {
      'officer-maintenance': refs('officer-maintenance', data.maintenance),
      'officer-custom': refs('officer-custom', data.custom),
    },
    collection: 'fleet_configs',
    indexesSha256: write(dir, 'fleet-indexes.json', {
      IndexNum: 2,
      Indexes: [index('ownerUid', 'configId'), scoped],
    }),
  }
  write(dir, 'readback.json', meta)
  return { dir, meta }
}

describe('兩個獨立的發布前核對入口', () => {
  it('回報名單一致、舊投稿有差異時分開報告；不將缺少資料盤點當作已完成', () => {
    const { dir } = sample()
    expect(checkSnapshot('references', dir)).toMatchObject({
      ok: true,
      active: { matches: true },
      legacy: { matches: false },
    })
    expect(checkSnapshot('fleet', dir)).toMatchObject({
      ok: false,
      indexes: { matches: true },
      inventory: null,
    })
  })
  it('拒絕其他環境、竄改後的快照及非 fleet_configs 清單', () => {
    const { dir, meta } = sample()
    write(dir, 'readback.json', { ...meta, envId: 'old' })
    expect(() => checkSnapshot('fleet', dir)).toThrow()
    write(dir, 'readback.json', { ...meta, collection: 'fleet_config_owner_locks' })
    expect(() => checkSnapshot('fleet', dir)).toThrow()
    write(dir, 'readback.json', { ...meta, appid: 'old' })
    expect(() => checkSnapshot('references', dir)).toThrow()
    write(dir, 'readback.json', { ...meta, capturedAt: '無時間' })
    expect(() => checkSnapshot('references', dir)).toThrow()
    const missing = structuredClone(meta)
    missing.functions['officer-maintenance'].zipSha256 = ''
    write(dir, 'readback.json', missing)
    expect(() => checkSnapshot('references', dir)).toThrow()
    write(dir, 'readback.json', meta)
    write(dir, 'officer-maintenance.json', {})
    expect(() => checkSnapshot('references', dir)).toThrow()
    write(dir, 'fleet-indexes.json', { IndexNum: 1, Indexes: [old] })
    expect(() => checkSnapshot('fleet', dir)).toThrow()
  })
  it('盤點與索引同時符合才通過，輸出不可含有使用者或配置名稱', () => {
    const { dir, meta } = sample()
    const input = {
      envId: CLOUDBASE_ENV_ID,
      collection: 'fleet_configs',
      complete: true,
      total: 2,
      rows: ['battle', 'adventure'].map((scope) => ({
        ownerUid: '私人帳號',
        configId: scope,
        name: '私人名稱',
        normalizedName: '私人名稱',
        scope,
        version: 1,
      })),
    }
    const inventory = join(dir, 'inventory.json')
    write(dir, 'inventory.json', input)
    const result = checkSnapshot('fleet', dir, inventory)
    expect(result).toMatchObject({ ok: true, inventory: { canRestoreOldKey: false } })
    expect(JSON.stringify(result)).not.toMatch(/私人/)
    const indexes = [index('ownerUid', 'configId'), old, scoped]
    write(dir, 'readback.json', {
      ...meta,
      indexesSha256: write(dir, 'fleet-indexes.json', {
        IndexNum: indexes.length,
        Indexes: indexes,
      }),
    })
    expect(checkSnapshot('fleet', dir, inventory).ok).toBe(false)
    write(dir, 'inventory.json', { ...input, envId: 'other' })
    expect(() => checkSnapshot('fleet', dir, inventory)).toThrow()
  })
  it('命令區分通過、未滿足與無法核對，格式錯誤不列印私人檔案內容或路徑', () => {
    const { dir } = sample()
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(runCloudCheck(['references', dir])).toBe(0)
    expect(runCloudCheck(['fleet', dir])).toBe(1)
    const inventory = join(dir, '私人檔名.json')
    writeFileSync(inventory, '{"ownerUid":"私人使用者",}')
    expect(runCloudCheck(['fleet', dir, inventory])).toBe(2)
    expect(runCloudCheck(['references', dir, inventory])).toBe(2)
    expect(runCloudCheck(['invalid', dir])).toBe(2)
    expect(JSON.stringify([output.mock.calls, error.mock.calls])).not.toMatch(/私人/)
  })
})
