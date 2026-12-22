import type { CloudBaseCli, CloudBaseCommandRunner, CloudBaseUploadInput } from './cloudbase-cli'
import { CLOUDBASE_ENV_ID } from '../../miniprogram/runtime/cloudbase-config'
import { connector } from '../release/check-fleet-inventory'

import type {
  AssetReleasePlan,
  PublishedAssetManifest,
  AssetReleasePlanAsset,
  PublishedAsset,
} from './cloudbase-manifest'
type Row = Record<string, unknown>
import { createHash } from 'node:crypto'
type Asset = AssetReleasePlanAsset | PublishedAsset
const strongTag = (value: unknown): value is string =>
  typeof value === 'string' && /^"[^"\\\s]+"$/.test(value)
export function validAssetCache(cache: string) {
  const tokens = cache
    .toLowerCase()
    .split(',')
    .map((x) => x.trim())
  const ages = tokens.filter((x) => /^max-age=\d+$/.test(x))
  return (
    tokens.every((x) => x === 'public' || x === 'immutable' || x === ages[0]) &&
    tokens.includes('public') &&
    new Set(tokens).size === tokens.length &&
    ages.length === 1 &&
    Number.isSafeInteger(Number(ages[0]!.slice(8))) &&
    Number(ages[0]!.slice(8)) >= 31536000
  )
}
export async function verifyBytes(asset: Asset, expectedTag: string | undefined) {
  if (!strongTag(expectedTag)) throw Error('物件版本缺失 ' + asset.filename)
  for (let attempt = 0; attempt < 3; attempt++) {
    let bytes: Buffer | undefined
    let tag: string | null = null
    try {
      const r = await fetch(asset.publicUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      tag = r.headers.get('etag')
      const cache = r.headers.get('cache-control') ?? ''
      const length = r.headers.get('content-length')
      if (
        !r.ok ||
        r.status !== 200 ||
        !/^image\/png(?:;|$)/i.test(r.headers.get('content-type') ?? '') ||
        (cache.trim() !== '' && !validAssetCache(cache)) ||
        (length !== null && Number(length) !== asset.bytes)
      ) {
        await r.body?.cancel()
        throw Error('公開回應不符')
      }
      bytes = Buffer.from(await r.arrayBuffer())
    } catch {
      if (attempt === 2) throw Error('無法確認公開素材內容 ' + asset.filename)
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)))
    }
    if (bytes) {
      // ETag 只識別物件版本，內容仍須逐位元組計算 SHA-256。
      if (tag !== expectedTag) throw Error('公開快取與儲存物件版本不符 ' + asset.filename)
      if (
        bytes.length !== asset.bytes ||
        createHash('sha256').update(bytes).digest('hex') !== asset.sha256
      )
        throw Error('素材摘要不符 ' + asset.filename)
      return
    }
  }
}

const isObject = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const assets = 'assets'
const evidence = 'officer-error-reports'
const requiredPolicies = [
  [
    '{anon,authenticated}',
    'SELECT',
    "((bucket_id = 'assets'::text) OR ((bucket_id = 'message-board'::text) AND (name ~~ 'public/%'::text)))",
    null,
  ],
  [
    '{authenticated}',
    'SELECT',
    "((bucket_id = 'officer-error-reports'::text) AND (owner_id = auth.uid()))",
    null,
  ],
  [
    '{authenticated}',
    'INSERT',
    null,
    "((bucket_id = 'officer-error-reports'::text) AND (owner_id = auth.uid()) AND (name ~ '^[0-9]+-[0-2][.](png|jpg)$'::text))",
  ],
]
const invalid = () => new Error('無法確認新端公開素材與私有回報的存取界線，請先核對桶與策略')
function rows(data: Row, fields: string[]) {
  const { Columns: columns, Rows: values } = data
  if (
    !Array.isArray(columns) ||
    !columns.every((k) => typeof k === 'string' && k.length > 0) ||
    !Array.isArray(values) ||
    new Set(columns).size !== columns.length ||
    !fields.every((f) => columns.includes(f))
  )
    throw invalid()
  return values.map((v: unknown) => {
    const row: unknown = typeof v === 'string' ? JSON.parse(v) : v
    if (!Array.isArray(row) || row.length !== columns.length) throw invalid()
    return Object.fromEntries(columns.map((k, i) => [k, row[i]])) as Row
  })
}
function checkAccess(rules: Row, buckets: Row, policies: Row) {
  // 傳統 ACL 不能代表 PG 權限。新端僅接受一併核對過的桶與 RLS 組合，任何漂移均停止。
  if (rules.acl !== 'READONLY' || rules.rule !== null) throw invalid()
  const records = rows(buckets, ['id', 'public'])
  for (const [id, expected] of [
    [assets, true],
    [evidence, false],
  ] as const) {
    const matches = records.filter((r) => r.id === id)
    if (
      matches.length !== 1 ||
      ![expected, String(expected)].includes(matches[0]!.public as string | boolean)
    )
      throw invalid()
  }
  const list = rows(policies, [
    'schemaname',
    'tablename',
    'permissive',
    'roles',
    'cmd',
    'qual',
    'with_check',
  ])
  if (list.length !== requiredPolicies.length) throw invalid()
  for (const [roles, cmd, qual, check] of requiredPolicies) {
    if (
      !list.some(
        (r) =>
          r.schemaname === 'storage' &&
          r.tablename === 'objects' &&
          r.permissive === 'PERMISSIVE' &&
          r.roles === roles &&
          r.cmd === cmd &&
          r.qual === qual &&
          r.with_check === check,
      )
    )
      throw invalid()
  }
}
function objectKey(path: string) {
  if (
    !/^assets\/[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*\.png$/.test(path) ||
    path.includes('..')
  )
    throw Error('不在公開素材範圍')
  return path.slice(assets.length + 1)
}

export function createPgAssets(command: string, run: CloudBaseCommandRunner): CloudBaseCli {
  const env = CLOUDBASE_ENV_ID
  async function execute(...args: string[]): Promise<Row> {
    const r = await run(command, [...args, '-e', env, '--json'])
    if (r.code !== 0) throw new Error('CloudBase 命令失敗 ' + args.slice(0, 3).join(' '))
    try {
      const raw =
        args[2] === 'DescribeEnvs' ? r.stdout.replace(/^ℹ → TCB\.DescribeEnvs\r?\n/, '') : r.stdout
      const value: unknown = JSON.parse(raw)
      if (
        !isObject(value) ||
        Object.keys(value).some((key) => key !== 'data') ||
        !isObject(value.data)
      )
        throw invalid()
      return value.data
    } catch {
      throw invalid()
    }
  }
  const confirm = async () => {
    const info = await execute(
      'api',
      'tcb',
      'DescribeEnvs',
      '--body',
      JSON.stringify({ EnvId: env }),
    )
    connector(info, env)
    const target = (info.EnvList as Row[]).find((t) => t.EnvId === env)
    const list = target?.Storages
    if (
      !Array.isArray(list) ||
      list.length !== 1 ||
      !isObject(list[0]) ||
      list[0].Status !== 'NORMAL' ||
      typeof list[0].Bucket !== 'string' ||
      !new RegExp('^\\d{4}-' + env + '-\\d{10}$').test(list[0].Bucket)
    )
      throw invalid()
    checkAccess(
      await execute('storage', 'rules', 'get'),
      await execute('storage', 'buckets', 'list'),
      await execute('storage', 'policies', 'list'),
    )
    const security = rows(
      await execute(
        'db',
        'execute',
        '--sql',
        "SELECT c.relname, c.relrowsecurity FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace WHERE n.nspname = 'storage' AND c.relname IN ('objects','buckets') ORDER BY c.relname",
      ),
      ['relname', 'relrowsecurity'],
    )
    if (
      security.length !== 2 ||
      !['objects', 'buckets'].every((name) =>
        security.some(
          (r) => r.relname === name && (r.relrowsecurity === true || r.relrowsecurity === 'true'),
        ),
      )
    )
      throw invalid()
    return 'cloud://' + env + '.' + list[0].Bucket + '/'
  }
  let verified: Promise<string> | undefined
  const getBase = () => (verified ??= confirm())
  const fileIDFor = async (path: string) => {
    objectKey(path)
    return (await getBase()) + path
  }
  async function inspectAssets(plan: AssetReleasePlan | PublishedAssetManifest) {
    if (!validAssetCache(plan.cacheControl)) throw Error('快取設定需公開且至少一年')
    const base = await confirm()
    if (
      plan.cloudPathPrefix !== 'assets' ||
      plan.cdnOrigin !== 'https://' + env + '.storage.tcloudbase.com'
    )
      throw invalid()
    const files = new Map<string, number>()
    const tags = new Map<string, string>()
    const seen = new Set<string>()
    let cursor = ''
    do {
      const page = await execute(
        'storage',
        'objects',
        'list',
        '--bucket',
        assets,
        '--limit',
        '1000',
        '--sort-by',
        'name',
        '--sort-order',
        'asc',
        ...(cursor ? ['--cursor', cursor] : []),
      )
      if (
        !Array.isArray(page.folders) ||
        page.folders.length ||
        !Array.isArray(page.objects) ||
        page.objects.length > 1000 ||
        typeof page.hasNext !== 'boolean'
      )
        throw invalid()
      for (const row of page.objects) {
        if (
          !isObject(row) ||
          row.bucket_id !== assets ||
          typeof row.name !== 'string' ||
          files.has(row.name) ||
          !isObject(row.metadata) ||
          row.metadata.mimetype !== 'image/png' ||
          typeof row.metadata.size !== 'number' ||
          !Number.isSafeInteger(row.metadata.size) ||
          row.metadata.size < 1
        )
          throw invalid()
        if (!strongTag(row.metadata.eTag)) throw Error('無法確認物件版本')
        tags.set(assets + '/' + row.name, row.metadata.eTag)
        files.set(row.name, row.metadata.size)
      }
      if (!page.hasNext) break
      if (
        !page.objects.length ||
        typeof page.nextCursor !== 'string' ||
        !page.nextCursor ||
        seen.has(page.nextCursor)
      )
        throw invalid()
      seen.add(page.nextCursor)
      cursor = page.nextCursor
    } while (cursor)
    const present: Asset[] = []
    const existing = new Map<string, string>()
    for (const item of plan.assets) {
      const key = objectKey(item.cloudPath)
      if (
        item.publicUrl !== plan.cdnOrigin + '/' + item.cloudPath ||
        item.cloudPath !== 'assets/' + item.releaseId + '/' + item.filename ||
        (item.fileID !== null && item.fileID !== base + item.cloudPath)
      )
        throw invalid()
      if (!files.has(key)) {
        if (item.fileID !== null || item.releaseId !== plan.releaseId)
          throw Error('已發佈的素材缺失 ' + item.filename)
        continue
      }
      if (files.get(key) !== item.bytes) throw Error('素材大小不符 ' + item.filename)
      present.push(item)
      existing.set(item.filename, base + item.cloudPath)
    }
    const planned = new Set(plan.assets.map((a) => objectKey(a.cloudPath)))
    if ('assetRoot' in plan) {
      for (const key of files.keys())
        if (key.startsWith(plan.releaseId + '/') && !planned.has(key))
          throw Error('本次發布前綴已有計畫外的物件')
    }
    const sendMissing = async (input: CloudBaseUploadInput) => {
      const key = objectKey(input.cloudPath)
      if (
        !('assetRoot' in plan) ||
        !planned.has(key) ||
        !key.startsWith(plan.releaseId + '/') ||
        files.has(key)
      )
        throw invalid()
      // 僅使用 PG 的建立操作，絕不啟用 upsert 或 PUT。
      const reply = await execute(
        'storage',
        'objects',
        'upload',
        input.sourcePath,
        key,
        '--bucket',
        assets,
        '--content-type',
        'image/png',
        '--cache-control',
        plan.cacheControl,
      )
      if (
        typeof reply.Id !== 'string' ||
        !reply.Id.trim() ||
        reply.Key !== input.cloudPath ||
        Object.keys(reply).some((field) => field !== 'Id' && field !== 'Key')
      )
        throw Error('物件回執未確認，請重新預檢')
    }
    return {
      existing,
      present,
      tags,
      listed: files.size,
      base,
      ...('assetRoot' in plan ? { sendMissing } : {}),
    }
  }
  return {
    inspectAssets,
    async assertPublicReadAdminWrite() {
      await getBase()
    },
    fileIDFor,
    async upload() {
      throw new Error('必須先進行發布預檢')
    },
  }
}
