import { foreground, inVisit, isRecent } from '../runtime/foreground'
import {
  getAnnouncementReminder,
  type AnnouncementReminderStatus,
} from '../runtime/game-announcement-subscription-service'

interface Confirmed {
  value: AnnouncementReminderStatus
  at: number
}
interface Session {
  pending?: Promise<Confirmed>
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
  return !isRecent(at, 30_000, now)
}
export function readStatus(): Promise<Confirmed> {
  const state = current()
  const visit = foreground()
  if (state.mutation)
    return state.mutation.then(() => {
      if (!inVisit(visit)) throw Error('提醒身分已變更')
      return readStatus()
    })
  if (state.pending) return state.pending
  const now = Date.now()
  const request = ++state.generation
  const job = getAnnouncementReminder()
    .then((value) => {
      if (!inVisit(visit) || request !== state.generation) throw Error('提醒已更新')
      return { value, at: now }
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
