import { callSharedCloudFunction } from './shared-cloud-client'

const reminderStates = ['idle', 'pending', 'sending', 'sent', 'failed', 'unknown'] as const
type ReminderState = (typeof reminderStates)[number]
export interface AnnouncementReminderStatus {
  templateId: string
  state: ReminderState
  revision: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

async function request(data: Record<string, unknown>): Promise<AnnouncementReminderStatus> {
  const { result } = await callSharedCloudFunction({
    name: 'game-announcement-subscriptions',
    data,
  })
  if (!isRecord(result) || result.ok !== true || !isRecord(result.data)) {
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
  return { templateId, state: state as ReminderState, revision }
}

export const getAnnouncementReminder = () => request({ action: 'status' })

export const cancelAnnouncementReminder = (revision: number) =>
  request({ action: 'cancel', revision })

export async function requestAnnouncementReminder(
  status: AnnouncementReminderStatus,
  afterAuthorization: () => Promise<boolean>,
) {
  if (!status.templateId || status.state === 'pending' || status.state === 'sending') return null

  const { templateId, revision } = status
  // 微信原生授權需在使用者點擊時立即啟動。
  const accepted = await new Promise<boolean>((resolve, reject) => {
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: (result) => resolve(result[templateId] === 'accept'),
      fail: () => reject(new Error('微信暫時無法開啟訂閱')),
    })
  })
  if (!accepted || !(await afterAuthorization())) return null
  return request({ action: 'subscribe', templateId, revision })
}
