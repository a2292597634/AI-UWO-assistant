import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLOUDBASE_ENV_ID } from '../../miniprogram/runtime/cloudbase-config'
import { inspectLiveFleet, runLiveFleet } from '../../tools/release/check-fleet-inventory'

const instance = 'postgres-fixture'
const target = {
  EnvId: CLOUDBASE_ENV_ID,
  Status: 'NORMAL',
  Databases: [{ InstanceId: instance, Status: 'RUNNING' }],
  PostgreSQL: [{ Name: instance, DocumentExt: true }],
}
const unique = (...keys: string[]) => ({
  Name: keys.join('_'),
  Unique: true,
  Sparse: false,
  PartialFilterExpression: '',
  Keys: keys.map((Name) => ({ Name, Direction: '1' })),
})
const identity = unique('ownerUid', 'configId')
const old = unique('ownerUid', 'normalizedName')
const scoped = unique('ownerUid', 'scope', 'normalizedName')
const row = (i: number) => ({
  ownerUid: '私人帳號' + i,
  configId: '私人配置' + i,
  scope: 'battle',
  name: '私人名稱',
  normalizedName: '私人名稱',
  version: { $numberInt: '1' },
})
const count = (n: number) => [{ n: { $numberInt: String(n) }, ok: { $numberDouble: '1.0' } }]
const fixture = (pages: unknown[][], opts: { env?: unknown[]; index?: typeof old } = {}) =>
  vi.fn((args: string[]) => {
    if (args.includes('DescribeEnvs')) return { EnvList: opts.env ?? [target] }
    if (args.includes('DescribeTable'))
      return { IndexNum: 2, Indexes: [identity, opts.index ?? old] }
    if (args.includes('execute') && pages.length) return { results: pages.shift() }
    throw Error('非預期呼叫')
  })

afterEach(() => vi.restoreAllMocks())

describe('新端配隊唯讀盤點', () => {
  it('只使用當前環境的 PG 連接器和六個必要欄位，舊索引與盤點結果分開', () => {
    const read = fixture([[count(2), [row(1), row(2)], count(2)]])
    const out = inspectLiveFleet(read)
    expect(out).toMatchObject({
      ok: false,
      envId: CLOUDBASE_ENV_ID,
      collection: 'fleet_configs',
      readback: { pages: 1, before: 2, after: 2 },
      indexes: { matches: false, old: [old.Name] },
      inventory: {
        total: 2,
        counts: { battle: 2, adventure: 0, unclassified: 0 },
        canBuildScopedKey: true,
        canRestoreOldKey: true,
      },
    })
    expect(JSON.stringify(out)).not.toContain('私人')
    const calls = read.mock.calls.map(([args]) => args)
    expect(calls).toHaveLength(3)
    for (const args of calls) {
      expect(args[args.indexOf('-e') + 1]).toBe(CLOUDBASE_ENV_ID)
      expect(args).toContain('--json')
    }
    const query = calls.find((a) => a.includes('execute'))!
    expect(query[query.indexOf('--instance-id') + 1]).toBe(instance)
    expect(query[query.indexOf('--database-name') + 1]).toBe('pgdoc_data')
    const commands = JSON.parse(query[query.indexOf('--command') + 1])
    expect(
      commands.map((item: { TableName: string; CommandType: string }) => [
        item.TableName,
        item.CommandType,
      ]),
    ).toEqual([
      ['fleet_configs', 'COMMAND'],
      ['fleet_configs', 'QUERY'],
      ['fleet_configs', 'COMMAND'],
    ])
    const contents = commands.map((item: { Command: string }) => JSON.parse(item.Command))
    expect(contents).toEqual([
      { count: 'fleet_configs', query: {} },
      {
        find: 'fleet_configs',
        filter: {},
        projection: {
          _id: 0,
          ownerUid: 1,
          configId: 1,
          name: 1,
          scope: 1,
          normalizedName: 1,
          version: 1,
        },
        sort: { _id: 1 },
        skip: 0,
        limit: 100,
      },
      { count: 'fleet_configs', query: {} },
    ])
  })
  it('實例不唯一、非本環境、未啟用文件擴充、非運行中或實例不匹配時不得讀玩家資料', () => {
    for (const env of [
      [],
      [target, target],
      [{ ...target, EnvId: 'wrong' }],
      [{ ...target, PostgreSQL: [{ Name: instance, DocumentExt: false }] }],
      [{ ...target, Databases: [...target.Databases, ...target.Databases] }],
      [{ ...target, Databases: [{ ...target.Databases[0], Status: 'STOPPED' }] }],
      [{ ...target, PostgreSQL: [{ Name: 'postgres-other', DocumentExt: true }] }],
    ]) {
      const read = fixture([], { env })
      expect(() => inspectLiveFleet(read)).toThrow()
      expect(read.mock.calls.some(([args]) => args.includes('execute'))).toBe(false)
    }
  })
  it('分頁跨過 100 條時仍核對總數，並跨頁檢測同帳號同類重名', () => {
    const page = Array.from({ length: 100 }, (_, i) => row(i))
    const read = fixture(
      [
        [count(101), page, count(101)],
        [count(101), [{ ...row(101), ownerUid: page[0]!.ownerUid }], count(101)],
      ],
      { index: scoped },
    )
    expect(inspectLiveFleet(read)).toMatchObject({
      ok: false,
      indexes: { matches: true },
      readback: { pages: 2, before: 101, after: 101 },
      inventory: { total: 101, sameScopeNames: 1, canBuildScopedKey: false },
    })
    const args = read.mock.calls[read.mock.calls.length - 1]![0]
    expect(JSON.parse(JSON.parse(args[args.indexOf('--command') + 1]!)[1].Command).skip).toBe(100)
  })
  it('缺結果、計數失敗、資料被截斷、變動、超出投影及頁間總數變動都不能當作已盤點', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => row(i))
    for (const pages of [
      [[]],
      [[[], [], []]],
      [[[{ n: 0, ok: 0 }], [], count(0)]],
      [[count(2), [row(1)], count(2)]],
      [[count(1), [row(1)], count(2)]],
      [[count(1), [{ ...row(1), fleetState: {} }], count(1)]],
      [
        [count(101), hundred, count(101)],
        [count(100), [], count(100)],
      ],
      [[[{ ok: 1, n: '0' }], [], count(0)]],
      [[[{ ok: 1, n: { $numberLong: '9007199254740992' } }], [], count(0)]],
    ])
      expect(() => inspectLiveFleet(fixture(pages))).toThrow()
    expect(inspectLiveFleet(fixture([[count(0), [], count(0)]], { index: scoped }))).toMatchObject({
      ok: true,
      inventory: { total: 0 },
    })
  })
  it('辨識數字與 Extended JSON 版本，字串與異常型別不得視為正常', () => {
    const versions = [
      2,
      { $numberLong: '5' },
      { $numberDouble: '3.0' },
      '1',
      { $numberInt: '1', other: 1 },
      { $numberLong: '9007199254740992' },
    ]
    const rows = versions.map((version, i) => ({ ...row(i), version }))
    expect(
      inspectLiveFleet(fixture([[count(6), rows, count(6)]], { index: scoped })),
    ).toMatchObject({ ok: false, inventory: { invalidRows: 3 } })
  })
  it('禁止附加參數，CLI 拒絕或解析失敗時只輸出安全提示', () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fail = vi.fn(() => {
      throw Error('私人帳號、原始回應')
    })
    expect(runLiveFleet(['--command', '其他'], fail)).toBe(2)
    expect(fail).not.toHaveBeenCalled()
    expect(runLiveFleet([], fail)).toBe(2)
    expect(error.mock.lastCall?.[0]).toContain('DescribeEnvs')
    expect(runLiveFleet([], fixture([]))).toBe(2)
    expect(error.mock.lastCall?.[0]).toContain('RunCommands')
    expect(runLiveFleet([], fixture([[count(1), [row(1)], count(1)]]))).toBe(1)
    expect(runLiveFleet([], fixture([[count(1), [row(1)], count(1)]], { index: scoped }))).toBe(0)
    expect(JSON.stringify([output.mock.calls, error.mock.calls])).not.toMatch(/私人|原始回應/)
  })
})
