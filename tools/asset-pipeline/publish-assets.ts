import { verifyBytes, validAssetCache } from './pg-assets'
import { createHash, randomUUID } from 'node:crypto'
import { assertProjectPath } from '../data-pipeline/generated-output-paths'
import { execFile } from 'node:child_process'
import {
  runWithMaintenanceLock,
  pathExists,
  manifestReceipt,
  assertManifestInput,
} from '../maintenance-transaction'
import {
  closeSync,
  openSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  linkSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve, parse } from 'node:path'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import type { CloudBaseCli, CloudBaseUploadInput } from './cloudbase-cli'
import { cloudProject } from '../release/check-cloud-contracts'
import { createCloudBaseCli } from './cloudbase-cli'
import {
  assetReuseLocationFromPublishedAsset,
  finalizePublishedAssetManifest,
  loadAssetReuseLocations,
  parseCloudBasePublishConfig,
  validatePublishedAssetManifest,
  type AssetReuseLocation,
  type AssetReleasePlan,
  type PublishedAssetManifest,
} from './cloudbase-manifest'
import {
  buildAssetDependencyIndex,
  type AssetDependencyIndex,
} from '../data-pipeline/asset-dependencies'
import type { CanonicalSkill, CanonicalTradeDataset } from '../import/types'
import { loadCanonicalOfficers } from '../data-pipeline/load-officers'
import { loadSkillIconOverrides } from './source-skill-icons'
import { buildAssetReleasePlan } from './cloudbase-manifest'

export interface PublishAssetReleaseInput {
  plan: AssetReleasePlan
  cli: CloudBaseCli
  verifyAsset?: (asset: AssetReleasePlan['assets'][number]) => Promise<void>
  reusedAssets?: ReadonlyMap<string, AssetReuseLocation>
}

export const ASSET_PUBLISH_CONCURRENCY = 8

const runWithConcurrency = async <T>(
  items: readonly T[],
  worker: (item: T) => Promise<void>,
  concurrency: number,
): Promise<void> => {
  let cursor = 0
  let failure: { error: unknown } | undefined
  const runWorker = async (): Promise<void> => {
    while (!failure && cursor < items.length) {
      const index = cursor
      cursor += 1
      try {
        await worker(items[index]!)
      } catch (error) {
        failure ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()))
  if (failure) throw failure.error
}

export async function inspectPublishedAssets(manifest: PublishedAssetManifest, cli: CloudBaseCli) {
  validatePublishedAssetManifest(manifest)
  if (!cli.inspectAssets) throw Error('需使用新端 PG 物件預檢')
  const { existing, present, listed, tags } = await cli.inspectAssets(manifest)
  await runWithConcurrency(
    present,
    (item) => verifyBytes(item, tags.get(item.cloudPath)),
    ASSET_PUBLISH_CONCURRENCY,
  )
  const latest = await cli.inspectAssets(manifest)
  if (
    latest.listed !== listed ||
    present.some((item) => latest.tags.get(item.cloudPath) !== tags.get(item.cloudPath))
  )
    throw Error('盤點期間物件版本已變更')
  if (existing.size !== manifest.assets.length || present.length !== manifest.assets.length)
    throw Error('清單核對不完整')
  return {
    checkedAt: new Date().toISOString(),
    matched: existing.size,
    versionMatched: present.length,
    bodyBytes: present.reduce((n, a) => n + a.bytes, 0),
    stable: true,
    total: manifest.assets.length,
    listed,
    releaseId: manifest.releaseId,
    sha256: manifest.manifestDigest,
  }
}

export const publishAssetRelease = async ({
  plan,
  cli,
  verifyAsset,
  reusedAssets = new Map(),
}: PublishAssetReleaseInput): Promise<PublishedAssetManifest> => {
  if (cli.inspectAssets) {
    // 所有已存在的物件只查不寫，正式版本與上次中斷留下的部分版本均須核對實際內容。
    const { existing, present, base, sendMissing, tags } = await cli.inspectAssets(plan)
    const ids = Object.fromEntries(plan.assets.map((a) => [a.filename, base + a.cloudPath]))
    const manifest = finalizePublishedAssetManifest(plan, ids)
    const missing = plan.assets.filter((a) => !existing.has(a.filename))
    for (const asset of plan.assets) {
      const old = reusedAssets.get(asset.filename)
      if (old?.cloudPath === asset.cloudPath && existing.get(asset.filename) !== old.fileID)
        throw Error('已發布素材缺失或位置不符 ' + asset.filename)
    }
    await runWithConcurrency(
      present,
      (item) => verifyBytes(item, tags.get(item.cloudPath)),
      ASSET_PUBLISH_CONCURRENCY,
    )
    const confirm = async () => {
      const latest = await cli.inspectAssets!(manifest)
      if (present.some((item) => latest.tags.get(item.cloudPath) !== tags.get(item.cloudPath)))
        throw Error('發布期間物件版本已變更')
      await runWithConcurrency(
        missing,
        async (item) => {
          await verifyBytes(item, latest.tags.get(item.cloudPath))
          await verifyAsset?.(item)
        },
        ASSET_PUBLISH_CONCURRENCY,
      )
      return manifest
    }
    if (!missing.length) return confirm()
    if (!sendMissing) throw new Error('新端發布未完成預檢')
    const dir = mkdtempSync(join(tmpdir(), 'uwo-pg-assets-'))
    try {
      for (const item of missing) {
        const from = assertProjectPath(plan.assetRoot, resolve(plan.assetRoot, item.sourcePath))
        const bytes = readFileSync(from)
        if (
          item.releaseId !== plan.releaseId ||
          bytes.length !== item.bytes ||
          createHash('sha256').update(bytes).digest('hex') !== item.sha256
        )
          throw Error('待發布檔案摘要已變更 ' + item.filename)
        writeFileSync(assertProjectPath(dir, join(dir, item.filename)), bytes, { flag: 'wx' })
      }
      await runWithConcurrency(
        missing,
        async (asset) => {
          await sendMissing({
            sourcePath: join(dir, asset.filename),
            cloudPath: asset.cloudPath,
            contentType: asset.contentType,
            cacheControl: plan.cacheControl,
          })
        },
        ASSET_PUBLISH_CONCURRENCY,
      )
      return await confirm()
    } finally {
      rmSync(assertProjectPath(tmpdir(), dir), { recursive: true, force: true })
    }
  }
  await cli.assertPublicReadAdminWrite?.()
  const fileIDs: Record<string, string> = {}
  const reusedPlanAssets = plan.assets.filter((asset) => {
    const reused = reusedAssets.get(asset.filename)
    if (
      !reused ||
      reused.cloudPath !== asset.cloudPath ||
      reused.publicUrl !== asset.publicUrl ||
      reused.releaseId !== asset.releaseId
    ) {
      return false
    }
    fileIDs[asset.filename] = reused.fileID
    return true
  })
  const reusedFilenames = new Set(reusedPlanAssets.map((asset) => asset.filename))
  const assetsToUpload = plan.assets.filter((asset) => !reusedFilenames.has(asset.filename))

  if (
    assetsToUpload.length > 0 &&
    cli.uploadDirectory &&
    cli.fileIDFor &&
    cli.assertCloudPrefixAbsent
  ) {
    const stageDirectory = mkdtempSync(join(tmpdir(), 'uwo-cloudbase-assets-'))
    try {
      for (const asset of assetsToUpload) {
        copyFileSync(
          resolve(plan.assetRoot, asset.sourcePath),
          join(stageDirectory, asset.filename),
        )
      }
      const cloudPathPrefix = `${plan.cloudPathPrefix}/${plan.releaseId}`
      await cli.assertCloudPrefixAbsent(cloudPathPrefix)
      await cli.uploadDirectory({ sourceDirectory: stageDirectory, cloudPath: cloudPathPrefix })
      await runWithConcurrency(
        assetsToUpload,
        async (asset) => {
          fileIDs[asset.filename] = await cli.fileIDFor!(asset.cloudPath)
          await verifyAsset?.(asset)
        },
        ASSET_PUBLISH_CONCURRENCY,
      )
    } finally {
      rmSync(stageDirectory, { recursive: true, force: true })
    }
  } else {
    await runWithConcurrency(
      assetsToUpload,
      async (asset) => {
        const upload: CloudBaseUploadInput = {
          sourcePath: resolve(plan.assetRoot, asset.sourcePath),
          cloudPath: asset.cloudPath,
          contentType: asset.contentType,
          cacheControl: plan.cacheControl,
        }
        const result = await cli.upload(upload)
        fileIDs[asset.filename] = result.fileID
        await verifyAsset?.(asset)
      },
      ASSET_PUBLISH_CONCURRENCY,
    )
  }
  return finalizePublishedAssetManifest(plan, fileIDs)
}

const readOptional = (file: string) => {
  try {
    return readFileSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
export function assertPartialTarget(path: string) {
  const resolved = resolve(path)
  if (resolved.toLowerCase() === resolve('data/assets/cloudbase-manifest.json').toLowerCase())
    throw Error('部分發布不得覆蓋完整清單')
  assertProjectPath(parse(resolved).root, resolved)
  if (pathExists(resolved)) throw Error('部分發布目標已存在，請指定獨立新檔')
}

export async function withPublishLock(
  root: string,
  parent: string | undefined,
  task: (original?: Buffer | null) => Promise<void>,
) {
  const master = join(root, 'data/master')
  if (parent !== undefined) {
    const lock = assertProjectPath(root, join(master, '.maintenance-sync.lock'))
    if (!/^[a-f0-9-]{36}$/.test(parent) || readFileSync(lock, 'utf8') !== parent)
      throw Error('維護同步交易不符')
    const original = readOptional(
      assertProjectPath(root, join(root, 'data/assets/cloudbase-manifest.json')),
    )
    assertManifestInput(root, parent, original)
    await task(original)
    return
  }
  await runWithMaintenanceLock(root, master, () => task())
}

// 排他建立後立即取得檔案身分。寫入中斷時，只移除本次建立且未被其他程序換掉的檔案。
function withNewFile(file: string, content: Buffer | string, use: () => void) {
  const handle = openSync(file, 'wx')
  let info: ReturnType<typeof fstatSync> | undefined
  try {
    try {
      info = fstatSync(handle)
    } catch (error) {
      try {
        info = fstatSync(handle)
      } catch (second) {
        throw Object.assign(new Error('無法核實本次建立的檔案，請人工核對 ' + file), {
          cause: error,
          second,
        })
      }
      throw error
    }
    writeFileSync(handle, content)
    fsyncSync(handle)
    use()
  } finally {
    try {
      closeSync(handle)
    } finally {
      if (info && pathExists(file)) {
        const actual = lstatSync(file)
        if (actual.isFile() && actual.dev === info.dev && actual.ino === info.ino) unlinkSync(file)
      }
    }
  }
}
export const writePublishedAssetManifest = (
  path: string,
  manifest: PublishedAssetManifest,
  expected: Buffer | null = readOptional(path),
): string => {
  validatePublishedAssetManifest(manifest)
  const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n')
  const temp = path + '.' + randomUUID() + '.tmp'
  withNewFile(path + '.write.lock', randomUUID(), () => {
    withNewFile(temp, bytes, () => {
      if (!readFileSync(temp).equals(bytes)) throw Error('暫存清單寫入不完整')
      const now = readOptional(path)
      if (expected === null ? now !== null : !now?.equals(expected))
        throw Error('原清單已變更，請重新核對後再發布')
      if (expected === null) linkSync(temp, path)
      else renameSync(temp, path)
    })
  })
  return createHash('sha256').update(bytes).digest('hex')
}

export const loadPublishedAssetManifest = (path: string): PublishedAssetManifest => {
  if (!existsSync(path)) {
    throw new Error(`Published CloudBase asset manifest is missing: ${path}`)
  }
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PublishedAssetManifest
  validatePublishedAssetManifest(manifest)
  return manifest
}

export interface PublicAssetCheckResult {
  status: number
  contentType: string
  cacheControl: string
}

export type PublicAssetRequest = (url: string) => Promise<PublicAssetCheckResult>

const defaultPublicAssetRequest: PublicAssetRequest = async (url) => {
  const response = await fetch(url, { method: 'HEAD' })
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    cacheControl: response.headers.get('cache-control') ?? '',
  }
}

export const verifyPublicAsset = async (
  asset: AssetReleasePlan['assets'][number],
  request: PublicAssetRequest = defaultPublicAssetRequest,
): Promise<void> => {
  let result: PublicAssetCheckResult | undefined
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      result = await request(asset.publicUrl)
      break
    } catch (error) {
      if (attempt === 2) throw error
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
    }
  }
  if (!result)
    throw new Error(`CloudBase public URL check returned no response: ${asset.publicUrl}`)

  if (result.status !== 200)
    throw new Error(`CloudBase public URL returned HTTP ${result.status}: ${asset.publicUrl}`)
  if (!/^image\/png(?:;|$)/i.test(result.contentType)) {
    throw new Error(
      `CloudBase public URL returned ${result.contentType || 'no content type'}: ${asset.filename}`,
    )
  }
  // CloudBase's default CDN can omit Cache-Control while still serving through
  // its CDN (with X-Cache-Lookup/Age headers). Reject an explicitly shorter
  // policy, but do not reject that valid CloudBase response shape.
  if (result.cacheControl.trim() !== '' && !validAssetCache(result.cacheControl)) {
    throw new Error(
      `CloudBase public URL cache-control is shorter than one year: ${asset.filename}`,
    )
  }
}

const execFileAsync = promisify(execFile)
// Windows 直接執行已安裝的 CLI，JSON、路徑及版本欄位不交給命令殼層解釋。
export async function runCloudBaseCommand(command: string, args: readonly string[]) {
  const win = process.platform === 'win32' && (command === 'tcb' || command === 'tcb.cmd')
  const prefix =
    process.env.npm_config_prefix || (process.env.APPDATA && join(process.env.APPDATA, 'npm'))
  if (win && !prefix) throw Error('無法定位 CloudBase CLI')
  const argv = win
    ? [join(prefix!, 'node_modules', '@cloudbase', 'cli', 'bin', 'tcb'), ...args]
    : [...args]
  try {
    const result = await execFileAsync(win ? process.execPath : command, argv, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 90000,
      maxBuffer: 12 * 1024 * 1024,
    })
    return { code: 0, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    return {
      code: typeof failure.code === 'number' ? failure.code : 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? failure.message ?? String(error),
    }
  }
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

const readPublishDependencies = (assetRoot: string): AssetDependencyIndex => {
  const stagedFiles = existsSync(assetRoot)
    ? readdirSync(assetRoot).filter((filename) => filename.toLowerCase().endsWith('.png'))
    : []
  if (stagedFiles.length > 0) {
    return buildAssetDependencyIndex(
      loadCanonicalOfficers('data/master'),
      readJson<CanonicalSkill[]>('data/master/skills.json'),
      {
        assetFilenames: new Set(stagedFiles),
        skillIconOverrides: loadSkillIconOverrides(),
        trades: readJson<CanonicalTradeDataset>('data/master/trade-goods.json').tradeGoods,
      },
    )
  }
  const source = readFileSync('data/assets/asset-dependencies.json', 'utf8')
  return JSON.parse(source) as AssetDependencyIndex
}

const parsePublishLimit = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`CLOUDBASE_ASSET_LIMIT must be a positive integer: ${value}`)
  }
  return limit
}

const run = async (): Promise<void> => {
  const mode = process.argv[2]
  const manifestPath =
    process.env.CLOUDBASE_ASSET_MANIFEST_PATH ?? 'data/assets/cloudbase-manifest.json'
  if (mode === '--check') {
    const manifest = loadPublishedAssetManifest(manifestPath)
    console.log(
      `Validated CloudBase manifest ${manifest.releaseId}: ${manifest.assets.length} assets.`,
    )
    return
  }
  if (mode === '--preflight') {
    if (process.argv.length !== 3) throw Error('唯讀預檢不接受額外參數')
    const { envId } = cloudProject()
    const manifest = loadPublishedAssetManifest(manifestPath)
    console.log(
      JSON.stringify(
        await inspectPublishedAssets(
          manifest,
          createCloudBaseCli({ envId, run: runCloudBaseCommand }),
        ),
        null,
        2,
      ),
    )
    return
  }
  if (mode !== '--publish') {
    throw new Error('Usage: npm run assets:manifest:check or npm run assets:publish')
  }

  await withPublishLock(process.cwd(), process.env.UWO_MAINTENANCE_OPERATION, (original) =>
    publishFromDisk(manifestPath, original),
  )
}

async function publishFromDisk(manifestPath: string, parentInput?: Buffer | null) {
  if (
    parentInput !== undefined &&
    resolve(manifestPath) !== resolve('data/assets/cloudbase-manifest.json')
  )
    throw Error('維護交易只能寫入指定清單')
  const config = parseCloudBasePublishConfig({
    envId: process.env.CLOUDBASE_ENV_ID,
    cdnOrigin: process.env.CLOUDBASE_CDN_ORIGIN,
    contentVersion: process.env.CLOUDBASE_CONTENT_VERSION,
    cloudPathPrefix: process.env.CLOUDBASE_CLOUD_PATH_PREFIX,
    cacheControl: process.env.CLOUDBASE_CACHE_CONTROL,
    cliCommand: process.env.CLOUDBASE_CLI_COMMAND,
  })
  if (
    config.envId !== cloudProject().envId ||
    config.cloudPathPrefix !== 'assets' ||
    config.cdnOrigin !== 'https://' + config.envId + '.storage.tcloudbase.com'
  )
    throw new Error('新端發布目標與工程設定不符')
  const partial = !!process.env.CLOUDBASE_ASSET_LIMIT?.trim()
  if (partial) assertPartialTarget(manifestPath)
  const reusedAssets = new Map<string, AssetReuseLocation>()
  const original = parentInput === undefined ? readOptional(manifestPath) : parentInput
  if (partial && original !== null) throw Error('部分發布目標已存在')
  if (original !== null) {
    const currentManifest = JSON.parse(original.toString('utf8')) as PublishedAssetManifest
    validatePublishedAssetManifest(currentManifest)
    for (const asset of currentManifest.assets) {
      reusedAssets.set(asset.filename, assetReuseLocationFromPublishedAsset(asset))
    }
  }
  const reuseManifestPath =
    process.env.CLOUDBASE_ASSET_REUSE_PATH ?? 'data/assets/cloudbase-reused-skill-icons.json'
  if (existsSync(reuseManifestPath)) {
    for (const [filename, location] of loadAssetReuseLocations(reuseManifestPath)) {
      if (!reusedAssets.has(filename)) reusedAssets.set(filename, location)
    }
  }
  const assetRoot = process.env.CLOUDBASE_ASSET_ROOT ?? 'data/assets/staging'
  const plan = buildAssetReleasePlan({
    dependencies: readPublishDependencies(assetRoot),
    assetRoot,
    config,
    limit: parsePublishLimit(process.env.CLOUDBASE_ASSET_LIMIT),
    reusedAssets,
  })
  const reusedCount = plan.assets.filter((asset) => {
    const reused = reusedAssets.get(asset.filename)
    return reused?.cloudPath === asset.cloudPath && reused.publicUrl === asset.publicUrl
  }).length
  console.log(
    `Asset reuse plan: ${reusedCount} existing assets reused, ${plan.assets.length - reusedCount} assets to upload.`,
  )
  const cli = createCloudBaseCli({
    envId: config.envId,
    command: config.cliCommand,
    run: runCloudBaseCommand,
  })
  const manifest = await publishAssetRelease({
    plan,
    cli,
    verifyAsset: verifyPublicAsset,
    reusedAssets,
  })
  const digest = writePublishedAssetManifest(manifestPath, manifest, original)
  const parent = process.env.UWO_MAINTENANCE_OPERATION
  if (parent)
    writeFileSync(manifestReceipt(process.cwd(), parent), digest, { flag: 'wx', flush: true })
  console.log(
    `Published CloudBase release ${manifest.releaseId}: ${manifest.assets.length} assets.`,
  )
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/asset-pipeline/publish-assets.ts')) {
  run().catch((error) => {
    console.error('CloudBase asset operation failed:', error)
    process.exit(1)
  })
}
