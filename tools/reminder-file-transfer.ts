import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { validPath } = require('../cloudfunctions/major-event-reminder/file-records.js')
const { createFileStore } = require('../cloudfunctions/major-event-reminder/file-store.js')
const { COLLECTIONS } = require('../cloudfunctions/major-event-reminder/repository.js') as {
  COLLECTIONS: Record<string, string>
}
type RecordRow = [string, Record<string, unknown>]
type Options = { namespace: string; secret: string; frozenRevision?: number }
function unpack(source: string): RecordRow[] {
  const { frozen, collections } = JSON.parse(readFileSync(source, 'utf8').replace(/^\uFEFF/, ''))
  assert(frozen === true && Object.keys(collections).length === 6)
  const rows: RecordRow[] = []
  for (const [kind, name] of Object.entries(COLLECTIONS)) {
    const list = collections[name]
    assert(Array.isArray(list))
    for (const { _id, ...value } of list) {
      assert(typeof _id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(_id))
      rows.push([kind + '/' + _id, value])
    }
  }
  return rows
}
function digest(rows: RecordRow[]) {
  const order = [...rows].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256').update(JSON.stringify(order)).digest('hex')
}
// 不接入雲端。從凍結快照在新目錄準備檔案，或把已凍結的完整下載副本轉回原本六類記錄。
export async function transfer(
  mode: 'prepare' | 'export',
  input: string,
  output: string,
  options: Options,
) {
  assert(mode === 'prepare' || mode === 'export')
  assert(/^[a-f0-9]{32}$/.test(options.namespace) && !existsSync(output))
  const dir = join(
    mode === 'prepare' ? output : input,
    'major-reminder-private',
    'v1',
    options.namespace,
  )
  function target(key: string) {
    assert(validPath(key))
    return join(dir, key)
  }
  const read = async (key: string) => {
    try {
      return readFileSync(target(key), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  // 離線回滾只讀完整凍結副本。目錄必須自零連續，允許多出一份尚未提交的預建狀態檔。
  function frozenHead() {
    const ids = (folder: string) =>
      readdirSync(join(dir, folder), { withFileTypes: true })
        .map((entry) => {
          assert(entry.isFile() && validPath(folder + '/' + entry.name))
          return Number(entry.name.split('.')[0])
        })
        .sort((a, b) => a - b)
    const versions = ids('rev'),
      signals = ids('watch')
    assert(versions.length && versions.every((n, i) => n === i))
    assert(
      signals.every((n, i) => n === i) &&
        [versions.length, versions.length + 1].includes(signals.length),
    )
    return { rev: versions.length - 1, prepared: signals.length > versions.length }
  }
  const io = {
    read,
    managed: read,
    frozenHead,
    async create(key: string, data: string) {
      assert(mode === 'prepare')
      const path = target(key)
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
      return true
    },
  }
  let origin: RecordRow[] | undefined
  if (mode === 'prepare') {
    origin = unpack(input)
    mkdirSync(output, { mode: 0o700 })
    await createFileStore(io, options).initialize(origin)
  }
  const rows: RecordRow[] = await createFileStore(io, options).exportRows()
  const sha256 = digest(rows)
  if (origin) assert(digest(origin) === sha256)
  else {
    const collections: Record<string, unknown[]> = Object.fromEntries(
      Object.values(COLLECTIONS).map((k) => [k, []]),
    )
    for (const [key, data] of rows) {
      const [name, id] = key.split('/')
      assert(name && id && COLLECTIONS[name])
      collections[COLLECTIONS[name]]!.push({ ...data, _id: id })
    }
    writeFileSync(output, JSON.stringify({ frozen: true, collections }), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
    assert(digest(unpack(output)) === sha256)
  }
  return { records: rows.length, sha256 }
}
if (process.argv[1]?.replace(/\\/g, '/').endsWith('/reminder-file-transfer.ts')) {
  const [mode, from, to] = process.argv.slice(2)
  if ((mode !== 'prepare' && mode !== 'export') || !from || !to)
    throw Error('請提供 prepare 或 export、來源和全新輸出路徑')
  const expected = process.env.MAJOR_REMINDER_FROZEN_REVISION
  if (expected !== undefined && !/^(0|[1-9][0-9]{0,14})$/.test(expected))
    throw Error('凍結版本號無效')
  transfer(mode, from, to, {
    ...(mode === 'export' && expected !== undefined ? { frozenRevision: Number(expected) } : {}),
    namespace: process.env.MAJOR_REMINDER_FILE_SET ?? '',
    secret: process.env.MAJOR_REMINDER_FILE_KEY ?? '',
  })
    .then((result) => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error('提醒轉換失敗，請保留原件，勿使用不完整的輸出')
      process.exitCode = 1
    })
}
