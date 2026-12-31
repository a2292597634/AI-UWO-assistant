import { captureReviewSource } from '../../tools/miniprogram-review/evidence'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectReleaseTarget, runReleaseTargetCli } from '../../tools/release/check-target'

const temporaryRoots: string[] = []
const script = resolve('tools/release/check-target.ts')
const tsx = resolve('node_modules/tsx/dist/cli.mjs')
const oldBranch = 'codex/phase-20261103-old-maintenance'

function git(root: string, args: string[]): string {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

function fixture(target: 'old' | 'new' = 'new', includeSource = false): string {
  const root = mkdtempSync(join(tmpdir(), 'uwo-release-target-'))
  temporaryRoots.push(root)
  git(root, ['init', '-b', target === 'old' ? oldBranch : 'main'])
  writeFileSync(
    join(root, 'project.config.json'),
    JSON.stringify({ appid: target === 'old' ? 'wx8f961bcd8b26996a' : 'wxd0bc7afdc9cd334a' }),
  )
  git(root, ['add', 'project.config.json'])
  if (includeSource) {
    mkdirSync(join(root, 'miniprogram'))
    writeFileSync(join(root, 'miniprogram/app.json'), '{}')
    writeFileSync(join(root, '.gitignore'), 'project.private.config.json\nminiprogram/extra.js\n')
    git(root, ['add', '.gitignore', 'miniprogram/app.json'])
  }
  git(root, [
    '-c',
    'user.name=發布檢查測試',
    '-c',
    'user.email=release-test@example.invalid',
    '-c',
    'core.hooksPath=',
    'commit',
    '-m',
    '建立測試資料',
  ])
  return root
}

function check(root: string, target: 'old' | 'new' = 'new') {
  const report = inspectReleaseTarget(root, target)
  return { status: report.ready ? 0 : 1, report }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('新端主線與舊端凍結的只讀發布檢查', () => {
  it('拒絕 Node 20、24，接受 Node 22', () => {
    const root = fixture()
    for (const version of ['20.19.0', '24.1.0']) {
      expect(inspectReleaseTarget(root, 'new', version).errors).toContain(
        'NODE_VERSION_UNSUPPORTED',
      )
    }
    expect(inspectReleaseTarget(root, 'new', '22.23.3').ready).toBe(true)
  })

  it('允許乾淨且帳號匹配的新端 main，不修改工作區', () => {
    const root = fixture()
    const before = readFileSync(join(root, 'project.config.json'), 'utf8')
    const result = check(root)
    expect(result.status).toBe(0)
    expect(result.report).toMatchObject({
      ready: true,
      target: 'new',
      branch: 'main',
      appid: 'wxd0bc7afdc9cd334a',
      frozen: false,
      cloudDeploymentAllowed: false,
    })
    expect(result.report.commit).toBe(git(root, ['rev-parse', 'HEAD']))
    expect(git(root, ['status', '--porcelain'])).toBe('')
    expect(readFileSync(join(root, 'project.config.json'), 'utf8')).toBe(before)
  })

  it('即使舊端帳號、分支及乾淨狀態正確，仍拒絕已凍結目標', () => {
    const root = fixture('old')
    const before = readFileSync(join(root, 'project.config.json'), 'utf8')
    expect(check(root, 'old').report).toMatchObject({
      ready: false,
      frozen: true,
      errors: ['OLD_TARGET_FROZEN'],
      cloudDeploymentAllowed: false,
    })
    expect(git(root, ['status', '--porcelain'])).toBe('')
    expect(readFileSync(join(root, 'project.config.json'), 'utf8')).toBe(before)
  })

  it.each(['codex/phase-20261102-miniprogram-migration', 'codex/phase-20261112-task'])(
    '新端拒絕非正式分支 %s',
    (branch) => {
      const root = fixture()
      git(root, ['checkout', '-b', branch])
      expect(check(root).report.errors).toEqual(['BRANCH_MISMATCH'])
    },
  )

  it('拒絕 detached HEAD', () => {
    const root = fixture()
    git(root, ['checkout', '--detach'])
    expect(check(root).report.errors).toEqual(['BRANCH_MISMATCH'])
  })

  it('拒絕舊帳號冒用新端，即使分支是 main', () => {
    const root = fixture('old')
    git(root, ['checkout', '-b', 'main'])
    expect(check(root).report.errors).toEqual(['APPID_MISMATCH'])
  })

  it('拒絕已追蹤修改及暫存修改', () => {
    const root = fixture()
    writeFileSync(join(root, 'project.config.json'), '{"appid":"wxd0bc7afdc9cd334a","test":1}')
    expect(check(root).report.errors).toEqual(['UNCOMMITTED_CHANGES'])
    git(root, ['add', 'project.config.json'])
    expect(check(root).report.errors).toEqual(['UNCOMMITTED_CHANGES'])
  })

  it('拒絕未追蹤文件', () => {
    const root = fixture()
    writeFileSync(join(root, 'untracked.txt'), '不可漏掉未提交候選')
    expect(check(root).report.errors).toEqual(['UNCOMMITTED_CHANGES'])
  })

  it('有相同帳號配置的普通子目錄仍不是 Git 根目錄', () => {
    const root = fixture()
    const nested = join(root, 'nested')
    mkdirSync(nested)
    writeFileSync(
      join(nested, 'project.config.json'),
      readFileSync(join(root, 'project.config.json')),
    )
    expect(check(nested).report.errors).toContain('NOT_PROJECT_ROOT')
  })

  it('拒絕 .git 目錄及不存在的路徑', () => {
    const root = fixture()
    expect(check(join(root, '.git')).report.ready).toBe(false)
    expect(check(join(root, 'missing')).report.errors).toContain('GIT_OR_PATH_UNAVAILABLE')
  })

  it.skipIf(process.platform !== 'win32').each(['lower', 'upper'])(
    'Windows 同一根目錄的 %s 大小寫路徑可用，dirty 仍拒絕',
    (casing) => {
      const root = fixture()
      const alias = casing === 'upper' ? root.toUpperCase() : root.toLowerCase()
      const result = inspectReleaseTarget(alias, 'new', '22.23.3')
      expect(result.errors).toEqual([])
      expect(result.ready).toBe(true)
      expect(statSync(result.projectRoot, { bigint: true }).ino).toBe(
        statSync(root, { bigint: true }).ino,
      )
      writeFileSync(join(root, 'untracked.txt'), '大小寫別名不能漏檢未提交文件')
      expect(inspectReleaseTarget(alias, 'new', '22.23.3').errors).toEqual(['UNCOMMITTED_CHANGES'])
    },
  )

  it.skipIf(process.platform !== 'win32')('Windows junction 可用，子目錄仍拒絕', () => {
    const root = fixture()
    const parent = mkdtempSync(join(tmpdir(), 'uwo-release-junction-'))
    temporaryRoots.push(parent)
    const alias = join(parent, 'project')
    symlinkSync(root, alias, 'junction')
    expect(check(alias).report.ready).toBe(true)
  })

  it('拒絕未知目標和多餘參數', () => {
    const root = fixture()
    expect(() => runReleaseTargetCli(['--target', 'other', '--project-root', root])).toThrow('用法')
    expect(() => runReleaseTargetCli(['--target', 'new', '--upload'])).toThrow('用法')
  })

  it('僅試用核對接受最新 main 上的未提交任務，須符合已驗收指紋', () => {
    const root = fixture('new', true)
    const read = () => git(root, ['ls-remote', '--symref', root, 'HEAD', 'refs/heads/main'])
    const args = ['--target', 'new', '--project-root', root, '--verify-trial']
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const report = () => JSON.parse(log.mock.calls[log.mock.calls.length - 1][0])
    try {
      const branch = 'codex/phase-20261231-15434901-reminder-one-hour'
      const main = read()
      git(root, ['checkout', '-b', branch])
      const upstream = () => main
      expect(
        runReleaseTargetCli([...args, captureReviewSource(root, root).candidateSha256], upstream),
      ).toBe(1)
      expect(report().errors).toContain('NO_TRIAL_CHANGES')
      writeFileSync(join(root, 'miniprogram/app.json'), '{"pages":[]}')
      const fingerprint = captureReviewSource(root, root).candidateSha256
      const checkTrial = () => runReleaseTargetCli([...args, fingerprint], upstream)
      expect(checkTrial()).toBe(0)
      expect(report()).toMatchObject({
        sourceVerified: true,
        trialCandidate: true,
        branch,
        cloudDeploymentAllowed: false,
      })
      expect(
        runReleaseTargetCli([...args.slice(0, 4), '--verify-main', fingerprint], upstream),
      ).toBe(1)
      expect(report().errors).toContain('UNCOMMITTED_CHANGES')
      expect(() => runReleaseTargetCli(args, upstream)).toThrow('用法')
      expect(() =>
        runReleaseTargetCli(['--target', 'old', ...args.slice(2), fingerprint], upstream),
      ).toThrow('用法')
      expect(
        runReleaseTargetCli([...args, fingerprint], () =>
          main.split(git(root, ['rev-parse', 'HEAD'])).join('b'.repeat(40)),
        ),
      ).toBe(1)
      expect(report().errors).toContain('REMOTE_MAIN_MISMATCH')
      writeFileSync(join(root, 'miniprogram/new.ts'), 'export {}')
      expect(checkTrial()).toBe(1)
      expect(report().errors).toContain('SOURCE_MISMATCH')
      writeFileSync(join(root, 'project.private.config.json'), '{}')
      expect(checkTrial()).toBe(1)
      expect(report().errors).toContain('IGNORED_RELEASE_INPUT')
      git(root, ['checkout', 'main'])
      expect(checkTrial()).toBe(1)
      expect(report().errors).toContain('BRANCH_MISMATCH')
    } finally {
      log.mockRestore()
    }
  }, 20000)

  it('上傳前核對已驗收的工程指紋，拒絕換包或混入 Git 忽略的執行輸入', () => {
    const root = fixture('new', true)
    const args = ['--target', 'new', '--project-root', root, '--verify-main']
    const read = () => git(root, ['ls-remote', '--symref', root, 'HEAD', 'refs/heads/main'])
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const report = () => JSON.parse(log.mock.calls[log.mock.calls.length - 1][0])
    try {
      expect(runReleaseTargetCli(args, read)).toBe(0)
      const { candidateSha256 } = report()
      expect(candidateSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(report().sourceVerified).toBe(false)
      expect(runReleaseTargetCli([...args, candidateSha256], read)).toBe(0)
      expect(report().sourceVerified).toBe(true)
      expect(runReleaseTargetCli([...args, '0'.repeat(64)], read)).toBe(1)
      expect(report().errors).toContain('SOURCE_MISMATCH')
      expect(() => runReleaseTargetCli([...args, ''], read)).toThrow('用法')
      git(root, ['update-index', '--assume-unchanged', 'miniprogram/app.json'])
      expect(runReleaseTargetCli(args, read)).toBe(1)
      expect(report().errors).toContain('UNCHECKED_RELEASE_INPUT')
      git(root, ['update-index', '--no-assume-unchanged', 'miniprogram/app.json'])
      writeFileSync(join(root, 'miniprogram/extra.js'), 'extra')
      expect(runReleaseTargetCli(args, read)).toBe(1)
      expect(report().errors).toContain('IGNORED_RELEASE_INPUT')
      rmSync(join(root, 'miniprogram/extra.js'))
      writeFileSync(join(root, 'project.private.config.json'), '{}')
      expect(runReleaseTargetCli([...args, candidateSha256], read)).toBe(1)
      expect(report().errors).toContain('IGNORED_RELEASE_INPUT')
      expect(report().sourceVerified).toBe(false)
      expect(git(root, ['status', '--porcelain'])).toBe('')
    } finally {
      log.mockRestore()
    }
  }, 15000)

  it('即使本機 main 乾淨，遠端已前進或無法確認預設分支也不能通過主線核對', () => {
    const root = fixture()
    const args = ['--target', 'new', '--project-root', root, '--verify-main']
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const other = 'a'.repeat(40)
      const listing = `ref: refs/heads/main\tHEAD\n${other}\tHEAD\n${other}\trefs/heads/main`
      expect(runReleaseTargetCli(args, () => listing)).toBe(1)
      expect(JSON.parse(log.mock.calls[0][0]).errors).toContain('REMOTE_MAIN_MISMATCH')
      expect(runReleaseTargetCli(args, () => '')).toBe(1)
      expect(JSON.parse(log.mock.calls[1][0]).errors).toContain('REMOTE_MAIN_UNAVAILABLE')
      expect(runReleaseTargetCli(args, () => listing.replace('main', 'stable/1.1.40'))).toBe(1)
      expect(JSON.parse(log.mock.calls[2][0]).errors).toContain('REMOTE_MAIN_UNAVAILABLE')
    } finally {
      log.mockRestore()
    }
  })

  it('實際 CLI 輸出新端 JSON 並回傳成功退出碼', () => {
    const root = fixture()
    const result = spawnSync(
      process.execPath,
      [tsx, script, '--target', 'new', '--project-root', root],
      { encoding: 'utf8', timeout: 10_000 },
    )
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toMatchObject({ ready: true, target: 'new', branch: 'main' })
  }, 15_000)

  it.each(['dirty', 'frozen'])('合法 CLI 參數遇到 %s 候選時必須回傳失敗碼', (reason) => {
    const target = reason === 'frozen' ? 'old' : 'new'
    const root = fixture(target)
    if (reason === 'dirty') writeFileSync(join(root, 'untracked.txt'), '未提交候選不可發布')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(runReleaseTargetCli(['--target', target, '--project-root', root])).toBe(1)
      expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
        ready: false,
        errors: [reason === 'frozen' ? 'OLD_TARGET_FROZEN' : 'UNCOMMITTED_CHANGES'],
      })
    } finally {
      log.mockRestore()
    }
  })
})
