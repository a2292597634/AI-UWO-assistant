import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLOUDBASE_ENV_ID } from '../../miniprogram/runtime/cloudbase-config'
import { inspectFleetIndexes, inspectFleetInventory } from './fleet-index'
import { checkOfficerReferences, localReferences } from './officer-references'

type Kind = 'references' | 'fleet'

export function readJson(file: string, digest?: string) {
  const bytes = readFileSync(file)
  if (digest !== undefined && createHash('sha256').update(bytes).digest('hex') !== digest)
    throw Error('快照檔案與讀回記錄不一致')
  return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
}

export function fingerprint(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))
    throw Error('讀回記錄缺少檔案指紋')
  return value
}

export function cloudProject(root = process.cwd()) {
  const { appid } = readJson(join(root, 'project.config.json'))
  const { envId } = readJson(join(root, 'cloudbaserc.json'))
  if (appid !== 'wxd0bc7afdc9cd334a' || envId !== CLOUDBASE_ENV_ID) throw Error('新端工程資料不符')
  return { appid, envId }
}

// 僅讀取本機輸入。兩種檢查分開執行，結果只對指定快照有效。
export function checkSnapshot(kind: Kind, dir: string, inventoryFile?: string) {
  return openSnapshot(dir).check(kind, inventoryFile)
}

// 同一份回執只讀取一次。組合核對時各檔即使在途中被替換，也須符合原回執的指紋。
export function openSnapshot(dir: string) {
  const meta = readJson(join(dir, 'readback.json'))
  return {
    meta,
    check: (kind: Kind, inventoryFile?: string) => checkContents(kind, dir, meta, inventoryFile),
  }
}

function checkContents(
  kind: Kind,
  dir: string,
  meta: Record<string, unknown>,
  inventoryFile?: string,
) {
  const { envId, appid, capturedAt } = meta
  const project = cloudProject()
  if (
    envId !== project.envId ||
    appid !== project.appid ||
    typeof capturedAt !== 'string' ||
    !Number.isFinite(Date.parse(capturedAt))
  )
    throw Error('快照與新端工程資料不符')
  const source = { kind, envId, capturedAt }
  if (kind === 'references') {
    if (inventoryFile !== undefined) throw Error('參考表核對不讀取配隊資料')
    const files = meta.functions as Record<string, { zipSha256: unknown; referenceSha256: unknown }>
    const reference = (name: string) => {
      // 部署包在讀回時校驗，本機只保存它的指紋和獨立的參考表。
      fingerprint(files?.[name]?.zipSha256)
      return readJson(join(dir, name + '.json'), fingerprint(files?.[name]?.referenceSha256))
    }
    const result = checkOfficerReferences(localReferences(), {
      maintenance: reference('officer-maintenance'),
      custom: reference('officer-custom'),
    })
    return { ...source, ok: !result.local.length && result.active.matches, ...result }
  }
  if (kind !== 'fleet' || meta.collection !== 'fleet_configs') throw Error('配隊集合不符')
  const indexes = inspectFleetIndexes(
    readJson(join(dir, 'fleet-indexes.json'), fingerprint(meta.indexesSha256)),
  )
  let inventory = null
  if (inventoryFile) {
    const input = readJson(inventoryFile)
    if (input.envId !== envId || input.collection !== meta.collection)
      throw Error('盤點資料來源不符')
    inventory = inspectFleetInventory(input)
  }
  return {
    ...source,
    ok: indexes.matches && inventory?.canBuildScopedKey === true,
    indexes,
    inventory,
  }
}

export function runCloudCheck(args: string[]) {
  const [kind, dir, inventory] = args
  if (
    !dir ||
    (kind !== 'fleet' && kind !== 'references') ||
    args.length > (kind === 'fleet' ? 3 : 2)
  ) {
    console.error(
      '用法：npm run -s check:cloud-contracts -- references 快照目錄，或 fleet 快照目錄 [盤點檔案]',
    )
    return 2
  }
  try {
    const report = checkSnapshot(kind, dir, inventory)
    console.log(JSON.stringify(report, null, 2))
    return report.ok ? 0 : 1
  } catch {
    // 不打印原始 JSON、檔案內容或可能含玩家資料的解析例外。
    console.error('無法核對。請檢查目標、完整快照、SHA-256 及輸入格式。')
    return 2
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = runCloudCheck(process.argv.slice(2))
