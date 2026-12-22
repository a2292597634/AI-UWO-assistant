import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  cpSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { assertProjectPath, readGenerationTree } from './data-pipeline/generated-output-paths'

interface Entry {
  path: string
  backup: string
  hash: string | null
}
interface Transaction {
  readonly id: string
  manifestInstalled(digest: string): void
  observeMaster(paths: readonly string[]): void
  snapshot(paths: readonly string[]): void
  beforeFirstWrite(path: string): () => void
  verify(): void
  replace(path: string, bytes: string): void
  apply(): void
  commit(): void
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))
const relativeName = (root: string, file: string) => relative(root, file).split(sep).join('/')
// existsSync 可能將暫時讀取故障折疊成 false，不能據此推斷原件不存在。
export function pathExists(file: string) {
  try {
    lstatSync(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
const treeDigest = (entries: readonly string[][]) =>
  createHash('sha256').update(JSON.stringify(entries)).digest('hex')
function hash(root: string, file: string) {
  if (!pathExists(file)) return null
  const prefix = relativeName(root, file)
  const tree = readGenerationTree(root, file, true)
  if (!tree.size) throw new Error('原件或備份不可讀')
  return treeDigest([...tree].map(([key, value]) => [key.slice(prefix.length), value]))
}

function copy(source: string, target: string) {
  mkdirSync(dirname(target), { recursive: true })
  if (lstatSync(source).isDirectory())
    cpSync(source, target, { recursive: true, force: false, errorOnExist: true })
  else copyFileSync(source, target)
}

// 在替換原件前核對暫存副本。回復失敗時仍保留原快照及被換出的檔案，禁止用下一輪覆蓋。
function restore(root: string, recovery: string, entry: Entry, index: number) {
  const target = assertProjectPath(root, resolve(root, entry.path))
  if (hash(root, target) === entry.hash) return false
  const temp = join(recovery, 'restore-' + index)
  const backup = assertProjectPath(recovery, join(recovery, entry.backup))
  if (entry.hash !== null) {
    if (hash(recovery, backup) !== entry.hash) throw Error('快照內容不符')
    copy(backup, temp)
    if (hash(recovery, temp) !== entry.hash) throw Error('還原副本不完整')
    mkdirSync(dirname(target), { recursive: true })
  }
  const displaced = join(recovery, 'displaced-' + index)
  const displacedTarget = pathExists(target)
  if (displacedTarget) renameSync(target, displaced)
  if (entry.hash !== null) renameSync(temp, target)
  if (hash(root, target) !== entry.hash) throw Error('原件未完整還原')
  return displacedTarget
}

// 父程序完成核對後，子程序啟動到第一次讀取仍有間隔。只接受原交易計畫記錄的同一份清單。
export function assertManifestInput(root: string, operation: string, bytes: Buffer | null) {
  const path = assertProjectPath(
    root,
    join(root, 'data/master/.maintenance-sync-recovery/plan.json'),
  )
  const plan = JSON.parse(readFileSync(path, 'utf8')) as { id: string; entries: Entry[] }
  if (plan.id !== operation || !Array.isArray(plan.entries)) throw Error('維護同步計畫與交易不符')
  const rows = plan.entries.filter((entry) => entry.path === 'data/assets/cloudbase-manifest.json')
  // 檔案樹以目標本身為相對路徑起點。單一檔案對應空的相對檔名。
  const digest =
    bytes === null ? null : treeDigest([['', createHash('sha256').update(bytes).digest('hex')]])
  if (rows.length !== 1 || rows[0]!.hash !== digest) throw Error('原清單與維護快照不符，禁止發布')
}

export function manifestReceipt(root: string, operation: string) {
  if (!/^[a-f0-9-]{36}$/.test(operation)) throw new Error('維護同步交易無效')
  const recovery = assertProjectPath(root, join(root, 'data/master/.maintenance-sync-recovery'))
  return assertProjectPath(recovery, join(recovery, 'manifest-' + operation + '.sha256'))
}

export async function runWithMaintenanceLock<T>(
  root: string,
  masterDir: string,
  run: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const project = resolve(root)
  const lockPath = assertProjectPath(project, join(masterDir, '.maintenance-sync.lock'))
  const recovery = assertProjectPath(project, join(masterDir, '.maintenance-sync-recovery'))
  const id = randomUUID()
  const entries: Entry[] = []
  const staged: { target: string; temp: string; bytes: Buffer }[] = []
  const manifestPath = join(project, 'data/assets/cloudbase-manifest.json')
  const untouched = new Set<string>()
  const masters = new Map<string, string | null>()
  const replaced = new Map<string, Buffer | null>()
  let recoveryInfo: ReturnType<typeof lstatSync> | undefined
  const checkRecovery = () => {
    const info = lstatSync(assertProjectPath(project, recovery))
    if (
      !recoveryInfo ||
      !info.isDirectory() ||
      info.dev !== recoveryInfo.dev ||
      info.ino !== recoveryInfo.ino
    )
      throw Error('救援目錄已更換，禁止移除或覆寫 ' + recovery)
  }
  const checkMaster = (path: string) => {
    const file = assertProjectPath(project, path)
    const expected = replaced.get(file)
    if (
      expected === undefined
        ? hash(project, file) !== masters.get(file)
        : expected !== null && !readFileSync(file).equals(expected)
    )
      throw Error('主資料存在外部變更，請先核對 ' + file)
  }
  const errors: unknown[] = []
  let prepared = false,
    opened = false,
    committed = false
  const lock = openSync(lockPath, 'wx')
  let tagged = false
  let lockInfo: ReturnType<typeof fstatSync> | undefined
  let value: T | undefined
  try {
    try {
      lockInfo = fstatSync(lock)
    } catch (error) {
      // 描述符仍屬本次排他建立的檔案。僅補寫本次亂數供釋放前核對，原始錯誤仍須拋出。
      try {
        writeFileSync(lock, id)
        tagged = true
      } catch (secondary) {
        errors.push(secondary)
      }
      throw error
    }
    writeFileSync(lock, id)
    tagged = true
    if (pathExists(recovery)) throw Error('前次資料待復原，請先核對 ' + recovery)
    const transaction: Transaction = {
      id,
      manifestInstalled(digest) {
        if (!prepared || !masters.has(manifestPath)) throw Error('清單未備份')
        const installed = readFileSync(assertProjectPath(project, manifestPath))
        if (createHash('sha256').update(installed).digest('hex') !== digest)
          throw Error('發佈清單交接時存在外部變更')
        replaced.set(manifestPath, installed)
      },
      observeMaster(paths) {
        masters.set(manifestPath, hash(project, manifestPath))
        for (const file of paths) {
          const target = assertProjectPath(project, file)
          masters.set(target, hash(project, target))
        }
      },
      snapshot(paths) {
        mkdirSync(recovery)
        opened = true
        recoveryInfo = lstatSync(recovery)
        for (const src of new Set(
          [...paths, ...masters.keys()].map((raw) => assertProjectPath(project, raw)),
        )) {
          if (
            src === lockPath ||
            src === recovery ||
            recovery.startsWith(src + sep) ||
            src.startsWith(recovery + sep)
          )
            throw Error('回復範圍與同步控制目錄重疊')
          const entry = {
            path: relativeName(project, src),
            backup: 'original-' + entries.length,
            hash: hash(project, src),
          }
          if (entry.hash !== null) {
            const dest = join(recovery, entry.backup)
            copy(src, dest)
            if (hash(recovery, dest) !== entry.hash) throw Error('快照不完整 ' + entry.path)
          }
          entries.push(entry)
          if (masters.has(src) && masters.get(src) !== entry.hash)
            throw Error('快照期間主資料存在外部變更 ' + src)
        }
        const plan = join(recovery, 'plan.json')
        const manifest = JSON.stringify({ id, entries }, null, 2) + '\n'
        writeFileSync(plan, manifest, { flag: 'wx' })
        if (readFileSync(plan, 'utf8') !== manifest) throw new Error('回復清單寫入不完整')
        prepared = true
      },
      beforeFirstWrite(path) {
        const target = assertProjectPath(project, path)
        const entry = entries.find((item) => item.path === relativeName(project, target))
        if (!prepared || !entry || masters.has(target)) throw Error('尚未建立輸出快照')
        untouched.add(target)
        return () => {
          checkRecovery()
          if (!untouched.has(target) || hash(project, target) !== entry.hash)
            throw Error('暫存區存在外部變更，保留現有內容 ' + target)
          untouched.delete(target)
        }
      },
      replace(path, bytes) {
        const target = assertProjectPath(project, path)
        if (!prepared || !entries.some((e) => e.path === relativeName(project, target)))
          throw Error('主資料未備份')
        const temp = join(recovery, 'stage-' + staged.length)
        writeFileSync(temp, bytes, { flag: 'wx' })
        staged.push({ target, temp, bytes: Buffer.from(bytes) })
      },
      verify() {
        checkRecovery()
        for (const path of masters.keys()) checkMaster(path)
      },
      apply() {
        this.verify()
        for (const { temp, target, bytes } of staged) {
          checkMaster(target)
          renameSync(temp, assertProjectPath(project, target))
          replaced.set(target, null)
          if (!readFileSync(target).equals(bytes)) throw Error('主資料寫入後核對失敗 ' + target)
          replaced.set(target, bytes)
        }
      },
      commit() {
        committed = true
      },
    }
    value = await run(transaction)
    committed = true
  } catch (error) {
    errors.push(error)
  } finally {
    const failed: string[] = []
    let keepDisplaced = false
    if (prepared && !committed) {
      entries.forEach((entry, index) => {
        try {
          checkRecovery()
          const target = resolve(project, entry.path)
          if (untouched.has(target)) return
          if (masters.has(target)) {
            if (!replaced.has(target)) {
              if (target === manifestPath) checkMaster(target)
              return
            }
            checkMaster(target)
          }
          if (restore(project, recovery, entry, index)) {
            const ownBytes = replaced.get(target)
            if (!ownBytes || !readFileSync(join(recovery, 'displaced-' + index)).equals(ownBytes))
              keepDisplaced = true
          }
        } catch (error) {
          failed.push(entry.path)
          errors.push(new Error('回復 ' + entry.path + ' 失敗，' + errorMessage(error)))
        }
      })
    }
    if (failed.length) {
      const guide = [
        '# 維護同步復原',
        '請停止重跑並保留本目錄。對照 plan.json 的專案相對路徑、original 副本與指紋，先核對現況再逐項復原。hash 為 null 表示原本不存在。勿覆蓋後續人工更改。',
        '未完成項目',
        ...failed.map((p) => '- ' + p),
        '核實所有原件和門禁後，另存救援目錄再重試。',
      ].join('\n\n')
      try {
        checkRecovery()
        writeFileSync(join(recovery, 'RECOVERY.md'), guide + '\n', { flag: 'wx' })
      } catch (e) {
        errors.push(e)
      }
      errors.push(new Error('復原未完成，保留原件副本與清單 ' + recovery))
    } else if (opened) {
      try {
        checkRecovery()
        if (keepDisplaced) {
          // 生成工具與人工可能同時動過暫存區。還原後另存原件、清單和移出的內容，不能默認丟棄。
          const destination = assertProjectPath(
            project,
            join(project, 'artifacts/maintenance-sync', 'rollback-' + id),
          )
          mkdirSync(dirname(destination), { recursive: true })
          if (pathExists(destination))
            errors.push(Error('回退存檔已存在，保留救援目錄 ' + recovery))
          else {
            checkRecovery()
            renameSync(recovery, assertProjectPath(project, destination))
            errors.push(
              Error('回復已完成，請按 plan.json 核對另存的 displaced 副本 ' + destination),
            )
          }
        } else rmSync(assertProjectPath(project, recovery), { recursive: true, force: true })
      } catch (e) {
        errors.push(new Error('清理同步目錄失敗 ' + recovery + '，' + errorMessage(e)))
      }
    }
    try {
      closeSync(lock)
    } catch (e) {
      errors.push(e)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const info = lstatSync(lockPath)
        if (
          info.isSymbolicLink() ||
          !info.isFile() ||
          (lockInfo && (info.dev !== lockInfo.dev || info.ino !== lockInfo.ino)) ||
          (tagged ? readFileSync(lockPath, 'utf8') !== id : !lockInfo)
        ) {
          errors.push(Error('同步鎖已更換，保留現有鎖 ' + lockPath))
          break
        }
        unlinkSync(lockPath)
        break
      } catch (e) {
        errors.push(e)
        if (attempt === 1) errors.push(Error('請人工核對鎖與執行程序，禁止依時間刪除 ' + lockPath))
      }
    }
  }
  if (errors.length > 1)
    throw Object.assign(new Error(errors.map(errorMessage).join(' / ')), {
      cause: errors[0],
      errors,
    })
  if (errors.length) throw errors[0]
  return value as T
}
