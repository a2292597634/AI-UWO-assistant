import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { cloudProject } from './check-cloud-contracts'
import { readCli, connector, total } from './check-fleet-inventory'

type Read = (args: string[]) => unknown
const bucket = 'officer-error-reports'
const collection = 'officer_error_reports'
const pageSize = 100
const day = 86400000
// 僅供人工分組的觀察期，沒有自動清理或刪除資格。
const graceDays = 7
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const keyPattern = /^\d+-[0-2]\.(?:png|jpg)$/
const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
function confirmBucket(data: unknown) {
  if (!isObject(data) || !Array.isArray(data.Columns) || !Array.isArray(data.Rows))
    throw Error('儲存桶清單不完整')
  const id = data.Columns.indexOf('id'),
    access = data.Columns.indexOf('public')
  const columns = data.Columns
  if (
    id === -1 ||
    access === -1 ||
    !columns.every((c) => typeof c === 'string' && !!c) ||
    new Set(columns).size !== columns.length
  )
    throw Error('儲存桶欄位無法確認')
  const rows = data.Rows.map((entry: unknown) => {
    const row: unknown = typeof entry === 'string' ? JSON.parse(entry) : entry
    if (
      !Array.isArray(row) ||
      row.length !== columns.length ||
      typeof row[id] !== 'string' ||
      !row[id]
    )
      throw Error('儲存桶資料無效')
    return row
  })
  const matches = rows.filter((row) => row[id] === bucket)
  if (matches.length !== 1 || ![false, 'false'].includes(matches[0]![access]))
    throw Error('無法確認私有回報桶')
}

function readReports(read: Read, instance: string, prefixes: string[]) {
  const original = new Set<string>(),
    supplement = new Set<string>()
  const signatures: string[] = []
  let after = ''
  let expected: number | undefined
  let pages = 0
  const count = {
    TableName: collection,
    CommandType: 'COMMAND',
    Command: JSON.stringify({ count: collection, query: {} }),
  }
  const add = (values: unknown, target: Set<string>) => {
    if (!Array.isArray(values)) throw Error('附件資料缺失')
    for (const ref of values) {
      const prefix = typeof ref === 'string' && prefixes.find((p) => ref.startsWith(p))
      if (!prefix || !keyPattern.test(ref.slice(prefix.length))) throw Error('未識別的附件參照')
      target.add(ref.slice(prefix.length))
    }
  }
  do {
    const find = {
      TableName: collection,
      CommandType: 'QUERY',
      Command: JSON.stringify({
        find: collection,
        filter: after ? { _id: { $gt: after } } : {},
        projection: { _id: 1, screenshotFileIds: 1, 'supplements.screenshotFileIds': 1 },
        sort: { _id: 1 },
        limit: pageSize,
      }),
    }
    const data = read([
      'db',
      'nosql',
      'execute',
      '--instance-id',
      instance,
      '--database-name',
      'pgdoc_data',
      '--command',
      JSON.stringify([count, find, count]),
    ])
    if (!isObject(data) || !Array.isArray(data.results) || data.results.length !== 3)
      throw Error('回報查詢不完整')
    const [before, rows, end] = data.results
    expected ??= total(before)
    if (
      total(before) !== expected ||
      total(end) !== expected ||
      !Array.isArray(rows) ||
      rows.length !== Math.min(pageSize, expected - signatures.length)
    )
      throw Error('盤點期間回報筆數不符')
    for (const row of rows) {
      if (
        !isObject(row) ||
        Object.keys(row).some((k) => !['_id', 'screenshotFileIds', 'supplements'].includes(k)) ||
        typeof row._id !== 'string' ||
        row._id <= after ||
        !Array.isArray(row.supplements)
      )
        throw Error('回報資料不完整')
      after = row._id
      add(row.screenshotFileIds, original)
      for (const item of row.supplements) {
        if (!isObject(item) || Object.keys(item).some((k) => k !== 'screenshotFileIds'))
          throw Error('補充資料不完整')
        add(item.screenshotFileIds, supplement)
      }
      signatures.push(fingerprint(row))
    }
    pages++
  } while (signatures.length < expected)
  return { original, supplement, total: expected, pages, stamp: fingerprint(signatures) }
}

function readObjects(read: Read) {
  const objects = new Map<string, { updated: unknown; tag: unknown; size: unknown }>()
  const seen = new Set<string>()
  let cursor = ''
  let pages = 0
  do {
    const info = read([
      'storage',
      'objects',
      'list',
      '--bucket',
      bucket,
      '--limit',
      String(pageSize),
      '--sort-by',
      'name',
      '--sort-order',
      'asc',
      ...(cursor ? ['--cursor', cursor] : []),
    ])
    if (
      !isObject(info) ||
      !Array.isArray(info.folders) ||
      info.folders.length !== 0 ||
      !Array.isArray(info.objects) ||
      info.objects.length > pageSize ||
      typeof info.hasNext !== 'boolean'
    )
      throw Error('物件盤點不完整')
    for (const row of info.objects) {
      if (!isObject(row) || typeof row.name !== 'string' || !row.name) throw Error('物件名稱不明')
      for (const field of ['bucket_id', 'bucketId', 'bucket', 'BucketId']) {
        if (field in row && row[field] !== bucket) throw Error('物件所屬桶不符')
      }
      const key = row.name.startsWith(bucket + '/') ? row.name.slice(bucket.length + 1) : row.name
      if (objects.has(key)) throw Error('重複物件')
      const meta = isObject(row.metadata) ? row.metadata : undefined
      objects.set(key, { updated: row.updated_at, tag: meta?.eTag, size: meta?.size })
    }
    pages++
    if (!info.hasNext) break
    if (
      typeof info.nextCursor !== 'string' ||
      !info.nextCursor ||
      seen.has(info.nextCursor) ||
      !info.objects.length
    )
      throw Error('物件分頁異常')
    cursor = info.nextCursor
    seen.add(cursor)
  } while (cursor)
  return { objects, pages, stamp: fingerprint([...objects]) }
}

// 不接受 Date.parse 自動推至下個月的日期，也不依賴本機時區。
function objectTime(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return NaN
  const date = value.slice(0, 10)
  const midnight = Date.parse(date)
  return Number.isFinite(midnight) && new Date(midnight).toISOString().startsWith(date)
    ? Date.parse(value)
    : NaN
}

export function inspectReportScreenshots(read: Read = readCli, now = Date.now()) {
  const { envId, appid } = cloudProject()
  const query: Read = (args) => read(['-e', envId, ...args, '--json'])
  const metadata = query(['api', 'tcb', 'DescribeEnvs', '--body', JSON.stringify({ EnvId: envId })])
  const instance = connector(metadata, envId)
  const target =
    isObject(metadata) && Array.isArray(metadata.EnvList)
      ? metadata.EnvList.find((item) => item.EnvId === envId)
      : null
  const storage = target?.Storages?.[0]
  if (
    !Array.isArray(target?.Storages) ||
    target.Storages.length !== 1 ||
    !isObject(storage) ||
    storage?.Status !== 'NORMAL' ||
    typeof storage.Bucket !== 'string' ||
    !new RegExp('^\\d{4}-' + envId + '-\\d{10}$').test(storage.Bucket)
  )
    throw Error('無法確認儲存環境')
  confirmBucket(query(['storage', 'buckets', 'list']))
  const prefixes = [
    'cloud://' + envId + '.' + storage.Bucket + '/' + bucket + '/',
    'cloud://' + envId + '/' + bucket + '/',
  ]
  const before = readReports(query, instance, prefixes)
  const first = readObjects(query)
  const last = readObjects(query)
  const after = readReports(query, instance, prefixes)
  if (first.stamp !== last.stamp || before.stamp !== after.stamp)
    throw Error('盤點期間物件或參照已變更')
  const references = new Set([...after.original, ...after.supplement])
  const unreferenced: { fingerprint: string; state: 'grace' | 'transaction-unverified' }[] = []
  let referenced = 0,
    unknown = 0,
    recent = 0
  for (const [key, { updated, tag, size }] of last.objects) {
    const used = references.has(key)
    if (used) referenced++
    const time = objectTime(updated)
    if (
      !keyPattern.test(key) ||
      !Number.isFinite(time) ||
      time > now ||
      typeof tag !== 'string' ||
      !/^"[^"\\\s]+"$/.test(tag) ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size <= 0
    ) {
      unknown++
      continue
    }
    if (used) continue
    const grace = now - time < graceDays * day
    if (grace) recent++
    unreferenced.push({
      fingerprint: fingerprint(key),
      state: grace ? 'grace' : 'transaction-unverified',
    })
  }
  unreferenced.sort(
    (a, b) => a.state.localeCompare(b.state) || a.fingerprint.localeCompare(b.fingerprint),
  )
  return {
    kind: 'report-screenshots',
    envId,
    appid,
    collection,
    bucket,
    capturedAt: new Date(now).toISOString(),
    documents: after.total,
    objects: last.objects.size,
    original: after.original.size,
    supplement: after.supplement.size,
    referenced,
    missing: references.size - referenced,
    unknown,
    unmatched: unreferenced.length,
    recent,
    graceDays,
    readback: {
      documentPages: [before.pages, after.pages],
      objectPages: [first.pages, last.pages],
      stable: unknown === 0,
    },
    inFlight: 'unverified',
    allowDelete: false,
    unreferenced,
  }
}

export function runReportScreenshots(args: string[], read: Read = readCli) {
  if (args.length) {
    console.error('回報截圖盤點不接受額外參數。')
    return 2
  }
  try {
    const report = inspectReportScreenshots(read)
    console.log(JSON.stringify(report, null, 2))
    return report.missing || report.unknown || report.unmatched ? 1 : 0
  } catch {
    console.error('盤點不完整，請核對新端環境、回報參照及物件分頁，不可據此清理。')
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = runReportScreenshots(process.argv.slice(2))
