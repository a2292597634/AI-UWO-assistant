import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildDeployPackages } from '../message-board/build-deploy-packages'
import { assertSafeInputPath, readInputTree } from '../workflow/read-inputs'
import {
  analyzeMiniProgramPackage,
  DEFAULT_MAX_MAIN_PACKAGE_BYTES,
  PACKAGE_SIZE_SAFETY_MARGIN_BYTES,
  readMiniProgramConfig,
} from '../quality/check-miniprogram-package-size'
import { cloudProject, openSnapshot, fingerprint, readJson } from './check-cloud-contracts'

// 只核對倉庫管理的函數。沒有對應來源的歷史探針不屬於發布包。
const names = [
  'coupon-redemption',
  'fleet-config',
  'game-announcement-subscriptions',
  'game-announcements',
  'game-announcements-sync',
  'major-event-reminder',
  'major-event-reminder-worker',
  'message-board',
  'message-board-events',
  'officer-custom',
  'officer-maintenance',
]
interface Entry {
  name: string
  path: string
  sha256: string
}
type Budget = {
  estimatedMainPackageBytes: number
  safetyMarginBytes: number
  disallowedMedia: string[]
  compilation: { minified: boolean }
}
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const git = (root: string, ...args: string[]) =>
  execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 4 * 1024 * 1024,
  })

function checked(files: Entry[]) {
  if (!Array.isArray(files)) throw Error('缺少受控檔案清單')
  const map = new Map<string, string>()
  const seen = new Set<string>()
  for (const row of files) {
    const { name, path, sha256 } = row
    if (
      !names.includes(name) ||
      typeof path !== 'string' ||
      path
        .split('/')
        .some(
          (p) =>
            !/^[-A-Za-z0-9_][.A-Za-z0-9_-]*$/.test(p) ||
            p.endsWith('.') ||
            p.toLowerCase() === 'node_modules',
        )
    )
      throw Error('不明函數或無效路徑')
    const key = name + '/' + path
    if (seen.has(key.toLowerCase())) throw Error('重複路徑')
    seen.add(key.toLowerCase())
    map.set(key, fingerprint(sha256))
  }
  return map
}
export function compareFiles(local: Entry[], online: Entry[]) {
  const candidate = checked(local),
    deployed = checked(online)
  const changed: string[] = [],
    localOnly: string[] = [],
    onlineOnly: string[] = []
  let unchanged = 0
  for (const path of [...new Set([...candidate.keys(), ...deployed.keys()])].sort()) {
    if (!candidate.has(path)) onlineOnly.push(path)
    else if (!deployed.has(path)) localOnly.push(path)
    else if (candidate.get(path) !== deployed.get(path)) changed.push(path)
    else unchanged++
  }
  return {
    matches: !changed.length && !localOnly.length && !onlineOnly.length,
    unchanged,
    changed,
    localOnly,
    onlineOnly,
    local: candidate.size,
    online: deployed.size,
  }
}

function trackedSources() {
  // 與 Git 管理範圍一致，另納入未忽略的新檔案。略過本機的套件依賴和私有設定。
  return git(
    process.cwd(),
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'cloudfunctions/',
  )
    .split('\0')
    .filter(Boolean)
}

export function localDeploymentFiles(list: readonly string[]) {
  const root = process.cwd()
  const files: Entry[] = []
  for (const file of list) {
    const [dir, name, ...rest] = file.split('/')
    const path = rest.join('/')
    if (
      dir !== 'cloudfunctions' ||
      !name ||
      !names.includes(name) ||
      !/^(?:[\w-]+\/)*[\w.-]+\.(?:js|json)$/.test(path)
    )
      throw Error('函數範圍有變，請先核對')
    const source = assertSafeInputPath(root, file)
    if (name === 'message-board' || name === 'message-board-events') {
      if (
        ['entry.js', 'package.json'].includes(path) ||
        (name === 'message-board' &&
          (path === 'game-servers.json' || /^core\/[\w-]+\.js$/.test(path)))
      )
        continue
      throw Error('舊版留言包有未核對的來源')
    }
    files.push({ name, path, sha256: digest(readFileSync(source)) })
  }
  // 留言包的共用核心和入口由原打包器產生，不能直接比較來源路徑。
  const temp = mkdtempSync(join(tmpdir(), 'uwo-release-diff-'))
  try {
    const outputRoot = join(temp, 'packages')
    const built = buildDeployPackages({ sourceRoot: root, outputRoot })
    for (const { name } of built.packages)
      for (const [file, sha256] of readInputTree(outputRoot, name)) {
        if (sha256 !== 'directory') files.push({ name, path: file.slice(name.length + 1), sha256 })
      }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return files
}

export function inspectRelease(dir: string, local: Entry[]) {
  const { meta, check } = openSnapshot(dir)
  if (meta.kind !== 'release') throw Error('需要同一批讀回的完整快照')
  const receipt = meta.functions as Record<string, { zipSha256: string; referenceSha256?: string }>
  if (Object.keys(receipt).length !== names.length) throw Error('函數數量不符')
  const files = readJson(
    join(dir, 'function-files.json'),
    fingerprint(meta.functionFilesSha256),
  ) as unknown as Entry[]
  const online = checked(files),
    candidate = checked(local)
  for (const name of names) {
    fingerprint(receipt[name]?.zipSha256)
    for (const key of ['index.js', 'package.json'])
      if (!online.has(name + '/' + key) || !candidate.has(name + '/' + key))
        throw Error('缺少函數必要檔案')
    if (name === 'officer-maintenance' || name === 'officer-custom') {
      if (online.get(name + '/reference-data.json') !== fingerprint(receipt[name]?.referenceSha256))
        throw Error('部署包與參考表不一致')
    }
  }
  const refs = check('references'),
    fleet = check('fleet')
  if (!('active' in refs) || !('indexes' in fleet)) throw Error('缺少參考表或索引')
  const comparison = compareFiles(local, files)
  const { local: localRefs, expected, active, legacy } = refs
  // 這是差異檢查，不讀真實配隊，不判定遷移就緒。
  return {
    matches: comparison.matches && refs.ok && legacy.matches && fleet.indexes.matches,
    capturedAt: refs.capturedAt,
    functions: names.length,
    files: comparison,
    localFilesSha256: digest(
      JSON.stringify([...candidate].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    ),
    onlineFilesSha256: meta.functionFilesSha256,
    references: { expected, local: localRefs, active, legacy },
    indexes: fleet.indexes,
    inventory: 'not-read',
  }
}
export function compareBudget(before: Budget, after: Budget) {
  if (
    before.compilation.minified !== after.compilation.minified ||
    [before, after].some(
      (r) =>
        r.safetyMarginBytes !== PACKAGE_SIZE_SAFETY_MARGIN_BYTES ||
        !Number.isSafeInteger(r.estimatedMainPackageBytes),
    )
  )
    throw Error('工程估算口徑不符')
  const limitBytes = Math.floor(DEFAULT_MAX_MAIN_PACKAGE_BYTES)
  const headroomBytes = limitBytes - after.estimatedMainPackageBytes
  return {
    withinBudget: headroomBytes >= 0 && !after.disallowedMedia.length,
    limitBytes,
    headroomBytes,
    deltaBytes: after.estimatedMainPackageBytes - before.estimatedMainPackageBytes,
    beforeBytes: before.estimatedMainPackageBytes,
    afterBytes: after.estimatedMainPackageBytes,
    marginBytes: after.safetyMarginBytes,
    minified: after.compilation.minified,
    disallowedMedia: after.disallowedMedia,
  }
}

const packageInputs = ['miniprogram', 'project.config.json', 'cloudbaserc.json', 'tsconfig.json']
export function packageInputsHash(root: string) {
  return digest(
    JSON.stringify(
      [...packageInputs, 'project.private.config.json'].flatMap((p) => [
        ...readInputTree(root, p, p !== 'project.private.config.json'),
      ]),
    ),
  )
}
function packageAt(root: string, expected?: string) {
  const head = () => git(root, 'rev-parse', 'HEAD').trim()
  const commit = head()
  if (git(root, 'rev-parse', '--show-prefix').trim() || (expected && expected !== commit))
    throw Error('基線目錄或提交不符')
  const verify = () => {
    if (
      expected &&
      git(
        root,
        'status',
        '--porcelain=v1',
        '--ignored=matching',
        '--untracked-files=all',
        '--',
        ...packageInputs,
      )
    )
      throw Error('基線的程式或設定尚有修改')
    return packageInputsHash(root)
  }
  const sha256 = verify()
  cloudProject(root)
  const config = readMiniProgramConfig(root)
  if (config.miniprogramRoot !== 'miniprogram') throw Error('請使用新端工程')
  const stats = analyzeMiniProgramPackage({ projectRoot: root, ...config })
  if (head() !== commit || sha256 !== verify()) throw Error('估算期間候選已改變')
  return { stats, commit, sha256 }
}

export function runReleaseDrift(args: string[]) {
  const [dir, baseRoot, base] = args
  if (args.length !== 3 || !dir || !baseRoot || !base || !/^[\da-f]{40}$/.test(base)) {
    console.error(
      '用法：npm run -s check:release-drift -- 發版快照目錄 乾淨基線工程目錄 完整基線提交',
    )
    return 2
  }
  try {
    const before = packageAt(resolve(baseRoot), base)
    const after = packageAt(process.cwd())
    const budget = compareBudget(before.stats, after.stats)
    const cloud = inspectRelease(dir, localDeploymentFiles(trackedSources()))
    const matches = budget.withinBudget && cloud.matches
    console.log(
      JSON.stringify(
        {
          matches,
          base,
          head: after.commit,
          basePackageInputs: before.sha256,
          localPackageInputs: after.sha256,
          budget,
          cloud,
        },
        null,
        2,
      ),
    )
    return matches ? 0 : 1
  } catch {
    console.error('無法判定差異，請核對新端工程、基線提交、編譯條件及快照的來源與完整性。')
    return 2
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = runReleaseDrift(process.argv.slice(2))
