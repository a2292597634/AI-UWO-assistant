import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cloudProject } from './check-cloud-contracts'
import { inspectFleetIndexes, inspectFleetInventory } from './fleet-index'

type Read = (args: string[]) => unknown
const collection = 'fleet_configs'
const pageSize = 100
const projection = {
  _id: 0,
  ownerUid: 1,
  configId: 1,
  scope: 1,
  name: 1,
  normalizedName: 1,
  version: 1,
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Windows 直接啟動 npm 安裝的 CLI，避免再經命令殼層轉義 JSON，或把查詢結果帶入錯誤輸出。
export const readCli: Read = (args) => {
  let executable = 'tcb'
  if (process.platform === 'win32') {
    const prefix =
      process.env.npm_config_prefix || (process.env.APPDATA && join(process.env.APPDATA, 'npm'))
    if (!prefix) throw Error('無法定位 CloudBase CLI')
    executable = process.execPath
    args = [join(prefix, 'node_modules', '@cloudbase', 'cli', 'bin', 'tcb'), ...args]
  }
  const result = spawnSync(executable, args, {
    windowsHide: true,
    timeout: 60000,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.status !== 0 || result.error) throw Error('CloudBase 唯讀查詢失敗')
  const text = result.stdout
  const response: unknown = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  if (!object(response) || response.error || response.success === false || !object(response.data))
    throw Error('未收到有效結果')
  return response.data
}

export function connector(metadata: unknown, envId: string) {
  if (!object(metadata) || !Array.isArray(metadata.EnvList)) throw Error('無法核對環境')
  const matches = metadata.EnvList.filter((item) => object(item) && item.EnvId === envId)
  const env = matches[0]
  if (
    matches.length !== 1 ||
    env.Status !== 'NORMAL' ||
    !Array.isArray(env.Databases) ||
    env.Databases.length !== 1 ||
    !Array.isArray(env.PostgreSQL) ||
    env.PostgreSQL.length !== 1
  )
    throw Error('無法唯一定位 PG 實例')
  const [db] = env.Databases
  const [pg] = env.PostgreSQL
  if (
    !object(db) ||
    db.Status !== 'RUNNING' ||
    typeof db.InstanceId !== 'string' ||
    !/^postgres-[a-z0-9-]+$/.test(db.InstanceId) ||
    !object(pg) ||
    pg.Name !== db.InstanceId ||
    pg.DocumentExt !== true
  )
    throw Error('PG 文件連接器不符')
  return db.InstanceId
}

// PG 文件端點可能以 Extended JSON 回傳整數，普通字串不得自動轉成有效版本。
function integer(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : null
  if (!object(value) || Object.keys(value).length !== 1) return null
  const [type, data] = Object.entries(value)[0]!
  if (typeof data !== 'string' || !['$numberInt', '$numberLong', '$numberDouble'].includes(type))
    return null
  if (!(type === '$numberDouble' ? /^-?\d+(?:\.0+)?$/ : /^-?\d+$/).test(data)) return null
  const n = Number(data)
  return Number.isSafeInteger(n) ? n : null
}

export function total(rows: unknown) {
  const result = Array.isArray(rows) && rows.length === 1 ? rows[0] : null
  const value = object(result) && integer(result.ok) === 1 ? integer(result.n) : null
  if (value === null || value < 0) throw Error('未取得完整計數')
  return value
}

export function inspectLiveFleet(read: Read = readCli) {
  const { envId, appid } = cloudProject()
  const call = (...args: string[]) => read(['-e', envId, ...args, '--json'])
  const instance = connector(
    call('api', 'tcb', 'DescribeEnvs', '--body', JSON.stringify({ EnvId: envId })),
    envId,
  )
  const indexes = inspectFleetIndexes(
    call(
      'api',
      'tcb',
      'DescribeTable',
      '--body',
      JSON.stringify({ EnvId: envId, TableName: collection }),
    ),
  )
  const count = {
    TableName: collection,
    CommandType: 'COMMAND',
    Command: JSON.stringify({ count: collection, query: {} }),
  }
  const rows: unknown[] = []
  let expected: number | undefined
  let pages = 0
  let lastCount: number
  do {
    const find = {
      TableName: collection,
      CommandType: 'QUERY',
      Command: JSON.stringify({
        find: collection,
        filter: {},
        projection,
        sort: { _id: 1 },
        skip: rows.length,
        limit: pageSize,
      }),
    }
    // 新端 PG 文件連接器須同時指定實例和文檔庫。每頁核對前後筆數，不寫出明細。
    const data = call(
      'db',
      'nosql',
      'execute',
      '--instance-id',
      instance,
      '--database-name',
      'pgdoc_data',
      '--command',
      JSON.stringify([count, find, count]),
    )
    if (!object(data) || !Array.isArray(data.results) || data.results.length !== 3)
      throw Error('盤點回應不完整')
    const [before, page, after] = data.results
    const current = total(before)
    lastCount = total(after)
    expected ??= current
    if (
      current !== expected ||
      lastCount !== expected ||
      !Array.isArray(page) ||
      page.length !== Math.min(pageSize, expected - rows.length)
    )
      throw Error('盤點期間筆數改變或分頁不完整')
    for (const row of page) {
      if (
        !object(row) ||
        Object.keys(row).some(
          (key) => key === '_id' || !Object.prototype.hasOwnProperty.call(projection, key),
        )
      )
        throw Error('回應超出盤點欄位')
      rows.push({ ...row, version: integer(row.version) })
    }
    pages++
  } while (rows.length < expected)
  const inventory = inspectFleetInventory({ complete: true, total: expected, rows })
  return {
    kind: 'fleet',
    envId,
    appid,
    collection,
    capturedAt: new Date().toISOString(),
    ok: indexes.matches && inventory.canBuildScopedKey,
    readback: { pages, before: expected, after: lastCount },
    indexes,
    inventory,
  }
}

export function runLiveFleet(args: string[], read: Read = readCli) {
  if (args.length) {
    console.error('用法：npm run -s check:fleet-inventory，不接受額外參數。')
    return 2
  }
  let stage = '新端工程'
  try {
    const result = inspectLiveFleet((command) => {
      stage = command.includes('DescribeEnvs')
        ? 'DescribeEnvs 環境與 PG 連接器'
        : command.includes('DescribeTable')
          ? 'DescribeTable 索引定義'
          : 'RunCommands 計數與分頁'
      return read(command)
    })
    console.log(JSON.stringify(result, null, 2))
    return result.ok ? 0 : 1
  } catch {
    // 不列印 CLI 的原始回應、玩家資料或解析例外。
    console.error('未完成配隊盤點。請核對' + stage + '，不可按零筆處理。')
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = runLiveFleet(process.argv.slice(2))
