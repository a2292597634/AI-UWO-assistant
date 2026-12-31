import { REMINDER_LEAD_SECONDS } from '../contracts/major-event-reminder'
import { localReadOptions, foreground, inVisit, isRecent } from './foreground'
import { callSharedCloudFunction } from './shared-cloud-client'
import { MAJOR_EVENT_REMINDER_FUNCTION_NAME } from './cloudbase-config'
import type {
  ReminderAction,
  ReminderInputs,
  ReminderOutputs,
} from '../contracts/major-event-reminder'

export interface MajorEventReminderService {
  readDisplay?(force?: boolean): Promise<DisplaySnapshot>
  invoke<A extends ReminderAction>(action: A, input: ReminderInputs[A]): Promise<ReminderOutputs[A]>
}
export class ReminderServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ReminderServiceError'
  }
}
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const keys = (v: Record<string, unknown>, expected: string[]): boolean =>
  Object.keys(v).length === expected.length &&
  expected.every((k) => Object.prototype.hasOwnProperty.call(v, k))
const boundedText = (v: unknown): v is string => typeof v === 'string' && v.length <= 200
const text = (v: unknown): v is string => boundedText(v) && v.length > 0
// 舊服務可能傳回資料庫或網路的錯誤碼。只有已知業務拒絕才可結束待確認操作。
const rejectionCodes = new Set([
  'ad-required',
  'authorization-required',
  'data-changed',
  'disabled',
  'expired',
  'forbidden',
  'invalid-action',
  'invalid-input',
  'invalid-occurrence',
  'invalid-session',
  'invalid-template',
  'limit',
  'missed',
  'not-found',
  'request-conflict',
  'stale-session',
  'unauthorized',
  'version-conflict',
])
const statuses = [
  'unsubscribed',
  'authorized',
  'pending',
  'sending',
  'sent',
  'failed',
  'unknown',
  'missed',
  'cancelled',
]
const subscription = (v: unknown): boolean => {
  if (
    !record(v) ||
    !keys(v, ['key', 'version', 'adCompleted', 'slots']) ||
    !text(v.key) ||
    !Number.isSafeInteger(v.version) ||
    Number(v.version) < 0 ||
    typeof v.adCompleted !== 'boolean' ||
    !Array.isArray(v.slots) ||
    v.slots.length !== 3
  )
    return false
  const parts = v.key.split(':')
  const trigger = Number(parts[2])
  if (
    parts.length !== 3 ||
    !parts[0] ||
    !parts[1] ||
    !Number.isSafeInteger(trigger) ||
    trigger <= 0
  )
    return false
  return v.slots.every(
    (s, i) =>
      record(s) &&
      keys(s, ['leadSeconds', 'dueAtUnixSeconds', 'status']) &&
      s.leadSeconds === [10800, 3600, 600][i] &&
      Number.isSafeInteger(s.dueAtUnixSeconds) &&
      s.dueAtUnixSeconds === trigger - Number(s.leadSeconds) &&
      statuses.includes(String(s.status)),
  )
}
const validData = (action: ReminderAction, v: unknown): boolean => {
  if (!record(v)) return false
  if (action === 'getBatchConfig')
    return (
      keys(v, ['enabled', 'reason', 'adUnitId', 'templates']) &&
      typeof v.enabled === 'boolean' &&
      (v.reason === null || text(v.reason)) &&
      boundedText(v.adUnitId) &&
      Array.isArray(v.templates) &&
      (v.enabled
        ? (v.templates.length === 3 || v.templates.length === 1) &&
          v.templates.every(
            (t, i, templates) =>
              record(t) &&
              keys(t, ['leadSeconds', 'templateId', 'title']) &&
              t.leadSeconds ===
                (templates.length === 1 ? REMINDER_LEAD_SECONDS : [10800, 3600, 600][i]) &&
              text(t.templateId) &&
              text(t.title),
          ) &&
          new Set(v.templates.map((t) => t.templateId)).size === v.templates.length &&
          new Set(v.templates.map((t) => t.title)).size === v.templates.length
        : v.templates.length === 0)
    )
  if (action === 'getConfig')
    return (
      keys(v, ['enabled', 'reason', 'templateId', 'adUnitId']) &&
      typeof v.enabled === 'boolean' &&
      (v.reason === null || text(v.reason)) &&
      typeof v.templateId === 'string' &&
      v.templateId.length <= 200 &&
      boundedText(v.adUnitId) &&
      (!v.enabled || text(v.templateId))
    )
  if (action === 'list')
    return (
      (keys(v, ['subscriptions']) ||
        (keys(v, ['subscriptions', 'coverage']) &&
          record(v.coverage) &&
          keys(v.coverage, ['historyComplete', 'available']) &&
          typeof v.coverage.historyComplete === 'boolean' &&
          typeof v.coverage.available === 'boolean')) &&
      Array.isArray(v.subscriptions) &&
      v.subscriptions.length <= 40 &&
      v.subscriptions.every(subscription) &&
      new Set(v.subscriptions.map((s) => (s as { key: string }).key)).size ===
        v.subscriptions.length
    )
  return (
    keys(
      v,
      action === 'prepare' || action === 'prepareBatch'
        ? ['sessionId', 'subscription']
        : ['subscription'],
    ) &&
    ((action !== 'prepare' && action !== 'prepareBatch') || text(v.sessionId)) &&
    subscription(v.subscription)
  )
}
const unconfirmed = () =>
  new ReminderServiceError(
    'unconfirmed',
    '提醒服務暫時無法確認，請稍後回來確認；已完成的操作會保留。',
  )
// 同一前台只暫存已確認啟用的模板。個人清單僅在查詢進行中共用。
type DisplaySnapshot = {
  config: ReminderOutputs['getBatchConfig']
  list: ReminderOutputs['list']
  reused: boolean
  configUnavailable: boolean
  checkedAt: number
}
interface ReminderReads {
  config?: Pick<DisplaySnapshot, 'checkedAt' | 'config'>
  pending?: Promise<DisplaySnapshot>
  force?: boolean
}
const reads = new WeakMap<object, ReminderReads>()
function currentReads() {
  const visit = foreground()
  let state = reads.get(visit.id)
  if (!state) {
    state = {}
    reads.set(visit.id, state)
  }
  return { state, visit }
}

function readDisplay(service: MajorEventReminderService, force = false) {
  const { state, visit } = currentReads()
  if (state.pending && (!force || state.force)) return state.pending
  const now = Date.now()
  const reuse =
    localReadOptions.reminderTemplates &&
    !force &&
    state.config &&
    isRecent(state.config.checkedAt, 300_000)
      ? state.config
      : undefined
  let configUnavailable = false
  state.force = force
  const pending = Promise.all([
    reuse
      ? Promise.resolve(reuse.config)
      : service.invoke('getBatchConfig', {}).catch((error) => {
          if (
            error instanceof ReminderServiceError &&
            ['unauthorized', 'forbidden'].includes(error.code)
          )
            throw error
          configUnavailable = true
          // 個人列表仍會獨立驗權。模板不可用不得新開通，但不可擋住玩家取消已核實的訂閱。
          return {
            enabled: false,
            reason: '無法確認提醒設定，請下拉重試。',
            templates: [],
            adUnitId: '',
          }
        }),
    service.invoke('list', { coverage: true }).catch((error) => {
      // 舊版不認識 coverage 時仍可讀本人的清單並取消。歷史缺口需待精確查詢恢復。
      if (error instanceof ReminderServiceError && error.code === 'invalid-input')
        return service.invoke('list', {})
      throw error
    }),
  ])
    .then(([config, list]) => {
      if (!inVisit(visit) || state.pending !== pending) throw unconfirmed()
      const checkedAt = reuse?.checkedAt ?? now
      state.config = config.enabled ? { config, checkedAt } : undefined
      return { config, list, reused: !!reuse, configUnavailable, checkedAt }
    })
    .catch((error) => {
      if (state.pending === pending) state.config = undefined
      throw error
    })
    .finally(() => {
      if (state.pending === pending) state.pending = undefined
    })
  state.pending = pending
  return pending
}

export const createMajorEventReminderService = (timeoutMs = 12_000): MajorEventReminderService => ({
  readDisplay(force) {
    return readDisplay(this, force)
  },
  async invoke(action, input) {
    const { state } = currentReads()
    if (action !== 'list' && action !== 'getConfig') {
      state.pending = undefined
      state.config = undefined
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let response: unknown
    try {
      response = await Promise.race([
        callSharedCloudFunction({
          name: MAJOR_EVENT_REMINDER_FUNCTION_NAME,
          data:
            action === 'getBatchConfig'
              ? { action, leadSeconds: REMINDER_LEAD_SECONDS }
              : { action, ...input },
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(unconfirmed()), Math.max(1, Math.min(timeoutMs, 30_000)))
        }),
      ])
    } catch {
      throw unconfirmed()
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    if (!record(response) || !record(response.result)) throw unconfirmed()
    const result = response.result
    if (
      result.ok === false &&
      keys(result, ['ok', 'code', 'message']) &&
      text(result.code) &&
      rejectionCodes.has(result.code) &&
      text(result.message)
    )
      throw new ReminderServiceError(result.code, result.message)
    if (result.ok !== true || !keys(result, ['ok', 'data']) || !validData(action, result.data))
      throw unconfirmed()
    return result.data as unknown as ReminderOutputs[typeof action]
  },
})
