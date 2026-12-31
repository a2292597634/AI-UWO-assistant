import { REMINDER_LEAD_SECONDS } from '../../contracts/major-event-reminder'
import type {
  ReminderAction,
  ReminderBatchConfig,
  ReminderInputs,
  ReminderOccurrence,
  ReminderOutputs,
  ReminderSubscription,
} from '../../contracts/major-event-reminder'
import type { MajorEventReminderService } from '../../runtime/major-event-reminder-service'
import { ReminderServiceError } from '../../runtime/major-event-reminder-service'
import {
  watchSubscriptionAd,
  type MajorEventReminderPlatform,
} from '../../runtime/major-event-reminder-platform'
import { subscriptionAdUnits } from '../../runtime/subscription-ad-units'
import { ReminderAdError } from '../../runtime/major-event-reminder-ad-diagnostic'

import {
  markLocalOperation,
  foreground,
  inVisit,
  isRecent,
  type Visit,
} from '../../runtime/foreground'

const cutoffMessage = '本場已截止訂閱，提醒時間為開場前 1 小時。'
type Mutation = Exclude<ReminderAction, 'getConfig' | 'list' | 'getBatchConfig'>
type PendingOperation = { [A in Mutation]: { action: A; input: ReminderInputs[A] } }[Mutation]
export interface ReminderAdReceipt {
  occurrence: ReminderOccurrence
  mode?: 'batch'
  prepareRequestId: string
  sessionId: string | null
  completionRequestId: string | null
  reason: string
}
const MAX_AD_RECEIPTS = 20
// 同一前台只有一份提醒待辦，不可由另一個頁面另開授權或覆寫。
const changing = new WeakMap<object, Promise<void>>()
function hold(visit: Visit) {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  changing.set(visit.id, pending)
  return () => {
    if (changing.get(visit.id) === pending) changing.delete(visit.id)
    finish()
  }
}
const fingerprint = (raw: unknown) => JSON.stringify(raw === '' || raw == null ? null : raw)
/** 退役持久化失敗必須保留整筆活動操作，不能套用一般業務失敗清理。 */
class ReminderReceiptStorageError extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : '完整廣告紀錄無法保存，請稍後再試。')
  }
}
export interface ReminderLocalOperation {
  /** 服務回退且歷史被截斷時，只留原場與請求號供核對，不再據此發起寫入。 */
  verification?: { key: string; requestId: string }
  version: 1
  mode?: 'batch'
  occurrence: ReminderOccurrence
  prepareRequestId: string
  sessionId: string | null
  adFinished: boolean
  pending: PendingOperation | null
  receipts?: ReminderAdReceipt[]
}
export interface ReminderControllerState {
  occurrence: ReminderOccurrence | null
  config: ReminderBatchConfig | null
  subscription: ReminderSubscription | null
  rewards: Record<string, boolean>
  subscriptions: Record<string, ReminderSubscription>
  ready: boolean
  busy: boolean
  subscribingKey: string
  unconfirmed: boolean
  message: string
}
interface Options {
  service: MajorEventReminderService
  platform: MajorEventReminderPlatform
  storage: {
    /** 僅在適配器能保證當前微信帳戶隔離時允許跨前台重播。 */
    readonly accountScoped?: boolean
    read(): unknown
    write(value: ReminderLocalOperation | null): void
  }
  now(): number
  requestId(): string
  onChange(state: ReminderControllerState): void
  onNotice?(message: string): void
  onAdDiagnostic?(error: ReminderAdError): void
}
export const reminderKey = (o: ReminderOccurrence): string =>
  [o.zoneId, o.eventTypeId, o.triggerAtUnixSeconds].join(':')
export const REMINDER_STORAGE_KEY = 'major_event_reminder_operation_v1'
/** 本機只保存操作參數，不把本機紀錄當成已開通的證據。 */
export const readReminderLocalOperation = (value: unknown): ReminderLocalOperation | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const op = value as ReminderLocalOperation
  if (
    op.version !== 1 ||
    !op.occurrence ||
    typeof op.occurrence.zoneId !== 'string' ||
    typeof op.occurrence.eventTypeId !== 'string' ||
    !Number.isSafeInteger(op.occurrence.triggerAtUnixSeconds) ||
    typeof op.prepareRequestId !== 'string' ||
    (op.sessionId !== null && typeof op.sessionId !== 'string') ||
    typeof op.adFinished !== 'boolean'
  )
    return null
  if (op.mode !== undefined && op.mode !== 'batch') return null
  if (
    op.verification !== undefined &&
    (!op.verification ||
      typeof op.verification.key !== 'string' ||
      !op.verification.key ||
      op.verification.key.length > 200 ||
      typeof op.verification.requestId !== 'string' ||
      !op.verification.requestId)
  )
    return null
  if (
    op.receipts !== undefined &&
    (!Array.isArray(op.receipts) ||
      op.receipts.length > MAX_AD_RECEIPTS ||
      op.receipts.some(
        (receipt) =>
          !receipt ||
          !receipt.occurrence ||
          typeof receipt.occurrence.zoneId !== 'string' ||
          typeof receipt.occurrence.eventTypeId !== 'string' ||
          !Number.isSafeInteger(receipt.occurrence.triggerAtUnixSeconds) ||
          (receipt.mode !== undefined && receipt.mode !== 'batch') ||
          typeof receipt.prepareRequestId !== 'string' ||
          (receipt.sessionId !== null && typeof receipt.sessionId !== 'string') ||
          (receipt.completionRequestId !== null &&
            typeof receipt.completionRequestId !== 'string') ||
          typeof receipt.reason !== 'string',
      ) ||
      new Set(op.receipts.map((receipt) => reminderKey(receipt.occurrence))).size !==
        op.receipts.length)
  )
    return null
  if (op.pending !== null) {
    if (
      !op.pending ||
      ![
        'prepare',
        'authorize',
        'completeAd',
        'activate',
        'cancel',
        'subscribeBatch',
        'prepareBatch',
        'authorizeBatch',
        'activateAuthorized',
      ].includes(op.pending.action) ||
      !op.pending.input ||
      typeof op.pending.input.requestId !== 'string'
    )
      return null
    const p = op.pending
    if (
      (p.action === 'prepare' || p.action === 'prepareBatch' || p.action === 'subscribeBatch') &&
      (!p.input.occurrence || reminderKey(p.input.occurrence) !== reminderKey(op.occurrence))
    )
      return null
    if (
      p.action === 'cancel' &&
      (p.input.key !== reminderKey(op.occurrence) || !Number.isSafeInteger(p.input.expectedVersion))
    )
      return null
    if (
      p.action !== 'prepare' &&
      p.action !== 'prepareBatch' &&
      p.action !== 'subscribeBatch' &&
      p.action !== 'cancel' &&
      p.input.sessionId !== op.sessionId
    )
      return null
    if (
      (p.action === 'authorizeBatch' || p.action === 'subscribeBatch') &&
      (!Array.isArray(p.input.templateIds) ||
        p.input.templateIds.length < 1 ||
        p.input.templateIds.length > 3 ||
        p.input.templateIds.some((id) => typeof id !== 'string' || !id) ||
        new Set(p.input.templateIds).size !== p.input.templateIds.length)
    )
      return null
    if (
      p.action === 'activateAuthorized' &&
      (op.mode !== 'batch' || typeof p.input.sessionId !== 'string' || !p.input.sessionId)
    )
      return null
    if (
      p.action === 'subscribeBatch' &&
      (op.mode !== 'batch' ||
        op.sessionId !== null ||
        op.adFinished ||
        p.input.requestId !== op.prepareRequestId ||
        !Number.isSafeInteger(p.input.expectedVersion) ||
        p.input.expectedVersion < 0 ||
        p.input.occurrence.utcOffsetMinutes !== op.occurrence.utcOffsetMinutes)
    )
      return null
    if (p.action === 'authorize' && ![10800, 3600, 600].includes(p.input.leadSeconds)) return null
  }
  return JSON.parse(JSON.stringify(op)) as ReminderLocalOperation
}
export const createMajorEventReminderController = (options: Options) => {
  const { service, platform, storage, now, requestId } = options
  const state: ReminderControllerState = {
    occurrence: null,
    config: null,
    subscription: null,
    rewards: {},
    subscriptions: {},
    ready: false,
    busy: false,
    subscribingKey: '',
    unconfirmed: false,
    message: '',
  }
  let operation: ReminderLocalOperation | null = null
  let destroyed = false
  let readVisit: Visit | undefined
  let operationVisit: Visit | undefined
  const initialVisit = foreground()
  let runningVisit = initialVisit
  let unverifiedAd = ''
  let refreshAfterReturn = false
  let running: Promise<void> | undefined
  const active = () => !destroyed && inVisit(runningVisit)
  const resetDisplay = () => {
    state.ready = false
    state.config = null
    state.subscription = null
    state.subscriptions = {}
    state.rewards = {}
    state.occurrence = null
    state.unconfirmed = false
    state.subscribingKey = ''
  }
  // 核實不等於消耗。只在原頁記住完整觀看回調，跨前台每次都重新比對同一儲存區、場次和雲端版本。
  const watched = new Map<
    string,
    {
      marker: ReturnType<typeof markLocalOperation>
      visit: Visit
      version: number
      templates: string
    }
  >()
  const discard = (key: string) => {
    const watchedItem = watched.get(key)
    watched.delete(key)
    delete state.rewards[key]
    if (watchedItem && ![...watched.values()].some((item) => item.marker === watchedItem.marker))
      watchedItem.marker?.release()
  }
  const hourTemplates = (config: ReminderBatchConfig) =>
    config.templates.filter((t) => t.leadSeconds === REMINDER_LEAD_SECONDS)
  const templateIds = (config: ReminderBatchConfig | null) =>
    config
      ? hourTemplates(config)
          .map((t) => t.templateId)
          .join('|')
      : ''
  let reusedTemplates = false
  let historyComplete = false
  let hasCapacity = true
  let checkedTarget: { key: string; at: number } | undefined
  const countActive = () =>
    Object.values(state.subscriptions).filter(
      (item) =>
        Number(item.key.split(':')[2]) > now() &&
        item.slots.some(
          (slot) =>
            slot.leadSeconds === REMINDER_LEAD_SECONDS &&
            (slot.dueAtUnixSeconds > now() ||
              ['pending', 'sending', 'unknown'].includes(slot.status)) &&
            ['pending', 'sending', 'unknown', 'authorized', 'unsubscribed'].includes(slot.status),
        ),
    ).length
  const reconcileCredit = (
    key: string,
    config: ReminderBatchConfig,
    exact: boolean,
    unavailable = false,
  ) => {
    const credit = watched.get(key)
    const retained = state.rewards[key]
    delete state.rewards[key]
    if (!credit || !(credit.marker ? credit.marker.matches() : inVisit(credit.visit))) return
    if (!exact && !historyComplete && !state.subscriptions[key]) return
    if ((state.subscriptions[key]?.version ?? 0) !== credit.version || controller.isChecked(key)) {
      discard(key)
      return
    }
    if (unavailable) return
    if (
      !config.enabled ||
      templateIds(config) !== credit.templates ||
      !hourTemplates(config).some((t) => Number(key.split(':')[2]) - t.leadSeconds > now())
    ) {
      discard(key)
      return
    }
    state.rewards[key] = true
    if (!retained) notice('本場影片已完成，請再次點按確認提醒。')
  }
  const applyList = (list: ReminderOutputs['list'], target?: string) => {
    state.subscriptions = Object.fromEntries(list.subscriptions.map((sub) => [sub.key, sub]))
    historyComplete = list.coverage?.historyComplete ?? list.subscriptions.length < 20
    hasCapacity =
      list.coverage?.available ?? (countActive() < 20 || (!!target && controller.isChecked(target)))
    if (target && state.config)
      for (const key of watched.keys())
        reconcileCredit(key, state.config, key === target && !!list.coverage)
    checkedTarget = undefined
  }
  let templateTime = 0
  let observed: string | undefined
  const sameOperation = () => {
    if (!operationVisit || !inVisit(operationVisit)) return false
    try {
      return fingerprint(storage.read()) === observed
    } catch {
      return false
    }
  }
  const readOperation = (visit: Visit) => {
    // 先解除舊前台的參照。讀取失敗與「該帳號沒有待辦」不同，未知格式也須保全原件。
    operation = null
    operationVisit = undefined
    state.occurrence = null
    state.unconfirmed = true
    try {
      const raw = storage.read()
      const decoded = readReminderLocalOperation(raw)
      if (decoded && initialVisit !== visit && !storage.accountScoped) return
      if (!decoded && raw !== null && raw !== undefined && raw !== '') return
      observed = fingerprint(raw)
      operation = decoded
      operationVisit = visit
      state.occurrence = decoded && { ...decoded.occurrence }
      state.unconfirmed = !!(decoded?.pending || decoded?.adFinished || decoded?.verification)
    } catch {
      // 只允許重新核對雲端清單。不能走一般業務錯誤的清理分支。
    }
  }
  readOperation(runningVisit)
  const emit = () => {
    if (!destroyed) options.onChange(state)
  }
  const persist = (next: ReminderLocalOperation | null) => {
    if (!active() || runningVisit !== operationVisit || !sameOperation())
      throw new ReminderReceiptStorageError(new Error('提醒紀錄已變更或無法讀取，請下拉重試。'))
    const value = fingerprint(next)
    storage.write(JSON.parse(value))
    observed = value
  }
  const save = () => persist(operation)
  const updateSubscription = (sub: ReminderSubscription) => {
    if (!operation || sub.key !== reminderKey(operation.occurrence))
      throw new ReminderServiceError('unconfirmed', '提醒場次回應不一致，請稍後確認。')
    state.subscriptions = { ...state.subscriptions, [sub.key]: sub }
    state.subscription = sub
  }
  const disableRegistration = () => {
    // 已知模板失效時只留下既有的取消權，不再用上一份模板發起授權。
    state.config = {
      enabled: false,
      templates: [],
      reason: '提醒設定已變更，請下拉更新後再試。',
      adUnitId: '',
    }
    for (const k of watched.keys()) discard(k)
    state.rewards = {}
    reusedTemplates = true
  }
  const listForTarget = async (key: string) =>
    service.invoke('list', { key, coverage: true }).catch((error) => {
      if (error instanceof ReminderServiceError && error.code === 'invalid-input')
        return service.invoke('list', {})
      throw error
    })
  const verificationMessage = '原場提醒結果待確認，目前仍可取消清單內的其他提醒。'
  const currentSubscription = async (key: string, minimumVersion: number, allowAbsent = false) => {
    let targeted = true
    const result = await service.invoke('list', { key }).catch((error) => {
      targeted = false
      if (error instanceof ReminderServiceError && error.code === 'invalid-input')
        return service.invoke('list', {}).catch(() => null)
      return null
    })
    const current = result?.subscriptions.find((item) => item.key === key)
    if (
      !targeted &&
      result &&
      !current &&
      result.subscriptions.length >= 20 &&
      sameOperation() &&
      active()
    ) {
      // 舊清單可確認其餘場次，但不能證明原場從未登記。不能因此鎖住其他取消操作。
      applyList(result)
      return undefined
    }
    if (
      allowAbsent &&
      !current &&
      result &&
      (targeted ? result.subscriptions.length === 0 : result.subscriptions.length < 20) &&
      sameOperation()
    )
      return null
    if (!current || current.version < minimumVersion || !sameOperation())
      throw new ReminderServiceError('unconfirmed', '本場提醒結果待確認，請下拉重新核對。')
    return current
  }
  const replay = async (recovering = true) => {
    const op = operation
    if (!op?.pending) return
    const pending = op.pending
    const parkVerification = () => {
      const verification = op.verification ?? {
        key: reminderKey(op.occurrence),
        requestId: pending.input.requestId,
      }
      const next = { ...op, pending: null, verification }
      persist(next)
      operation = next
      state.subscription = null
      state.unconfirmed = true
      disableRegistration()
      notice(verificationMessage)
      return false
    }
    if (pending.action === 'subscribeBatch') {
      state.subscribingKey = reminderKey(op.occurrence)
      emit()
    }
    let result: ReminderOutputs[Mutation]
    try {
      result = await service.invoke(pending.action, pending.input)
    } catch (error) {
      if (!active()) return false
      if (
        !(error instanceof ReminderServiceError) ||
        !(
          (pending.action === 'cancel' && error.code === 'version-conflict') ||
          (pending.action === 'subscribeBatch' &&
            (error.code === 'stale-session' || (recovering && error.code === 'disabled')))
        )
      )
        throw error
      // 衝突後只查原場，不拿最新版本自動覆蓋其他裝置的選擇。
      const key = reminderKey(op.occurrence)
      if (error.code === 'disabled') disableRegistration()
      const disabled = error.code === 'disabled'
      const current = await currentSubscription(
        key,
        pending.input.expectedVersion + (disabled ? 0 : 1),
        disabled && pending.input.expectedVersion === 0,
      )
      if (!active()) return false
      if (current === undefined) return parkVerification()
      if (current) updateSubscription(current)
      else {
        delete state.subscriptions[key]
        state.subscription = null
      }
      op.pending = null
      discard(key)
      save()
      state.unconfirmed = !!op.verification
      const remaining = current?.slots.filter(
        (s) => s.leadSeconds === REMINDER_LEAD_SECONDS && s.status === 'pending',
      ).length
      notice(
        remaining
          ? `本場狀態已更新，尚有 ${remaining} 次待發提醒。請重新確認後再操作。`
          : '本場狀態已更新，已無待發提醒。',
      )
      return false
    }
    if (!active()) return
    // 同號重播只能證明原操作曾完成。未核對到當前記錄前保留原編號。
    const sub =
      recovering && (pending.action === 'subscribeBatch' || pending.action === 'cancel')
        ? await currentSubscription(reminderKey(op.occurrence), result.subscription.version)
        : result.subscription
    if (!active()) return
    if (sub === undefined) return parkVerification()
    if (!sub) throw new ReminderServiceError('unconfirmed', '本場提醒結果待確認。')
    updateSubscription(sub)
    if ('sessionId' in result) op.sessionId = result.sessionId
    op.pending = null
    if (pending.action === 'completeAd' || pending.action === 'activate') {
      op.adFinished = false
      // 只有同場服務端完成確認才能消耗本機收據；不可轉給其他場次。
      op.receipts = op.receipts?.filter(
        (receipt) => reminderKey(receipt.occurrence) !== result.subscription.key,
      )
    }
    if (
      pending.action === 'subscribeBatch' ||
      pending.action === 'activateAuthorized' ||
      pending.action === 'cancel'
    ) {
      discard(result.subscription.key)
    }
    if (pending.action === 'cancel') op.sessionId = null
    state.unconfirmed = op.adFinished || !!op.verification
    save()
    return true
  }
  const mutate = async (pending: PendingOperation) => {
    if (!active() || !operation) return
    operation.pending = pending
    state.unconfirmed = true
    save()
    return replay(false)
  }
  const retire = (error: unknown): boolean => {
    if (
      !active() ||
      !operation ||
      !(error instanceof ReminderServiceError) ||
      ![
        'expired',
        'missed',
        'data-changed',
        'stale-session',
        'not-found',
        'authorization-required',
        'invalid-occurrence',
      ].includes(error.code)
    )
      return false
    const op = operation
    let receipts = op.receipts
    if (
      op.adFinished &&
      !op.receipts?.some(
        (receipt) => reminderKey(receipt.occurrence) === reminderKey(op.occurrence),
      )
    ) {
      receipts = [...(op.receipts ?? [])]
      // 收據容量有界；只淘汰已開始場次的歷史收據，仍有效的完整廣告不可丟棄。
      if (receipts.length >= MAX_AD_RECEIPTS) {
        const expired = receipts.findIndex(
          (receipt) => receipt.occurrence.triggerAtUnixSeconds <= now(),
        )
        if (expired < 0) throw new Error('完整廣告收據已滿，請先恢復原場提醒。')
        receipts.splice(expired, 1)
      }
      receipts.push({
        occurrence: { ...op.occurrence },
        ...(op.mode ? { mode: op.mode } : {}),
        prepareRequestId: op.prepareRequestId,
        sessionId: op.sessionId,
        completionRequestId:
          op.pending?.action === 'completeAd' ? op.pending.input.requestId : null,
        reason: error.code,
      })
    }
    const retired = { ...op, receipts, pending: null, sessionId: null, adFinished: false }
    // 先持久化才替換活動操作；寫入失敗時仍保留原待確認參數及完整廣告。
    try {
      persist(retired)
    } catch (error) {
      throw new ReminderReceiptStorageError(error)
    }
    operation = retired
    state.unconfirmed = false
    const hasReceipt = receipts?.some(
      (receipt) => reminderKey(receipt.occurrence) === reminderKey(op.occurrence),
    )
    if (error.code === 'missed' && !hasReceipt) {
      notice(cutoffMessage)
      return true
    }
    notice(
      `${error.message}；${hasReceipt ? '已保留原場完整廣告紀錄，可繼續操作其他場次。' : '原操作已停止，可重新操作提醒。'}`,
    )
    return true
  }
  const storageFailure = (error: unknown) => {
    state.unconfirmed = !!operation && (operation.adFinished || operation.pending !== null)
    notice(error instanceof Error ? error.message : '完整廣告紀錄無法保存，請稍後再試。')
  }
  const failure = (error: unknown) => {
    if (!active()) return
    if (error instanceof ReminderServiceError && error.code === 'limit') {
      hasCapacity = false
      checkedTarget = undefined
    }
    if (error instanceof ReminderReceiptStorageError) {
      state.ready = false
      storageFailure(error)
      return
    }
    if (
      error instanceof ReminderServiceError &&
      operation?.pending?.action === 'subscribeBatch' &&
      [
        'disabled',
        'authorization-required',
        'data-changed',
        'invalid-input',
        'invalid-template',
        'unauthorized',
      ].includes(error.code)
    ) {
      disableRegistration()
    }
    try {
      if (retire(error)) return
    } catch (storageError) {
      storageFailure(storageError)
      return
    }
    const uncertain =
      error instanceof ReminderServiceError &&
      (error.code === 'unconfirmed' || error.code === 'network')
    state.unconfirmed =
      !!operation && (operation.adFinished || (uncertain && operation.pending != null))
    if (error instanceof ReminderAdError && options.onAdDiagnostic) {
      state.message = error.message
      options.onAdDiagnostic(error)
    } else notice(error instanceof Error ? error.message : '提醒服務暫時無法使用，請稍後再試。')
    if (!uncertain && operation) {
      operation.pending = null
      if (
        error instanceof ReminderServiceError &&
        ['stale-session', 'expired', 'data-changed', 'authorization-required'].includes(error.code)
      )
        operation.sessionId = null
      try {
        save()
      } catch {
        // 保留原待確認操作，下一次刷新以相同編號重放。
      }
    }
  }
  const notice = (message: string) => {
    if (!destroyed) {
      state.message = message
      options.onNotice?.(message)
    }
  }
  const run = (work: () => Promise<void>): Promise<void> => {
    if (destroyed || state.busy) return Promise.resolve()
    runningVisit = foreground()
    if (!runningVisit.visible) return Promise.resolve()
    if (operationVisit !== runningVisit) resetDisplay()
    state.busy = true
    state.message = ''
    emit()
    running = (async () => {
      try {
        await work()
      } catch (error) {
        failure(error)
      } finally {
        if (!active()) resetDisplay()
        state.subscribingKey = ''
        state.busy = false
        const pending = refreshAfterReturn
        refreshAfterReturn = false
        if (pending && !destroyed && foreground().visible) await run(() => load(true))
        else emit()
      }
    })()
    return running
  }
  const change = (work: () => Promise<void>) => {
    const visit = foreground()
    if (changing.has(visit.id)) {
      notice('提醒操作處理中，請稍後再試。')
      return Promise.resolve()
    }
    const release = hold(visit)
    return run(work).finally(release)
  }
  const load = async (force = false): Promise<void> => {
    const visit = foreground()
    const previous = changing.get(visit.id)
    if (previous) {
      state.ready = false
      await previous
      if (active()) return load(true)
      return
    }
    if (operationVisit !== visit || !sameOperation()) readOperation(visit)
    const storageReady = operationVisit === visit
    const recovering = !storageReady || !!operation?.pending || !!operation?.adFinished
    state.ready = false
    state.config = null
    state.subscriptions = {}
    state.subscription = null
    emit()
    const release = recovering && storageReady ? hold(visit) : null
    // 原v1操作按原requestId先恢復；確定失效改存原場收據，不讓舊操作永久鎖頁。
    try {
      if (operation?.pending) await replay()
      if (!active()) return
      if (operation?.adFinished) {
        if (!operation.sessionId)
          await mutate({
            action: operation.mode === 'batch' ? 'prepareBatch' : 'prepare',
            input: {
              occurrence: { ...operation.occurrence },
              requestId: operation.prepareRequestId,
            },
          })
        if (operation.sessionId)
          await mutate({
            action: 'completeAd',
            input: { sessionId: operation.sessionId, requestId: requestId() },
          })
      }
    } catch (error) {
      if (!retire(error)) throw error
    } finally {
      release?.()
    }
    if (!active()) return
    // 恢復操作完成後，兩個唯讀請求互不依賴；全部確認後才開放操作。
    const result = service.readDisplay
      ? await service.readDisplay(force || recovering)
      : await Promise.all([
          service.invoke('getBatchConfig', {}),
          service.invoke('list', { coverage: true }),
        ]).then(([config, list]) => ({ config, list, checkedAt: Date.now(), reused: false }))
    if (destroyed || !inVisit(visit)) return
    const { config, list } = result
    reusedTemplates = result.reused
    templateTime = result.checkedAt
    readVisit = visit
    state.config = config
    applyList(list)
    for (const key of Object.keys(state.rewards)) {
      if (controller.isChecked(key) || Number(key.split(':')[2]) <= now()) delete state.rewards[key]
    }
    state.subscription = state.occurrence
      ? (state.subscriptions[reminderKey(state.occurrence)] ?? null)
      : null
    if (!storageReady) {
      notice('暫時無法核對提醒紀錄，請下拉重試。')
      return
    }
    if (operation?.verification) {
      const key = operation.verification.key
      let confirmed = !!state.subscriptions[key]
      if (!confirmed && list.coverage) {
        const exact = await service.invoke('list', { key }).catch(() => null)
        if (!active() || !sameOperation()) return
        const matched = exact?.subscriptions.find((item) => item.key === key)
        if (matched) state.subscriptions[key] = matched
        confirmed = !!matched || exact?.subscriptions.length === 0
      }
      if (confirmed) {
        const next = { ...operation }
        delete next.verification
        persist(next)
        operation = next
        state.unconfirmed = false
      } else {
        state.unconfirmed = true
        disableRegistration()
        notice(verificationMessage)
        state.ready = true
        return
      }
    }
    for (const [key, credit] of watched) {
      // 被裁切的歷史不能當成版本 0。只有仍屬於這個帳戶的完整觀看才重新查對。
      let exact = false
      if (!historyComplete && !state.subscriptions[key] && credit.marker?.matches()) {
        const match = await service.invoke('list', { key }).catch(() => null)
        if (!active() || !sameOperation()) return
        const found = match?.subscriptions.find((sub) => sub.key === key)
        if (found) state.subscriptions[key] = found
        exact = !!match
      }
      reconcileCredit(
        key,
        config,
        exact,
        'configUnavailable' in result && result.configUnavailable === true,
      )
    }
    state.ready = true
    if (config.enabled && config.templates.length && subscriptionAdUnits.majorEvent)
      platform.preloadAd?.(subscriptionAdUnits.majorEvent)
  }
  const notifySubscribed = () => {
    const hour = state.subscription?.slots.find((s) => s.leadSeconds === REMINDER_LEAD_SECONDS)
    notice(
      hour?.status === 'pending'
        ? '本場已開通 1 次提醒：開始前 1 小時。'
        : hour?.status === 'sending' || hour?.status === 'unknown'
          ? '本場無待發提醒，已開始發送的通知可能仍會收到。'
          : hour?.status === 'cancelled'
            ? '本場提醒已取消。'
            : '本場提醒時點已過，不補發通知。',
    )
  }
  const controller = {
    state,
    isChecked(key: string): boolean {
      const sub = state.subscriptions[key]
      return (
        Number(key.split(':')[2]) > now() &&
        !!sub?.slots.some(
          (slot) =>
            slot.leadSeconds === REMINDER_LEAD_SECONDS &&
            ['pending', 'sending', 'unknown'].includes(slot.status),
        )
      )
    },
    refresh(force = false): Promise<void> {
      if (state.busy && !inVisit(runningVisit)) {
        // onShow 可能早於原生授權、廣告或上次讀取的回包。只排一次核對，不重啟操作。
        resetDisplay()
        refreshAfterReturn = true
        emit()
        return running ?? Promise.resolve()
      }
      return run(() => load(force))
    },
    toggle(occurrence: ReminderOccurrence): Promise<void> {
      if (destroyed || state.busy) return Promise.resolve()
      if (readVisit && !inVisit(readVisit)) return run(() => load(true))
      if (!state.ready) {
        notice(state.message || '提醒狀態尚未載入，請稍後再試。')
        return Promise.resolve()
      }
      if (!sameOperation()) return run(() => load(true))
      // 同場回應遺失時沿用原操作編號，避免重新授權、看廣告或重建任務。
      if (
        operation?.pending?.action === 'subscribeBatch' &&
        reminderKey(operation.occurrence) === reminderKey(occurrence)
      ) {
        return change(async () => {
          if ((await replay()) && active()) notifySubscribed()
        })
      }
      if (operation?.pending || operation?.adFinished) {
        notice('上一個提醒操作尚待確認，請回到頁面重新確認。')
        return Promise.resolve()
      }
      const snapshot = {
        ...(occurrence.utcOffsetMinutes === undefined
          ? {}
          : { utcOffsetMinutes: occurrence.utcOffsetMinutes }),
        zoneId: occurrence.zoneId,
        eventTypeId: occurrence.eventTypeId,
        triggerAtUnixSeconds: occurrence.triggerAtUnixSeconds,
      }
      const key = reminderKey(snapshot)
      const sub = state.subscriptions[key]
      const cancel = controller.isChecked(key)
      if (!cancel && snapshot.triggerAtUnixSeconds - REMINDER_LEAD_SECONDS <= now()) {
        notice(cutoffMessage)
        return Promise.resolve()
      }
      if (!cancel && operation?.verification) return run(() => load(true))
      if (!cancel && service.readDisplay && !isRecent(templateTime, 300_000)) {
        return run(async () => {
          await load(true)
          if (active()) notice('提醒設定已更新，請再次點按確認。')
        })
      }
      if (!cancel && !state.config?.enabled) {
        notice(state.config?.reason ?? '微信提醒尚未開放。')
        return Promise.resolve()
      }
      if (!cancel && unverifiedAd === key) {
        unverifiedAd = ''
        notice('上次影片已完成，但暫時無法核對。若要重新觀看，請再點一次。')
        return Promise.resolve()
      }
      const config = state.config
      const validTemplates = () =>
        config && snapshot.triggerAtUnixSeconds - REMINDER_LEAD_SECONDS > now()
          ? hourTemplates(config)
          : []
      if (!cancel && !validTemplates().length) {
        notice(cutoffMessage)
        return Promise.resolve()
      }
      // 歷史清單截斷或名額可能用盡時，先核對本人本場。下一次點擊才可同步發起原生授權。
      const verified = checkedTarget?.key === key && isRecent(checkedTarget.at, 30_000)
      const activeCount = countActive()
      if (
        !cancel &&
        !verified &&
        (!hasCapacity || activeCount >= 20 || (!sub && !historyComplete))
      ) {
        return change(async () => {
          const list = await listForTarget(key)
          if (!active() || !sameOperation()) return
          applyList(list, key)
          state.occurrence = snapshot
          state.subscription = state.subscriptions[key] ?? null
          if (controller.isChecked(key)) {
            notifySubscribed()
            return
          }
          if (!list.coverage && !state.subscription && !historyComplete) {
            notice('目前版本暫時無法核對清單外的場次，請更新提醒服務後再試。')
            return
          }
          if (!hasCapacity) {
            notice('最多可辦理20場尚未完成的大流行提醒。')
            return
          }
          checkedTarget = { key, at: Date.now() }
          notice('已核對本場提醒，請再點一次開始授權。')
        })
      }
      checkedTarget = undefined
      const receipts = operation?.receipts ?? []
      state.occurrence = snapshot
      state.subscription = sub ?? null
      return change(async () => {
        if (cancel) {
          operation = {
            version: 1,
            mode: 'batch',
            ...(operation?.verification ? { verification: operation.verification } : {}),
            receipts,
            occurrence: snapshot,
            prepareRequestId: requestId(),
            sessionId: null,
            adFinished: false,
            pending: null,
          }
          const cancelled = await mutate({
            action: 'cancel',
            input: { key, expectedVersion: sub!.version, requestId: requestId() },
          })
          if (!active() || !cancelled) return
          notice(
            state.subscription?.slots.some((s) => ['sending', 'unknown'].includes(s.status))
              ? '已取消尚未發送的提醒；已開始發送的項目可能仍會收到。'
              : '本場尚未發送的提醒已取消。',
          )
          return
        }
        // 授權必須在點擊時同步發起。觀看期間不寫入雲端，也不提前打開開關。
        const results = await platform.subscribeBatch(validTemplates().map((t) => t.templateId))
        if (!active()) return
        const authorized = validTemplates()
        if (!authorized.length) {
          notice(cutoffMessage)
          return
        }
        if (!authorized.every((t) => results[t.templateId] === 'accept')) {
          notice(
            authorized.some((t) => results[t.templateId] === 'error')
              ? '微信授權未完成，請點按重試。'
              : '提醒未開通，請至右上角「…」→設置→訂閱消息開啟。',
          )
          return
        }
        // 名額接近用盡時，授權期間可能已有另一部裝置辦理。廣告前再查，不自動改用新版本。
        if (activeCount >= 19) {
          const latest = await listForTarget(key)
          if (!active() || !sameOperation()) return
          applyList(latest, key)
          state.subscription = state.subscriptions[key] ?? null
          if (!latest.coverage && !state.subscription && !historyComplete) {
            notice('暫時無法核對本場名額，請下拉更新。')
            return
          }
          if (!hasCapacity) {
            notice('最多可辦理20場尚未完成的大流行提醒。')
            return
          }
          if (
            (state.subscription?.version ?? 0) !== (sub?.version ?? 0) ||
            controller.isChecked(key)
          ) {
            discard(key)
            notice('本場狀態已更新，請重新確認。')
            return
          }
          if (!validTemplates().length) {
            notice(cutoffMessage)
            return
          }
        }
        // 原生授權必須由點擊同步觸發。沿用的模板在觀看影片前再與雲端核對。
        if (service.readDisplay && (reusedTemplates || !isRecent(templateTime, 300_000))) {
          const confirmed = await service.invoke('getBatchConfig', {}).catch((error) => {
            if (active()) {
              state.ready = false
              state.config = null
            }
            throw error
          })
          if (!active()) return
          if (!confirmed.enabled || templateIds(confirmed) !== templateIds(state.config)) {
            state.ready = false
            state.config = null
            discard(key)
            notice('提醒設定已變更，請下拉更新後再試。')
            return
          }
          reusedTemplates = false
          templateTime = Date.now()
          if (!validTemplates().length) {
            notice(cutoffMessage)
            return
          }
        }
        if (!state.rewards[key]) {
          const existing = [...watched.values()].find((entry) => entry.marker?.matches())?.marker
          const marker = existing ?? markLocalOperation('event-ad')
          const result = await watchSubscriptionAd(platform, 'majorEvent').catch((error) => {
            if (!existing) marker?.release()
            throw error
          })
          if (!destroyed && result.completed && (marker || active())) {
            watched.set(key, {
              marker,
              visit: runningVisit,
              version: sub?.version ?? 0,
              templates: templateIds(config),
            })
          } else if (!existing) marker?.release()
          if (!active()) {
            if (!destroyed && result.completed && !marker) unverifiedAd = key
            return
          }
          if (!result.completed) {
            notice(result.message)
            return
          }
          state.rewards[key] = true
        }
        // 同頁登記失敗可沿用本場觀看紀錄，只提交仍有效且本次獲准的時點。
        const valid = authorized.filter(
          (t) => snapshot.triggerAtUnixSeconds - t.leadSeconds > now(),
        )
        if (!valid.length) {
          discard(key)
          notice(cutoffMessage)
          return
        }
        operation = {
          version: 1,
          mode: 'batch',
          receipts,
          occurrence: snapshot,
          prepareRequestId: requestId(),
          sessionId: null,
          adFinished: false,
          pending: null,
        }
        const subscribed = await mutate({
          action: 'subscribeBatch',
          input: {
            occurrence: snapshot,
            requestId: operation.prepareRequestId,
            templateIds: valid.map((t) => t.templateId),
            expectedVersion: sub?.version ?? 0,
          },
        })
        if (!active() || !subscribed) return
        notifySubscribed()
      })
    },
    destroy() {
      destroyed = true
      for (const key of watched.keys()) discard(key)
      platform.destroy()
    },
  }
  return controller
}
export type MajorEventReminderController = ReturnType<typeof createMajorEventReminderController>
