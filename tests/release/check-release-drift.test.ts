import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { cloudProject, openSnapshot } from '../../tools/release/check-cloud-contracts'
import { localReferences } from '../../tools/release/officer-references'
import {
  compareFiles,
  localDeploymentFiles,
  inspectRelease,
  compareBudget,
  packageInputsHash,
  runReleaseDrift,
} from '../../tools/release/check-release-drift'
import {
  DEFAULT_MAX_MAIN_PACKAGE_BYTES,
  PACKAGE_SIZE_SAFETY_MARGIN_BYTES,
} from '../../tools/quality/check-miniprogram-package-size'

const folders: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const output = (dir: string, file: string, content: unknown) => {
  const bytes = JSON.stringify(content)
  writeFileSync(join(dir, file), bytes)
  return hash(bytes)
}
const key = (...keys: string[]) => ({
  Name: keys.join('_'),
  Keys: keys.map((Name) => ({ Name, Direction: 1 })),
  Unique: true,
  Sparse: false,
  PartialFilterExpression: '',
})

function snapshot() {
  const dir = mkdtempSync(join(tmpdir(), 'uwo-release-'))
  folders.push(dir)
  // 合成包無需 .git，使用明列的工程輸入和本機舊版打包器，不向外尋找倉庫。
  const sources = [
    'coupon-redemption',
    'fleet-config',
    'game-announcement-subscriptions',
    'game-announcements',
    'game-announcements-sync',
    'major-event-reminder',
    'major-event-reminder-worker',
    'officer-custom',
    'officer-maintenance',
  ].flatMap((name) =>
    ['index.js', 'package.json'].map((file) => 'cloudfunctions/' + name + '/' + file),
  )
  const local = localDeploymentFiles([
    ...sources,
    'cloudfunctions/fleet-config/ownership.js',
    'cloudfunctions/officer-custom/reference-data.json',
    'cloudfunctions/officer-maintenance/reference-data.json',
  ])
  const files = local.map((f) => ({ ...f }))
  const functions: Record<string, { zipSha256: string; referenceSha256?: string }> = {}
  for (const file of files) functions[file.name] = { zipSha256: hash(file.name) }
  const meta = {
    ...cloudProject(),
    kind: 'release',
    functions,
    capturedAt: new Date().toISOString(),
    collection: 'fleet_configs',
    indexesSha256: '',
    functionFilesSha256: '',
  }
  const refs = localReferences()
  const writeRefs = () => {
    for (const [name, body] of [
      ['officer-maintenance', refs.maintenance],
      ['officer-custom', refs.custom],
    ] as const) {
      const fingerprint = output(dir, name + '.json', body)
      functions[name]!.referenceSha256 = fingerprint
      for (const rows of [local, files])
        rows.find((f) => f.name === name && f.path === 'reference-data.json')!.sha256 = fingerprint
    }
  }
  writeRefs()
  const indexes = [key('ownerUid', 'configId'), key('ownerUid', 'scope', 'normalizedName')]
  const save = () => {
    meta.indexesSha256 = output(dir, 'fleet-indexes.json', {
      IndexNum: indexes.length,
      Indexes: indexes,
    })
    meta.functionFilesSha256 = output(dir, 'function-files.json', files)
    output(dir, 'readback.json', meta)
  }
  save()
  return { dir, meta, files, local, indexes, save, writeRefs, refs }
}
it('受控檔案分別列出變更、僅本機及僅部署包，不能把新增當成已部署', () => {
  const f = (path: string, value = path) => ({ name: 'fleet-config', path, sha256: hash(value) })
  const r = compareFiles(
    [f('same.js'), f('changed.js'), f('new.js')],
    [f('same.js'), f('changed.js', 'prev'), f('old.js')],
  )
  expect(r).toMatchObject({
    matches: false,
    unchanged: 1,
    changed: ['fleet-config/changed.js'],
    localOnly: ['fleet-config/new.js'],
    onlineOnly: ['fleet-config/old.js'],
  })
})

it('逐包核對，同一批參考表和索引都吻合才算無差異。停用功能沿用實際建包路徑', () => {
  const { dir, local, files, indexes, save, refs, writeRefs } = snapshot()
  expect(local).toContainEqual(
    expect.objectContaining({ name: 'message-board-events', path: 'shared/core/task-worker.js' }),
  )
  expect(inspectRelease(dir, local)).toMatchObject({
    matches: true,
    files: { unchanged: local.length },
    indexes: { matches: true },
    inventory: 'not-read',
  })
  files.find((f) => f.name === 'fleet-config' && f.path === 'ownership.js')!.sha256 = hash('older')
  indexes.push(key('ownerUid', 'normalizedName'))
  refs.maintenance.officerIds.pop()
  writeRefs()
  save()
  expect(inspectRelease(dir, local)).toMatchObject({
    matches: false,
    files: { changed: ['fleet-config/ownership.js'] },
    references: { active: { matches: false }, legacy: { matches: true } },
    indexes: { matches: false, old: ['ownerUid_normalizedName'] },
  })
})

it('拒絕空包、偽造雜湊、來源混用、重名、路徑穿越、清單改寫和讀回缺失', () => {
  const { dir, meta, files, local, save } = snapshot()
  const first = files[0]!
  const original = first.path
  for (const path of [
    '../other.js',
    'dir//index.js',
    '/absolute.js',
    'dir\\index.js',
    './index.js',
    'node_modules/x.js',
  ]) {
    first.path = path
    save()
    expect(() => inspectRelease(dir, local)).toThrow()
  }
  first.path = original
  files.push({ ...first, path: first.path.toUpperCase() })
  save()
  expect(() => inspectRelease(dir, local)).toThrow()
  files.pop()
  save()
  output(dir, 'function-files.json', [])
  expect(() => inspectRelease(dir, local)).toThrow()
  const zip = meta.functions['fleet-config']!
  delete meta.functions['fleet-config']
  save()
  expect(() => inspectRelease(dir, local)).toThrow()
  meta.functions['fleet-config'] = zip
  zip.zipSha256 = 'bad'
  save()
  expect(() => inspectRelease(dir, local)).toThrow()
  zip.zipSha256 = hash('fleet-config')
  const ref = files.find(
    (f) => f.name === 'officer-maintenance' && f.path === 'reference-data.json',
  )!
  const originalRef = ref.sha256
  ref.sha256 = hash('other archive')
  save()
  expect(() => inspectRelease(dir, local)).toThrow()
  ref.sha256 = originalRef
  files.splice(0, files.length, ...files.filter((f) => f.name !== 'fleet-config'))
  save()
  expect(() => inspectRelease(dir, local)).toThrow()
})

it('估算差值及餘量保留工程預留，壓縮模式不相容時不可給出差值', () => {
  const limit = Math.floor(DEFAULT_MAX_MAIN_PACKAGE_BYTES)
  const size = (bytes: number) => ({
    estimatedMainPackageBytes: bytes,
    safetyMarginBytes: PACKAGE_SIZE_SAFETY_MARGIN_BYTES,
    disallowedMedia: [],
    compilation: { minified: true },
  })
  expect(compareBudget(size(limit - 5), size(limit))).toMatchObject({
    withinBudget: true,
    deltaBytes: 5,
    headroomBytes: 0,
  })
  expect(compareBudget(size(limit), size(limit + 8))).toMatchObject({
    withinBudget: false,
    deltaBytes: 8,
    headroomBytes: -8,
  })
  expect(() =>
    compareBudget(size(limit), { ...size(limit), compilation: { minified: false } }),
  ).toThrow()
  expect(
    compareBudget(size(limit), { ...size(limit - 1), disallowedMedia: ['unknown.png'] }),
  ).toMatchObject({ withinBudget: false })
})

it('發版工程指紋涵蓋雲端設定，缺失不可視作相同', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uwo-package-input-'))
  folders.push(dir)
  mkdirSync(join(dir, 'miniprogram'))
  output(dir, 'project.config.json', { appid: cloudProject().appid })
  output(dir, 'tsconfig.json', {})
  expect(() => packageInputsHash(dir)).toThrow()
  output(dir, 'cloudbaserc.json', { envId: cloudProject().envId })
  const before = packageInputsHash(dir)
  output(dir, 'cloudbaserc.json', { envId: 'other' })
  expect(packageInputsHash(dir)).not.toBe(before)
})
it('比較目標包含基線 AppID 及環境，同名目錄的舊端不得充當基線', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uwo-invalid-project-'))
  folders.push(dir)
  output(dir, 'project.config.json', { appid: 'wx8f961bcd8b26996a' })
  output(dir, 'cloudbaserc.json', { envId: cloudProject().envId })
  expect(() => cloudProject(dir)).toThrow('新端工程')
  output(dir, 'project.config.json', { appid: cloudProject().appid })
  output(dir, 'cloudbaserc.json', { envId: 'other' })
  expect(() => cloudProject(dir)).toThrow('新端工程')
})
it('讀回檔換批時，清單、引用表及索引不得混用新回執', () => {
  const { dir, indexes, save } = snapshot()
  const original = openSnapshot(dir)
  indexes.push(key('other'))
  save()
  expect(() => original.check('fleet')).toThrow('不一致')
})
it('無效參數或來源只能給出無法判定，不能輸出原始資料', () => {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const out = vi.spyOn(console, 'log').mockImplementation(() => {})
  const noGit = mkdtempSync(join(tmpdir(), 'uwo-no-git-'))
  folders.push(noGit)
  expect(runReleaseDrift([noGit, noGit, '7'.repeat(40)])).toBe(2)
  expect(runReleaseDrift([])).toBe(2)
  expect(runReleaseDrift(['missing-private-path', '.', 'not-a-sha'])).toBe(2)
  expect(JSON.stringify(err.mock.calls)).not.toContain('missing-private-path')
  expect(out).not.toHaveBeenCalled()
})
