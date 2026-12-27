import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// 僅接受已核對的當月歸因數據，絕不從函數調用次數反推資料庫費用。
const targets = { collection: 300, files: 200, subscriptions: 1500, total: 2000 }
const groups = ['collection', 'files', 'subscriptions'] as const
export function announcementBudget(input: Record<string, unknown>) {
  const { month, sharedWindows } = input
  if (
    typeof month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    !(
      sharedWindows === null ||
      (typeof sharedWindows === 'number' &&
        Number.isSafeInteger(sharedWindows) &&
        sharedWindows >= 0)
    )
  )
    throw Error('月份或共享時段數無效')
  const over: string[] = []
  let cents = 0,
    complete = true
  for (const group of groups) {
    const points = input[group]
    if (points === null) {
      complete = false
      continue
    }
    if (
      typeof points !== 'number' ||
      !Number.isFinite(points) ||
      points < 0 ||
      !Number.isSafeInteger(Math.round(points * 100))
    )
      throw Error('資源點數無效')
    const amount = Math.round(points * 100)
    if (amount > targets[group] * 100) over.push(group)
    cents += amount
  }
  if (cents > targets.total * 100) over.push('total')
  return {
    month,
    targets,
    sharedWindows,
    known: complete ? cents / 100 : null,
    over,
    status: over.length ? 'warning' : complete && sharedWindows !== null ? 'within' : 'incomplete',
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = announcementBudget(
    JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, '')),
  )
  console.log(JSON.stringify(result))
  if (result.status !== 'within') process.exitCode = result.status === 'warning' ? 2 : 3
}
