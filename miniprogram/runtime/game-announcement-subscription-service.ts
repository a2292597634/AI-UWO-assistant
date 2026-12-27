import { callSharedCloudFunction } from './shared-cloud-client'
import {
  createMajorEventReminderPlatform,
  type MajorEventReminderPlatform,
} from './major-event-reminder-platform'

import { foreground, inVisit, markLocalOperation, type Visit } from './foreground'
export class AnnouncementAuthorizationError extends Error {}

interface PendingWrite {
  marker: ReturnType<typeof markLocalOperation>
  visit: Visit
  at: number
  revision: number
}
// 只保存當次動作識別，既不持久化使用者資料，也不根據本機記號重送。
const writes = new Set<PendingWrite>()
function clearWrite(item: PendingWrite) {
  writes.delete(item)
  item.marker?.release()
}
function currentWrite() {
  for (const item of writes) {
    if (inVisit(item.visit) || item.marker?.matches()) return item
    if (!item.marker || Date.now() - item.at > 120_000) clearWrite(item)
  }
}
export function awaitingConfirmation() {
  return !!currentWrite()
}

const reminderStates = ['idle', 'pending', 'sending', 'sent', 'failed', 'unknown'] as const
type ReminderState = (typeof reminderStates)[number]
export interface AnnouncementReminderStatus {
  templateId: string
  state: ReminderState
  includeUpdates?: true
  revision: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

async function request(data: Record<string, unknown>): Promise<AnnouncementReminderStatus> {
  const reading = data.action === 'status'
  const started = Date.now()
  const visit = foreground()
  const item = reading
    ? currentWrite()
    : {
        visit,
        marker: markLocalOperation('news-write'),
        at: started,
        revision: Number(data.revision),
      }
  if (item && !reading) writes.add(item)
  let timer: ReturnType<typeof setTimeout> | undefined
  const { result } = await Promise.race([
    callSharedCloudFunction({ name: 'game-announcement-subscriptions', data }),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('本次公告提醒結果待確認')), 12_000)
    }),
  ]).finally(() => clearTimeout(timer))
  if (!isRecord(result) || result.ok !== true || !isRecord(result.data)) {
    if (
      item &&
      !reading &&
      isRecord(result) &&
      result.ok === false &&
      [
        'TEMPLATE_UNAVAILABLE',
        'REVISION_CONFLICT',
        'ALREADY_SENDING',
        'INVALID_INPUT',
        'FORBIDDEN',
      ].includes(String(result.code))
    )
      clearWrite(item)
    throw new Error('暫時無法確認訂閱狀態')
  }

  const { templateId, state, revision } = result.data
  if (
    typeof templateId !== 'string' ||
    (templateId !== '' && !/^[a-zA-Z0-9_-]{20,128}$/.test(templateId)) ||
    !reminderStates.includes(state as ReminderState) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    throw new Error('訂閱資料格式無效')
  // 寫入的傳輸拒絕、本機計時器及格式不明都留下待確認記號。只以之後的讀取解除。
  if (
    item &&
    inVisit(visit) &&
    item === currentWrite() &&
    (revision > item.revision ||
      (reading && revision === item.revision && started - item.at >= 30_000))
  )
    clearWrite(item)
  return {
    templateId,
    state: state as ReminderState,
    revision,
    ...((state === 'pending' || state === 'sending') && result.data.includeUpdates === true
      ? { includeUpdates: true as const }
      : {}),
  }
}

export const getAnnouncementReminder = () => request({ action: 'status' })

export async function cancelAnnouncementReminder(revision: number) {
  const next = await request({ action: 'cancel', revision })
  if (next.state !== 'idle' || next.revision !== revision + 1) throw new Error('未能確認取消結果')
  return next
}

export async function requestAnnouncementReminder(
  status: AnnouncementReminderStatus,
  afterAuthorization: () => Promise<boolean>,
  platform: Pick<MajorEventReminderPlatform, 'subscribeBatch'> = createMajorEventReminderPlatform(),
) {
  if (!status.templateId || status.state === 'pending' || status.state === 'sending') return null

  const { templateId, revision } = status
  // 微信原生授權需在使用者點擊時立即啟動。
  const result = (await platform.subscribeBatch([templateId]))[templateId]
  if (result === 'error') throw new AnnouncementAuthorizationError('微信授權未完成，請點按重試。')
  if (result !== 'accept' || !(await afterAuthorization())) return null
  return request({ action: 'subscribe', templateId, revision, includeUpdates: true })
}
