import { execFileSync } from 'node:child_process'

export function taskBranch(slug: string, branches: readonly string[], now = new Date()): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('任務簡述請用小寫英文、數字及連字號，例如 fleet-limit。')
  }
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'short',
    timeStyle: 'medium',
    hourCycle: 'h23',
  }).format(now)
  const stem = 'codex/phase-' + local.replace(/[-:]/g, '').replace(' ', '-')
  for (let n = 1; n <= 99; n++) {
    const prefix = stem + String(n).padStart(2, '0')
    if (!branches.some((name) => name.startsWith(prefix))) return prefix + '-' + slug
  }
  throw new Error('同秒序號已滿，請在下一秒重試。')
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/workflow/task-branch.ts')) {
  const [slug, option, ...extra] = process.argv.slice(2)
  if (!slug || (option && option !== '--offline') || extra.length) {
    throw new Error('用法：npm run -s task:branch -- 任務簡述 [--offline]')
  }
  const git = (...args: string[]) =>
    execFileSync('git', args, { encoding: 'utf8', timeout: 15000 }).trim().split(/\r?\n/)
  const names = git('for-each-ref', '--format=%(refname:strip=2)', 'refs/heads')
  if (option === '--offline') {
    console.error('離線只查本地，推送前須重新核對遠端同秒序號。')
  } else {
    for (const line of git('ls-remote', '--heads', 'origin')) {
      names.push(line.replace(/^\S+\s+refs\/heads\//, ''))
    }
  }
  console.log(taskBranch(slug, names))
}
