import { afterEach, describe, it, expect, vi } from 'vitest'
import { CLOUDBASE_ENV_ID as env } from '../../miniprogram/runtime/cloudbase-config'
import {
  inspectReportScreenshots,
  runReportScreenshots,
} from '../../tools/release/check-report-screenshots'

const now = Date.parse('2026-12-22T00:00:00Z')
const bucket = 'officer-error-reports'
const instance = 'postgres-test'
const target = {
  EnvId: env,
  Status: 'NORMAL',
  Databases: [{ InstanceId: instance, Status: 'RUNNING' }],
  PostgreSQL: [{ Name: instance, DocumentExt: true }],
  Storages: [{ Status: 'NORMAL', Bucket: '1234-' + env + '-1234567890' }],
}
const ref = (key: string) => 'cloud://' + env + '.1234-' + env + '-1234567890/' + bucket + '/' + key
const one = '1111111111111111111-0.png',
  two = '2222222222222222222-1.jpg',
  old = '3333333333333333333-0.png',
  recent = '4444444444444444444-1.png'
const makeObject = (name: string, days: number) => ({
  name,
  metadata: { size: 16, eTag: '"original"' },
  updated_at: new Date(now - days * 86400000).toISOString(),
})
const documents = [
  {
    _id: 'secret-doc',
    screenshotFileIds: [ref(one)],
    supplements: [{ screenshotFileIds: [ref(two)] }],
  },
]
const page = (rows: unknown[]) => ({
  results: [[{ ok: 1, n: rows.length }], rows, [{ ok: 1, n: rows.length }]],
})
const objects = [makeObject(one, 9), makeObject(two, 5), makeObject(old, 10), makeObject(recent, 1)]
const bucketList = { Columns: ['id', 'public'], Rows: [JSON.stringify([bucket, 'false'])] }
const fixture = (
  options: {
    rows?: unknown[]
    second?: unknown[]
    items?: unknown[]
    isPublic?: boolean
    repeat?: boolean
    bad?: boolean
  } = {},
) => {
  let docs = 0
  return vi.fn((args: string[]) => {
    if (args.includes('DescribeEnvs')) return { EnvList: [target] }
    if (args.includes('buckets'))
      return options.isPublic
        ? { ...bucketList, Rows: [JSON.stringify([bucket, 'true'])] }
        : bucketList
    if (args.includes('objects')) {
      if (options.bad) return { objects: [], folders: [] }
      const all = options.items ?? objects
      const more = args.includes('--cursor')
      const hasNext = options.repeat || (!more && all.length > 2)
      return {
        folders: [],
        objects: more ? all.slice(2) : all.slice(0, 2),
        hasNext,
        nextCursor: hasNext ? 'page-two' : undefined,
      }
    }
    if (args.includes('execute')) {
      const rows = options.rows ?? documents
      return page(docs++ ? (options.second ?? rows) : rows)
    }
    throw Error('非預期讀取')
  })
}

afterEach(() => vi.restoreAllMocks())
describe('回報截圖唯讀盤點', () => {
  it.each(['重複欄位', '異常儲存欄位', '錯誤環境桶', '物件桶不符', '非陣列行'])(
    '盤點遇到%s時停止',
    (mode) => {
      const normal = fixture({
        items: [{ ...makeObject(one, 1), bucket_id: mode === '物件桶不符' ? 'another' : bucket }],
      })
      const read = (args: string[]) => {
        if (args.includes('buckets') && mode === '重複欄位')
          return { Columns: ['id', 'public', 'public'], Rows: [[bucket, false, true]] }
        if (args.includes('buckets') && mode === '非陣列行')
          return { ...bucketList, Rows: [...bucketList.Rows, {}] }
        if (args.includes('DescribeEnvs') && mode === '異常儲存欄位')
          return { EnvList: [{ ...target, Storages: { length: 1, 0: target.Storages[0] } }] }
        if (args.includes('DescribeEnvs') && mode === '錯誤環境桶')
          return {
            EnvList: [
              { ...target, Storages: [{ Status: 'NORMAL', Bucket: 'other-' + env + '-fake' }] },
            ],
          }
        return normal(args)
      }
      expect(() => inspectReportScreenshots(read, now)).toThrow()
    },
  )
  it('兩次核對主圖、補件、近期物件和待確認項，不輸出連結、原始名稱和文件編號', () => {
    const read = fixture()
    const result = inspectReportScreenshots(read, now)
    expect(result).toMatchObject({
      documents: 1,
      objects: 4,
      original: 1,
      supplement: 1,
      referenced: 2,
      recent: 1,
      unknown: 0,
      unmatched: 2,
      unreferenced: [{ state: 'grace' }, { state: 'transaction-unverified' }],
      allowDelete: false,
    })
    for (const raw of [one, two, recent, old, 'secret-doc', 'cloud://'])
      expect(JSON.stringify(result)).not.toContain(raw)
    expect(read.mock.calls.filter(([a]) => a.includes('execute'))).toHaveLength(2)
    for (const [args] of read.mock.calls) {
      expect(args.slice(0, 2)).toEqual(['-e', env])
      expect(args).not.toEqual(expect.arrayContaining(['rm']))
      if (args.includes('objects')) expect(args).toContain(bucket)
      if (!args.includes('execute')) continue
      const commands = JSON.parse(args[args.indexOf('--command') + 1]!) as Array<{
        Command: string
      }>
      const [before, find, after] = commands.map((entry) => JSON.parse(entry.Command))
      expect(before).toEqual(after)
      expect(before.count).toBe('officer_error_reports')
      expect(find.projection).toEqual({
        _id: 1,
        screenshotFileIds: 1,
        'supplements.screenshotFileIds': 1,
      })
      expect(find.skip).toBeUndefined()
      expect(args).toEqual(expect.arrayContaining([instance, 'pgdoc_data']))
    }
  })

  it.each([{ size: 17 }, { eTag: '"changed"' }])('同名同時刻物件變更也停止 %#', (patch) => {
    const initial = makeObject(one, 2)
    const other = makeObject(two, 3)
    const first = fixture({ items: [initial, other] })
    const second = fixture({
      items: [{ ...initial, metadata: { ...initial.metadata, ...patch } }, other],
    })
    let seen = false
    expect(() =>
      inspectReportScreenshots((args) => {
        const result = seen ? second(args) : first(args)
        if (args.includes('objects')) seen = true
        return result
      }, now),
    ).toThrow(/盤點期間/)
  })
  it.each([
    { updated_at: 'bad' },
    { updated_at: '2026-02-30T00:00:00Z' },
    { metadata: null },
    { metadata: { size: 0, eTag: '"tag"' } },
  ])('已引用的物件也要確認時間及版本 %#', (patch) => {
    const items = [{ ...makeObject(one, 2), ...patch }, makeObject(two, 3)]
    expect(inspectReportScreenshots(fixture({ items }), now)).toMatchObject({
      unknown: 1,
      referenced: 2,
      missing: 0,
      allowDelete: false,
      readback: { stable: false },
    })
  })
  it('空庫需證實完整讀取，未知路徑或無日期不列為可清理', () => {
    expect(inspectReportScreenshots(fixture({ rows: [], items: [] }), now)).toMatchObject({
      objects: 0,
      documents: 0,
      unreferenced: [],
      allowDelete: false,
    })
    expect(
      inspectReportScreenshots(
        fixture({ rows: [], items: [{ name: 'xx' }, makeObject('wrong', 8), { name: one }] }),
        now,
      ),
    ).toMatchObject({ unknown: 3, unmatched: 0, allowDelete: false })
  })

  it.each([
    { isPublic: true },
    { repeat: true },
    { bad: true },
    { second: [{ ...documents[0], screenshotFileIds: [] }] },
    { rows: [{ ...documents[0], description: '不應出現' }] },
    { rows: [{ ...documents[0], supplements: [{ text: '不應讀取' }] }] },
    { rows: [{ ...documents[0], screenshotFileIds: ['cloud://another/foreign'] }] },
  ])('範圍不符、分頁故障、引用改變一律停止 %#', (opt) => {
    expect(() => inspectReportScreenshots(fixture(opt), now)).toThrow()
  })

  it('拒絕額外參數並遮蔽原始讀取錯誤', () => {
    const read = vi.fn(() => {
      throw Error('private')
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(runReportScreenshots(['--remove'], read)).toBe(2)
    expect(read).not.toHaveBeenCalled()
    expect(runReportScreenshots([], read)).toBe(2)
    expect(JSON.stringify(log.mock.calls)).not.toContain('private')
  })
})
