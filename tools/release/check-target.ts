import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { captureReviewSource } from '../miniprogram-review/evidence'

const targets = {
  old: { appid: 'wx8f961bcd8b26996a', branch: 'codex/phase-20261103-old-maintenance' },
  new: { appid: 'wxd0bc7afdc9cd334a', branch: 'main' },
} as const

/** 只檢查帳號及 Git 候選，不修改工作區，也不代表功能或平台驗收通過。 */
export function inspectReleaseTarget(
  projectRoot: string,
  target: 'old' | 'new',
  nodeVersion = process.versions.node,
) {
  return inspectCandidate(projectRoot, target, nodeVersion, false)
}

function inspectCandidate(
  projectRoot: string,
  target: 'old' | 'new',
  nodeVersion: string,
  trialCandidate: boolean,
) {
  const errors: string[] = []
  const expected = trialCandidate
    ? { ...targets.new, branch: 'codex/phase-YYYYMMDD-HHMMSSNN-*' }
    : targets[target]
  const frozen = target === 'old'
  if (frozen) errors.push('OLD_TARGET_FROZEN')
  let root = projectRoot
  let appid = ''
  let branch = ''
  let commit = ''
  if (Number(nodeVersion.split('.')[0]) !== 22) errors.push('NODE_VERSION_UNSUPPORTED')
  try {
    root = realpathSync.native(projectRoot)
    const git = (...args: string[]) =>
      execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
        encoding: 'utf8',
        timeout: 10_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
    if (realpathSync.native(git('rev-parse', '--show-toplevel')) !== root)
      errors.push('NOT_PROJECT_ROOT')
    branch = git('branch', '--show-current')
    commit = git('rev-parse', '--verify', 'HEAD')
    if (trialCandidate) {
      // 試用包以遠端 main 為基線，另由已驗收指紋鎖定未提交內容。
      if (!/^codex\/phase-\d{8}-\d{8}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branch))
        errors.push('BRANCH_MISMATCH')
      if (
        !git(
          'status',
          '--porcelain',
          '--untracked-files=all',
          '--',
          'miniprogram',
          'project.config.json',
        )
      )
        errors.push('NO_TRIAL_CHANGES')
      if (git('ls-files', '--', 'project.private.config.json')) errors.push('PRIVATE_RELEASE_INPUT')
    } else {
      if (branch !== expected.branch) errors.push('BRANCH_MISMATCH')
      if (git('status', '--porcelain', '--untracked-files=all')) errors.push('UNCOMMITTED_CHANGES')
    }
    try {
      appid = JSON.parse(readFileSync(join(root, 'project.config.json'), 'utf8')).appid
      if (appid !== expected.appid) errors.push('APPID_MISMATCH')
    } catch {
      errors.push('PROJECT_CONFIG_INVALID')
    }
  } catch {
    errors.push('GIT_OR_PATH_UNAVAILABLE')
  }
  return {
    ready: errors.length === 0,
    target,
    frozen,
    trialCandidate,
    projectRoot: root,
    appid,
    branch,
    commit,
    expected,
    errors,
    cloudDeploymentAllowed: false,
    notice:
      '僅為只讀帳號與提交檢查；新端僅允許 main，舊端已凍結。仍須完整驗證及頁面驗收；共享舊雲資源持續保留，不授權部署。',
  }
}

// 隔離副本的 origin 可能只指向本機。直接向已確認的上游查詢，不更新任何引用。
function readUpstream() {
  return execFileSync(
    'git',
    [
      'ls-remote',
      '--symref',
      'https://github.com/a2292597634/AI-UWO-assistant.git',
      'HEAD',
      'refs/heads/main',
    ],
    {
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
}

function upstreamMain(read: () => string) {
  try {
    const lines = read().trim().split(/\r?\n/)
    const sha = lines.find((line) => /^[a-f0-9]{40}\trefs\/heads\/main$/.test(line))?.slice(0, 40)
    if (sha && lines.includes('ref: refs/heads/main\tHEAD') && lines.includes(sha + '\tHEAD'))
      return sha
  } catch {
    // 遠端不可用時不採用本機快取。
  }
  return null
}

function inspectSource(report: ReturnType<typeof inspectReleaseTarget>, expected?: string) {
  const root = report.projectRoot
  try {
    const inputs = ['miniprogram', 'project.config.json', 'project.private.config.json']
    const files = (...args: string[]) =>
      execFileSync(
        'git',
        ['--no-optional-locks', '-C', root, 'ls-files', '-z', ...args, '--', ...inputs],
        {
          encoding: 'utf8',
          timeout: 10000,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
    if (files('--others', '--ignored', '--exclude-standard')) {
      report.errors.push('IGNORED_RELEASE_INPUT')
      return null
    }
    if (
      files('-v')
        .split('\0')
        .some((line) => line && !line.startsWith('H '))
    ) {
      report.errors.push('UNCHECKED_RELEASE_INPUT')
      return null
    }
    const source = captureReviewSource(root, root)
    if (source.gitCommit !== report.commit) report.errors.push('HEAD_CHANGED')
    if (expected && source.candidateSha256 !== expected) report.errors.push('SOURCE_MISMATCH')
    return source.candidateSha256
  } catch {
    report.errors.push('SOURCE_UNAVAILABLE')
    return null
  }
}

export function runReleaseTargetCli(args: string[], read = readUpstream): number {
  const main = args[1] === 'new' && args[4] === '--verify-main'
  const trial = args[1] === 'new' && args[4] === '--verify-trial'
  const verify = main || trial
  const expected = args[5]
  const validOptions =
    args.length === 4 ||
    (main && args.length === 5) ||
    (verify && args.length === 6 && /^[a-f0-9]{64}$/.test(expected))
  if (
    !validOptions ||
    args[0] !== '--target' ||
    !['old', 'new'].includes(args[1]) ||
    args[2] !== '--project-root' ||
    !args[3]
  )
    throw new Error(
      '用法：check-target.ts --target old|new --project-root 絕對工程路徑 [--verify-main [已驗收指紋] | --verify-trial 已驗收指紋]',
    )
  const remoteMain = verify ? upstreamMain(read) : null
  const report = inspectCandidate(args[3], args[1] as 'old' | 'new', process.versions.node, trial)
  if (verify) {
    if (!remoteMain) report.errors.push('REMOTE_MAIN_UNAVAILABLE')
    else if (remoteMain !== report.commit) report.errors.push('REMOTE_MAIN_MISMATCH')
  }
  const candidateSha256 = verify && !report.errors.length ? inspectSource(report, expected) : null
  report.ready = report.errors.length === 0
  const sourceVerified = report.ready && !!expected && expected === candidateSha256
  if (trial)
    report.notice =
      '僅供新端未提交開發版試用。commit 為基線，候選以已驗收指紋識別。核對不會上傳或設定體驗版，不能用於送審、發布或部署。'
  else if (main)
    report.notice =
      '核對新端與遠端 main。上傳前須以已驗收指紋重查並確認 sourceVerified，另核對授權、平台版本及驗收。此命令不執行上傳或部署。'
  else if (!report.frozen)
    report.notice =
      '僅供本機診斷。上傳前依用途使用 --verify-trial 或 --verify-main 及已驗收指紋，另行確認授權。'
  console.log(JSON.stringify({ ...report, remoteMain, candidateSha256, sourceVerified }, null, 2))
  return report.ready ? 0 : 1
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('tools/release/check-target.ts')) {
  try {
    process.exitCode = runReleaseTargetCli(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
