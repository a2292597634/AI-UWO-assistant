import { localReadOptions, foreground, inVisit, isRecent } from '../runtime/foreground'
import {
  getAnnouncementReminder,
  awaitingConfirmation,
  type AnnouncementReminderStatus,
} from '../runtime/game-announcement-subscription-service'
import { round, deliveryEnd } from './time'

interface Confirmed {
  value: AnnouncementReminderStatus
  at: number
}
interface Session {
  last?: Confirmed
  pending?: Promise<Confirmed>
  forced?: boolean
  mutation?: Promise<void>
  generation: number
}
const sessions = new WeakMap<object, Session>()
function current() {
  const { id } = foreground()
  let session = sessions.get(id)
  if (!session) {
    session = { generation: 0 }
    sessions.set(id, session)
  }
  return session
}
export function needsConfirmation(at: number, now = Date.now()) {
  return (
    !isRecent(at, 30_000, now) ||
    round(at) !== round(now) ||
    (at < deliveryEnd(at) && now >= deliveryEnd(at))
  )
}
export function readStatus(force = false): Promise<Confirmed> {
  const state = current()
  const visit = foreground()
  if (state.mutation)
    return state.mutation.then(() => {
      if (!inVisit(visit)) throw Error('提醒身分已變更')
      return readStatus(true)
    })
  if (state.pending && (!force || state.forced)) return state.pending
  const now = Date.now()
  const last = state.last
  if (
    !awaitingConfirmation() &&
    localReadOptions.newsStatus &&
    !force &&
    last &&
    last.value.state !== 'sending' &&
    last.value.state !== 'unknown' &&
    now >= deliveryEnd(now) &&
    !needsConfirmation(last.at, now)
  )
    return Promise.resolve(last)
  const request = ++state.generation
  state.last = undefined
  state.forced = force
  const job = getAnnouncementReminder()
    .then((value) => {
      if (!inVisit(visit) || request !== state.generation) throw Error('提醒已更新')
      return (state.last = { value, at: now })
    })
    .finally(() => {
      if (state.pending === job) state.pending = undefined
    })
  state.pending = job
  return job
}

// 不等待查詢才開始原生授權。寫入前先作廢舊讀取，寫後返回另一頁仍須重新核對。
export function beginChange() {
  const state = current()
  if (state.mutation) return null
  state.generation++
  state.last = undefined
  state.pending = undefined
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  state.mutation = pending
  return () => {
    if (state.mutation === pending) {
      state.mutation = undefined
      finish()
    }
  }
}
