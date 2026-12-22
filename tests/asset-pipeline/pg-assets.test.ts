import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { runWithMaintenanceLock } from '../../tools/maintenance-transaction'
import { join } from 'node:path'
import {
  buildAssetReleasePlan,
  finalizePublishedAssetManifest,
} from '../../tools/asset-pipeline/cloudbase-manifest'
import {
  inspectPublishedAssets,
  assertPartialTarget,
  withPublishLock,
  publishAssetRelease,
  writePublishedAssetManifest,
} from '../../tools/asset-pipeline/publish-assets'
import { createCloudBaseCli } from '../../tools/asset-pipeline/cloudbase-cli'

const disk = vi.hoisted(() => ({ at: 0, stat: 0 }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    fstatSync: (fd: number) => {
      if (disk.stat > 0 && --disk.stat === 0) throw Error('讀取控制碼失敗')
      return fs.fstatSync(fd)
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (disk.at > 0 && --disk.at === 0) {
        fs.writeFileSync(args[0], '', args[2])
        throw Error('空間不足')
      }
      return fs.writeFileSync(...args)
    },
  }
})
afterEach(() => {
  disk.at = 0
  disk.stat = 0
})
const env = 'uwo-staging-d4guwh8hyd3932655'
const cos = '7577-' + env + '-1540784995'
const bucket = 'assets'
const shot = 'officer-error-reports'
// 新端 CLI 3.7.0 唯讀回包，僅保留欄位形態。移除請求號、擁有者及不相關內容。
const rules = { acl: 'READONLY', rule: null }
const environment = {
  EnvList: [
    {
      EnvId: env,
      Status: 'NORMAL',
      Storages: [{ Status: 'NORMAL', Bucket: cos }],
      Databases: [{ Status: 'RUNNING', InstanceId: 'postgres-test' }],
      PostgreSQL: [{ Name: 'postgres-test', DocumentExt: true }],
    },
  ],
}
const table = (Columns: string[], rows: (string | null)[][]) => ({
  Columns,
  Rows: rows.map((r) => JSON.stringify(r)),
})
const buckets = table(
  [
    'id',
    'name',
    'public',
    'file_size_limit',
    'allowed_mime_types',
    'owner_id',
    'created_at',
    'updated_at',
  ],
  [
    [bucket, bucket, 'true', null, null, null, 'at', 'at'],
    [shot, shot, 'false', null, null, null, 'at', 'at'],
  ],
)
const publicRead =
  "((bucket_id = 'assets'::text) OR ((bucket_id = 'message-board'::text) AND (name ~~ 'public/%'::text)))"
const ownerRead = "((bucket_id = 'officer-error-reports'::text) AND (owner_id = auth.uid()))"
const ownerInsert =
  "((bucket_id = 'officer-error-reports'::text) AND (owner_id = auth.uid()) AND (name ~ '^[0-9]+-[0-2][.](png|jpg)$'::text))"
const policyRows = [
  ['storage', 'objects', 'read', 'PERMISSIVE', '{anon,authenticated}', 'SELECT', publicRead, null],
  ['storage', 'objects', 'private', 'PERMISSIVE', '{authenticated}', 'SELECT', ownerRead, null],
  ['storage', 'objects', 'insert', 'PERMISSIVE', '{authenticated}', 'INSERT', null, ownerInsert],
]
const columns = [
  'schemaname',
  'tablename',
  'policyname',
  'permissive',
  'roles',
  'cmd',
  'qual',
  'with_check',
]
const responses = () => ({
  rules: structuredClone(rules),
  db: table(
    ['relname', 'relrowsecurity'],
    [
      ['buckets', 'true'],
      ['objects', 'true'],
    ],
  ),
  DescribeEnvs: structuredClone(environment),
  buckets: structuredClone(buckets),
  policies: table(columns, policyRows),
})
const result = (data: unknown) => ({ code: 0, stdout: JSON.stringify({ data }), stderr: '' })
const fixture = (source: Record<string, unknown> = responses()) => {
  const run = vi.fn(async (_cmd: string, args: readonly string[]) => {
    const arg = args.find((k) => Object.prototype.hasOwnProperty.call(source, k))
    if (!arg || !args.includes(env) || !args.includes('--json')) throw Error('不應發出其他命令')
    const reply = result(source[arg])
    if (arg === 'DescribeEnvs') reply.stdout = 'ℹ → TCB.DescribeEnvs\n' + reply.stdout
    return reply
  })
  return { run, cli: createCloudBaseCli({ envId: env, run }) }
}
afterEach(() => vi.unstubAllGlobals())
describe('PG 公開素材發布邊界', () => {
  it.each(['objects', 'buckets'])(
    '權限規則仍存在但 %s 已停止行權限時不能放行',
    async (tableName) => {
      const values = responses()
      values.db.Rows = values.db.Rows.map((line) =>
        line.includes(tableName) ? line.replace('true', 'false') : line,
      )
      const { cli, run } = fixture(values)
      await expect(cli.assertPublicReadAdminWrite!()).rejects.toThrow(/存取/)
      const sql = run.mock.calls.flatMap(([, args]) =>
        args.filter((arg) => arg.startsWith('SELECT ')),
      )
      expect(sql).toHaveLength(1)
      expect(sql[0]).toContain('relrowsecurity')
      expect(sql[0]).not.toMatch(/;|\bUPDATE|\bDROP|\bALTER/)
    },
  )
  it('在已確認的新端同時核對公開桶、私有截圖及物件讀寫策略，再組裝 fileID', async () => {
    const { run, cli } = fixture()
    await cli.assertPublicReadAdminWrite!()
    expect(await cli.fileIDFor!('assets/release-1/image.png')).toBe(
      'cloud://' + env + '.' + cos + '/assets/release-1/image.png',
    )
    expect(run.mock.calls.some(([, args]) => args.includes('policies'))).toBe(true)
    expect(run.mock.calls.every(([, args]) => !args.includes('upload'))).toBe(true)
    await expect(cli.fileIDFor!('officer-error-reports/9-1.png')).rejects.toThrow()
  })
  it.each([
    '桶公開',
    '物件公開',
    '私有寫入放寬',
    '越權政策',
    '重複欄位',
    '執行個體不符',
    '未知規則',
    '舊式ACL單獨通過',
  ])('遇到%s直接拒絕，不能退回傳統模式', async (fault) => {
    const params = responses()
    if (fault === '桶公開')
      params.buckets.Rows[1] = params.buckets.Rows[1]!.replace('false', 'true')
    if (fault === '物件公開')
      params.policies.Rows[1] = params.policies.Rows[1]!.replace(ownerRead, 'true')
    if (fault === '私有寫入放寬') params.policies.Rows.pop()
    if (fault === '越權政策')
      params.policies.Rows.push(
        JSON.stringify([
          'storage',
          'objects',
          'open',
          'PERMISSIVE',
          '{anon}',
          'ALL',
          'true',
          'true',
        ]),
      )
    if (fault === '重複欄位') params.buckets.Columns.push('public')
    if (fault === '執行個體不符') params.DescribeEnvs.EnvList[0]!.PostgreSQL[0]!.Name = 'other'
    if (fault === '未知規則') params.rules.acl = 'CUSTOM'
    if (fault === '舊式ACL單獨通過') params.rules.acl = 'ADMINWRITE'
    const { cli, run } = fixture(params)
    await expect(cli.assertPublicReadAdminWrite!()).rejects.toThrow()
    expect(run.mock.calls.every(([, args]) => !args.includes('upload'))).toBe(true)
  })
})
const tag = (bytes: Buffer) => '"object-' + bytes[bytes.length - 1] + '"'
const png = (n: number) => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, n])
const tempRoots: string[] = []
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function release() {
  const root = mkdtempSync(join(tmpdir(), 'uwo-pg-assets-'))
  tempRoots.push(root)
  const names = ['a.png', 'b.png', 'c.png']
  names.forEach((name, i) => writeFileSync(join(root, name), png(i)))
  const plan = buildAssetReleasePlan({
    assetRoot: root,
    dependencies: {
      roots: [{ root: 'subpkg-assets-1', name: 'A', officerIds: [], files: names }],
      pathToRoot: {},
      skillIcons: {},
      officerPortraits: {},
      officerCatalogRoots: {},
      officerDetailRoots: {},
      tradeIcons: {},
    },
    config: {
      envId: env,
      cdnOrigin: 'https://' + env + '.storage.tcloudbase.com',
      contentVersion: 'demo',
      cloudPathPrefix: bucket,
      cacheControl: 'public, max-age=31536000, immutable',
      cliCommand: 'tcb',
    },
  })
  const remote = new Map<string, Buffer>()
  const calls: string[][] = []
  const uploads: string[] = []
  let fail = '',
    broken = ''
  const run = vi.fn(async (cmd: string, args: readonly string[]) => {
    calls.push([...args])
    if (!args.includes('objects')) return fixture().run(cmd, args)
    expect(args).toContain(env)
    expect(args).toContain('--json')
    expect(args[args.indexOf('--bucket') + 1]).toBe(bucket)
    if (args.includes('list')) {
      const keys = [...remote.keys()].sort()
      const pos = args.indexOf('--cursor')
      const i = pos === -1 ? 0 : Number(args[pos + 1])
      const objects = keys.slice(i, i + 1).map((key) => ({
        name: key,
        bucket_id: bucket,
        metadata: {
          mimetype: 'image/png',
          size: remote.get(key)!.length,
          eTag: tag(remote.get(key)!),
        },
      }))
      return result({
        folders: [],
        objects,
        hasNext: i + 1 < keys.length,
        nextCursor: i + 1 < keys.length ? String(i + 1) : undefined,
      })
    }
    if (args.includes('upload')) {
      const key = args[4]!
      expect(args.includes('--upsert') || args.includes('--use-put')).toBe(false)
      expect(args).toContain('--content-type')
      expect(args).toContain('--cache-control')
      expect(remote.has(key)).toBe(false)
      uploads.push(key)
      if (fail === 'before-' + key) throw Error('未到達')
      remote.set(key, readFileSync(args[3]!))
      if (fail === 'after-' + key) throw Error('回執遺失')
      return result({ Id: 'id', Key: 'assets/' + key })
    }
    throw Error('非預期命令')
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = url.slice((plan.cdnOrigin + '/assets/').length)
      const body = remote.get(key)
      return new Response(body && new Uint8Array(body), {
        status: !body || broken === key ? 404 : 200,
        headers: {
          'content-type': 'image/png',
          'cache-control': plan.cacheControl,
          etag: body ? tag(body) : 'missing',
        },
      })
    }),
  )
  const keys = names.map((name) => plan.releaseId + '/' + name)
  const cli = createCloudBaseCli({ envId: env, run })
  return {
    plan,
    remote,
    calls,
    uploads,
    keys,
    run,
    cli,
    stop: (key: string) => {
      fail = key
    },
    hide: (key: string) => {
      broken = key
    },
  }
}
describe('PG 物件核對與續傳', () => {
  it.each([true, false])('最終核對拒絕同批新增物件且保留其他批次 %s', async (current) => {
    const { plan, remote, keys, uploads, run } = release()
    keys.forEach((key, i) => remote.set(key, png(i)))
    let rounds = 0
    const cli = createCloudBaseCli({
      envId: env,
      run: async (cmd, args) => {
        if (
          args.includes('objects') &&
          args.includes('list') &&
          !args.includes('--cursor') &&
          ++rounds === 2
        )
          remote.set((current ? plan.releaseId : 'historic') + '/other.png', png(8))
        return run(cmd, args)
      },
    })
    const task = publishAssetRelease({ plan, cli })
    if (current) await expect(task).rejects.toThrow(/計畫外/)
    else await expect(task).resolves.toMatchObject({ releaseId: plan.releaseId })
    expect(rounds).toBe(2)
    expect(uploads).toEqual([])
  })

  it.each([1, 2, 3, 4])('第 %i 種磁碟異常，原清單保留且僅清理本次建立的鎖或暫存檔', (n) => {
    const { plan } = release()
    const file = join(plan.assetRoot, 'manifest.json')
    writeFileSync(file, '原件')
    const before = readdirSync(plan.assetRoot)
    const published = finalizePublishedAssetManifest(
      plan,
      Object.fromEntries(
        plan.assets.map((a) => [a.filename, 'cloud://' + env + '.' + cos + '/' + a.cloudPath]),
      ),
    )
    if (n < 3) disk.at = n
    else disk.stat = n - 2
    expect(() => writePublishedAssetManifest(file, published)).toThrow(
      n < 3 ? '空間不足' : '讀取控制碼失敗',
    )
    expect(readdirSync(plan.assetRoot)).toEqual(before)
    expect(readFileSync(file, 'utf8')).toBe('原件')
    writePublishedAssetManifest(file, published)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(published)
  })

  it('舊快取與清單內容相符但來源物件已更換時不可放行', async () => {
    const { cli, plan, remote, keys, uploads } = release()
    remote.set(keys[0]!, png(9))
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array(png(0)), {
            headers: { 'content-type': 'image/png', etag: tag(png(0)), age: '1200' },
          }),
      ),
    )
    await expect(publishAssetRelease({ plan, cli })).rejects.toThrow(/物件版本/)
    expect(uploads).toHaveLength(0)
  })
  it.each([
    'public, max-age=60',
    'public, immutable, s-max-age=99999999',
    'no-store, max-age=31536000',
    'public, max-age=31536000, max-age=4',
    '',
  ])('快取設定不合規時禁止先寫入再報錯 %s', async (cache) => {
    const { cli, plan, uploads } = release()
    plan.cacheControl = cache
    await expect(publishAssetRelease({ plan, cli })).rejects.toThrow(/快取/)
    expect(uploads).toEqual([])
  })
  it.each(['空編號', '內部失敗', '外層失敗'])('矛盾的物件回執不產生清單 %s', async (mode) => {
    const { plan, run } = release()
    const cli = createCloudBaseCli({
      envId: env,
      run: async (cmd, args) => {
        const normal = await run(cmd, args)
        if (!args.includes('upload')) return normal
        const envelope = JSON.parse(normal.stdout)
        if (mode === '空編號') envelope.data.Id = '   '
        if (mode === '內部失敗') envelope.data.error = 'failed'
        if (mode === '外層失敗') envelope.code = 'failed'
        return { ...normal, stdout: JSON.stringify(envelope) }
      },
    })
    await expect(publishAssetRelease({ plan, cli })).rejects.toThrow()
  })
  it('部分發布只能寫獨立新檔，大小寫別名或既有檔案都不許覆蓋', () => {
    const { plan } = release()
    expect(() => assertPartialTarget('data/assets/CLOUDBASE-MANIFEST.JSON')).toThrow(
      /完整清單|已存在/,
    )
    const other = join(plan.assetRoot, 'summary.json')
    expect(() => assertPartialTarget(other)).not.toThrow()
    writeFileSync(other, '舊清單')
    expect(() => assertPartialTarget(other)).toThrow(/已存在/)
    expect(readFileSync(other, 'utf8')).toBe('舊清單')
  })

  it.each(['換成別份', '原本缺少', '原件移走', '未變更', '仍缺少'])(
    '父程序已核對而子程序尚未開啟，清單%s 時僅允許同一份原件進入',
    async (mode) => {
      const { plan } = release()
      const { mkdirSync } = await import('node:fs')
      const master = join(plan.assetRoot, 'data/master')
      const assets = join(plan.assetRoot, 'data/assets')
      mkdirSync(master, { recursive: true })
      mkdirSync(assets, { recursive: true })
      const file = join(assets, 'cloudbase-manifest.json')
      if (mode !== '原本缺少' && mode !== '仍缺少') writeFileSync(file, 'A')
      const run = vi.fn(async (_input?: Buffer | null) => {})
      await runWithMaintenanceLock(plan.assetRoot, master, async (tx) => {
        tx.observeMaster([])
        tx.snapshot([])
        tx.verify()
        if (mode === '換成別份' || mode === '原本缺少') writeFileSync(file, 'B')
        if (mode === '原件移走') rmSync(file)
        const child = withPublishLock(plan.assetRoot, tx.id, run)
        if (mode === '未變更' || mode === '仍缺少') {
          await child
          expect(run).toHaveBeenCalledExactlyOnceWith(mode === '未變更' ? Buffer.from('A') : null)
        } else {
          await expect(child).rejects.toThrow(/清單/)
          expect(run).not.toHaveBeenCalled()
          if (mode !== '原件移走') expect(readFileSync(file, 'utf8')).toBe('B')
        }
      })
    },
  )

  it('發布與維護同步使用同一把鎖，僅已有相同交易編號的子命令可進入', async () => {
    const { plan } = release()
    const { mkdirSync } = await import('node:fs')
    const master = join(plan.assetRoot, 'data/master')
    mkdirSync(master, { recursive: true })
    const run = vi.fn(async () => {})
    await runWithMaintenanceLock(plan.assetRoot, master, async (tx) => {
      tx.observeMaster([])
      tx.snapshot([])
      await expect(withPublishLock(plan.assetRoot, undefined, run)).rejects.toThrow()
      await expect(withPublishLock(plan.assetRoot, 'wrong', run)).rejects.toThrow()
      expect(run).not.toHaveBeenCalled()
      const id = readFileSync(join(master, '.maintenance-sync.lock'), 'utf8')
      await withPublishLock(plan.assetRoot, id, run)
      expect(run).toHaveBeenCalledOnce()
    })
    await withPublishLock(plan.assetRoot, undefined, run)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('清單寫入鎖被占用時不覆蓋其他發布者的原件', () => {
    const { plan } = release()
    const file = join(plan.assetRoot, 'manifest.json')
    const published = finalizePublishedAssetManifest(
      plan,
      Object.fromEntries(
        plan.assets.map((a) => [a.filename, 'cloud://' + env + '.' + cos + '/' + a.cloudPath]),
      ),
    )
    writeFileSync(file, 'old')
    writeFileSync(file + '.write.lock', 'another')
    expect(() => writePublishedAssetManifest(file, published)).toThrow()
    expect(readFileSync(file, 'utf8')).toBe('old')
    expect(readFileSync(file + '.write.lock', 'utf8')).toBe('another')
  })
  it('同一批既有前綴不容許補回已被移除的舊檔或使用非公開前綴', async () => {
    const { cli, uploads, plan } = release()
    const a = plan.assets[0]!
    const reusedAssets = new Map([
      [a.filename, { ...a, fileID: 'cloud://' + env + '.' + cos + '/' + a.cloudPath }],
    ])
    await expect(publishAssetRelease({ plan, cli, reusedAssets })).rejects.toThrow(/缺失/)
    const invalid = { ...plan, cloudPathPrefix: shot }
    await expect(publishAssetRelease({ plan: invalid, cli })).rejects.toThrow()
    expect(uploads).toHaveLength(0)
  })
  it('收不到上傳回執時須等待在途工作收束，不在收尾期間追加工作', async () => {
    const { plan } = release()
    let count = 0,
      finished = 0
    const work = publishAssetRelease({
      plan,
      cli: {
        upload: async (input) => {
          count++
          if (count === 1) throw Error('中止')
          await new Promise((resolve) => setTimeout(resolve, 30))
          finished++
          return { fileID: input.cloudPath }
        },
      },
    })
    await expect(work).rejects.toThrow('中止')
    expect(finished).toBe(count - 1)
  })
  it('發佈者讀取清單之後若已有其他人更新，拒絕回寫並保留較新清單', async () => {
    const { plan } = release()
    const path = join(plan.assetRoot, 'manifest.json')
    const published = finalizePublishedAssetManifest(
      plan,
      Object.fromEntries(
        plan.assets.map((a) => [a.filename, 'cloud://' + env + '.' + cos + '/' + a.cloudPath]),
      ),
    )
    writeFileSync(path, '更新後的原件')
    expect(() => writePublishedAssetManifest(path, published, Buffer.from('舊清單'))).toThrow(
      /變更/,
    )
    expect(readFileSync(path, 'utf8')).toBe('更新後的原件')
  })

  it.each(['before', 'after', 'validation'])(
    '中斷點 %s 不產生錯誤清單，重跑只補未到達的原件',
    async (point) => {
      const { plan, remote, keys, uploads, cli, stop, hide } = release()
      remote.set(keys[0]!, png(0))
      if (point === 'validation') hide(keys[1]!)
      else stop(point + '-' + keys[1])
      await expect(publishAssetRelease({ plan, cli })).rejects.toThrow()
      expect(remote.has(keys[1]!)).toBe(point !== 'before')
      expect(uploads).not.toContain(keys[0])
      const before = [...remote.keys()]
      const count = uploads.length
      stop('')
      hide('')
      const done = await publishAssetRelease({ plan, cli })
      expect(done.assets.map((a) => a.cloudPath)).toEqual(keys.map((k) => 'assets/' + k))
      expect(uploads.slice(count)).toEqual(keys.filter((k) => !before.includes(k)))
      expect(remote.size).toBe(3)
      const previous = uploads.length
      expect(await publishAssetRelease({ plan, cli })).toEqual(done)
      expect(uploads).toHaveLength(previous)
    },
  )
  it('已存在的錯誤摘要或外部改過的待傳檔案會在第一筆寫入前被攔截', async () => {
    const { plan, remote, keys, uploads, cli } = release()
    remote.set(keys[2]!, png(0))
    await expect(publishAssetRelease({ plan, cli })).rejects.toThrow(/摘要/)
    remote.clear()
    writeFileSync(join(plan.assetRoot, 'c.png'), png(9))
    await expect(publishAssetRelease({ plan, cli })).rejects.toThrow(/摘要|變更/)
    expect(uploads).toHaveLength(0)
  })
  it('兩頁已發布資料逐檔核對實際位元組，舊前綴不會被寫入，檔案少一張也拒絕', async () => {
    const { plan, remote, keys, uploads, cli } = release()
    keys.forEach((k, i) => remote.set(k, png(i)))
    const published = finalizePublishedAssetManifest(
      plan,
      Object.fromEntries(
        plan.assets.map((a) => [a.filename, 'cloud://' + env + '.' + cos + '/' + a.cloudPath]),
      ),
    )
    await expect(inspectPublishedAssets(published, cli)).resolves.toMatchObject({
      matched: 3,
      total: 3,
    })
    remote.set(keys[1]!, png(91))
    await expect(inspectPublishedAssets(published, cli)).rejects.toThrow(/摘要|不符/)
    remote.delete(keys[1]!)
    await expect(inspectPublishedAssets(published, cli)).rejects.toThrow(/缺失|不存在/)
    expect(uploads).toEqual([])
  })
})
