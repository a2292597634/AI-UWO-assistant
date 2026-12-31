const { createHash, randomUUID } = require('node:crypto')
const { STORED_LEADS, LEADS, availableLeads, occurrenceKey, validOccurrence } = require('./policy')
const { validateConfig, validateBatchConfig } = require('./config')
const RETENTION_SECONDS = 30 * 86400
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const subIdFor = (owner, key) => hash(owner, key)
const jobIdFor = (subId, lead) => hash(subId, lead)
// 舊版會保留未知欄位卻截斷 recent。僅信任與當前兩份索引相符的完整標記。
const validIndex = (index) =>
  !index ||
  [index.active, index.recent].every((items) => Array.isArray(items) && items.length <= 20)
const historyStamp = (index) => hash(index.active, index.recent)
const completeHistory = (index) =>
  !index || (index.historyComplete === true && index.historyStamp === historyStamp(index))
const slotStatuses = new Set([
  'unsubscribed',
  'authorized',
  'pending',
  'sending',
  'sent',
  'failed',
  'unknown',
  'missed',
  'cancelled',
])
// 驗證身份、場次與公開槽位，避免一筆異常使客戶端拒收整份清單。
function readable(sub, owner, id) {
  const event = sub?.occurrence
  return (
    sub?.ownerUid === owner &&
    sub.id === id &&
    event &&
    typeof event.zoneId === 'string' &&
    !!event.zoneId &&
    !event.zoneId.includes(':') &&
    typeof event.eventTypeId === 'string' &&
    !!event.eventTypeId &&
    !event.eventTypeId.includes(':') &&
    Number.isSafeInteger(event.triggerAtUnixSeconds) &&
    event.triggerAtUnixSeconds > 0 &&
    sub.key === occurrenceKey(event) &&
    sub.key.length <= 200 &&
    subIdFor(owner, sub.key) === id &&
    Number.isSafeInteger(sub.version) &&
    sub.version >= 0 &&
    typeof sub.adCompleted === 'boolean' &&
    Array.isArray(sub.slots) &&
    sub.slots.length === STORED_LEADS.length &&
    STORED_LEADS.every((lead, i) => {
      const slot = sub.slots[i]
      return (
        slot?.leadSeconds === lead &&
        slot.dueAtUnixSeconds === event.triggerAtUnixSeconds - lead &&
        slotStatuses.has(slot.status)
      )
    })
  )
}
function unavailable() {
  reject('network', '暫時無法核對提醒紀錄，請稍後再試')
}
const publicSubscription = (sub, now) => ({
  key: sub.key,
  version: sub.version,
  adCompleted: sub.adCompleted,
  slots: sub.slots.map(({ leadSeconds, dueAtUnixSeconds, status }) => ({
    leadSeconds,
    dueAtUnixSeconds,
    status:
      !LEADS.includes(leadSeconds) && ['unsubscribed', 'authorized', 'pending'].includes(status)
        ? 'cancelled'
        : ['unsubscribed', 'authorized'].includes(status) && dueAtUnixSeconds <= now
          ? 'missed'
          : status,
  })),
})
// 只允許本站明確拒絕的業務錯誤離開交易。SDK 的 code 不能證明交易未提交。
class ReminderRejection extends Error {}
function reject(code, message) {
  throw Object.assign(new ReminderRejection(message), { code })
}
const fieldsByAction = {
  getConfig: [],
  getBatchConfig: ['leadSeconds'],
  subscribeBatch: ['occurrence', 'templateIds', 'expectedVersion', 'requestId'],
  prepareBatch: ['occurrence', 'requestId'],
  authorizeBatch: ['sessionId', 'templateIds', 'requestId'],
  list: ['key', 'coverage'],
  prepare: ['occurrence', 'requestId'],
  authorize: ['sessionId', 'leadSeconds', 'requestId'],
  completeAd: ['sessionId', 'requestId'],
  activate: ['sessionId', 'requestId'],
  activateAuthorized: ['sessionId', 'requestId'],
  cancel: ['key', 'expectedVersion', 'requestId'],
}
const stableJson = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  )

function createService(
  repo,
  {
    reference,
    fingerprint,
    config,
    allowDirect = false,
    now = () => Math.floor(Date.now() / 1000),
  },
) {
  const publicConfig = validateConfig(config)
  const batchConfig = validateBatchConfig(config)
  const assertCurrent = (sub, session, owner, time) => {
    if (
      !sub ||
      !session ||
      sub.ownerUid !== owner ||
      session.ownerUid !== owner ||
      session.subId !== sub.id
    )
      reject('not-found', '找不到本人的提醒流程')
    if (
      session.fingerprint !== fingerprint ||
      sub.fingerprint !== fingerprint ||
      !validOccurrence(reference, sub.occurrence)
    )
      reject('data-changed', '日程資料已變更，原提醒已停止')
    if (session.epoch !== sub.epoch) reject('stale-session', '提醒流程已更新，請重新打開本場操作')
    if (sub.occurrence.triggerAtUnixSeconds <= time) reject('expired', '本場大流行已開始')
  }
  const occupiesPlace = (sub, time) =>
    sub &&
    sub.occurrence.triggerAtUnixSeconds > time &&
    sub.slots.some(
      (slot) =>
        LEADS.includes(slot.leadSeconds) &&
        (slot.dueAtUnixSeconds > time || ['pending', 'sending', 'unknown'].includes(slot.status)) &&
        ['unsubscribed', 'authorized', 'pending', 'sending', 'unknown'].includes(slot.status),
    )
  /** prepare 與恢復共用 owner 鎖；被修剪的場次須重新取得名額才可變回有效待辦。 */
  async function ensureOwnerActive(tx, owner, id, time, pruneOnlyWhenFull = false) {
    const previousIndex = await tx.get('owners', hash(owner))
    const index = previousIndex || {
      ownerUid: owner,
      active: [],
      recent: [],
    }
    index.historyComplete = completeHistory(previousIndex)
    // 清單查詢與寫入之間仍可發生變化。只核對本人索引，最多 20 筆活躍及 20 筆近期。
    if (!validIndex(index)) unavailable()
    const stillActive = []
    const prune = !pruneOnlyWhenFull || index.active.length >= 20
    for (const existingId of new Set([...index.active, ...index.recent])) {
      const existing = await tx.get('subscriptions', existingId)
      if (existing && !readable(existing, owner, existingId)) unavailable()
      if (!index.active.includes(existingId)) continue
      if (!prune || occupiesPlace(existing, time)) stillActive.push(existingId)
      else {
        const recent = [existingId, ...index.recent.filter((item) => item !== existingId)]
        if (recent.length > 20) index.historyComplete = false
        index.recent = recent.slice(0, 20)
      }
    }
    index.active = stillActive
    if (!index.active.includes(id)) {
      if (index.active.length >= 20) reject('limit', '最多可辦理20場尚未完成的大流行提醒')
      index.active.push(id)
      index.recent = index.recent.filter((item) => item !== id)
    }
    index.historyStamp = index.historyComplete ? historyStamp(index) : null
    await tx.put('owners', hash(owner), index)
  }
  async function bindTemplates(tx, owner, sub, session, templateIds, time, ownerChecked = false) {
    const templates = session.templates
    if (
      !Array.isArray(templateIds) ||
      new Set(templateIds).size !== templateIds.length ||
      templateIds.some((id) => !templates.some((t) => t.templateId === id))
    )
      reject('invalid-input', '批次模板授權參數無效')
    const required = templates.filter(
      (t) =>
        LEADS.includes(t.leadSeconds) && sub.occurrence.triggerAtUnixSeconds - t.leadSeconds > time,
    )
    if (!required.length) reject('missed', '本場已過開場前 1 小時的訂閱期限')
    if (required.some((t) => !templateIds.includes(t.templateId)))
      reject('authorization-required', '請完整接受所有尚未錯過的提醒授權')
    if (!ownerChecked) await ensureOwnerActive(tx, owner, sub.id, time)
    for (const template of required) {
      const slot = sub.slots.find((item) => item.leadSeconds === template.leadSeconds)
      if (!['unsubscribed', 'cancelled', 'failed', 'authorized'].includes(slot.status)) continue
      if (slot.status === 'authorized' && slot.templateId === template.templateId) continue
      slot.templateId = template.templateId
      slot.authorized = true
      slot.generation += 1
      slot.status = 'authorized'
      sub.version += 1
    }
    session.batchAuthorized = true
  }
  async function activateSlots(tx, owner, sub, session, action, time, ownerChecked = false) {
    if (session.mode === 'batch' && !session.batchAuthorized)
      reject('authorization-required', '請先完整接受本場批次提醒授權')
    if (action === 'activateAuthorized') {
      if (session.expiresAt <= time) reject('expired', '提醒授權流程已過期')
      // 僅檢查本次可建立或恢復的槽；既有待發及不可重送槽保留原模板與任務。
      if (
        session.templates.some((template) => {
          if (
            !LEADS.includes(template.leadSeconds) ||
            sub.occurrence.triggerAtUnixSeconds - template.leadSeconds <= time
          )
            return false
          const slot = sub.slots.find((item) => item.leadSeconds === template.leadSeconds)
          if (slot && ['pending', 'sending', 'unknown', 'sent'].includes(slot.status)) return false
          return !slot?.authorized || slot.templateId !== template.templateId
        })
      )
        reject('authorization-required', '請完整接受所有尚未錯過的提醒授權')
    }
    if (action === 'activate' && !sub.adCompleted) reject('ad-required', '請先完整觀看本場激勵廣告')
    if (
      !sub.slots.some(
        (slot) =>
          LEADS.includes(slot.leadSeconds) &&
          slot.authorized &&
          (action === 'completeAd' || slot.dueAtUnixSeconds > time) &&
          ['authorized', 'pending', 'cancelled'].includes(slot.status),
      )
    )
      reject('authorization-required', '請先授權至少一個尚未錯過的提醒時點')
    if (!ownerChecked) await ensureOwnerActive(tx, owner, sub.id, time)
    // 普通激勵廣告僅有前端回調；本欄位不是服務端驗簽的觀看證明。
    if (action === 'completeAd') sub.adCompleted = true
    for (const slot of sub.slots) {
      if (
        !LEADS.includes(slot.leadSeconds) ||
        !slot.authorized ||
        !['authorized', 'cancelled'].includes(slot.status)
      )
        continue
      if (slot.dueAtUnixSeconds <= time) {
        slot.status = 'missed'
        continue
      }
      const id = jobIdFor(sub.id, slot.leadSeconds)
      const oldJob = await tx.get('jobs', id)
      if (oldJob && ['sent', 'sending', 'unknown'].includes(oldJob.status)) {
        slot.status = oldJob.status
        continue
      }
      slot.status = 'pending'
      await tx.put('jobs', id, {
        id,
        subId: sub.id,
        ownerUid: owner,
        templateId: slot.templateId || config.templateId,
        ...(action === 'activateAuthorized'
          ? { activationMode: 'authorization-only', activationEpoch: sub.epoch }
          : {}),
        fingerprint,
        occurrence:
          session.utcOffsetMinutes === undefined
            ? sub.occurrence
            : { ...sub.occurrence, utcOffsetMinutes: session.utcOffsetMinutes },
        leadSeconds: slot.leadSeconds,
        generation: slot.generation,
        dueAt: slot.dueAtUnixSeconds,
        nextRunAt: slot.dueAtUnixSeconds,
        status: 'pending',
        attempts: 0,
        createdAt: time,
        updatedAt: time,
        expiresAt: sub.expiresAt,
      })
    }
    sub.version += 1
  }
  async function dispatch(action, input = {}, owner) {
    try {
      if (!fieldsByAction[action]) reject('invalid-action', '不支援的提醒操作')
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some((key) => !fieldsByAction[action].includes(key))
      )
        reject('invalid-input', '提醒參數無效')
      if (action === 'getConfig') return { ok: true, data: publicConfig }
      if (action === 'getBatchConfig') {
        // 舊客戶端會校驗三份模板的格式。新版明確請求唯一可授權的時點。
        if (input.leadSeconds === undefined) return { ok: true, data: batchConfig }
        if (!LEADS.includes(input.leadSeconds)) reject('invalid-input', '提醒提前量無效')
        return {
          ok: true,
          data: {
            ...batchConfig,
            templates: batchConfig.templates.filter((t) => t.leadSeconds === input.leadSeconds),
          },
        }
      }
      if (typeof owner !== 'string' || !owner || owner.length > 128)
        reject('unauthorized', '請從微信小程序操作提醒')
      const time = now()
      if (action === 'list') {
        if (input.coverage !== undefined && input.coverage !== true)
          reject('invalid-input', '提醒查詢參數無效')
        if (
          input.key !== undefined &&
          (typeof input.key !== 'string' || !input.key || input.key.length > 200)
        )
          reject('invalid-input', '提醒場次無效')
        const data = await repo.transaction(async (tx) => {
          if (input.key && !input.coverage) {
            const id = subIdFor(owner, input.key)
            const sub = await tx.get('subscriptions', id)
            if (sub && !readable(sub, owner, id)) unavailable()
            return {
              subscriptions:
                sub?.ownerUid === owner && sub.key === input.key
                  ? [publicSubscription(sub, time)]
                  : [],
            }
          }
          const index = await tx.get('owners', hash(owner))
          const active = index?.active ?? []
          const target = input.key ? subIdFor(owner, input.key) : null
          // 先保留全部活躍項與指定場次，最近歷史不能把目標擠出清單。
          const ids = [
            ...new Set([...active, ...(target ? [target] : []), ...(index?.recent ?? [])]),
          ]
          const subscriptions = []
          let damaged = !validIndex(index) || ids.length > 41
          let used = 0
          let ownsPlace = false
          // 指定場次可能形成第 41 筆，仍須核對最後一筆是否損壞。
          for (const id of ids.slice(0, 41)) {
            const sub = await tx.get('subscriptions', id)
            if (!sub) continue
            if (!readable(sub, owner, id)) {
              if (!input.coverage || id === target) unavailable()
              damaged = true
              continue
            }
            if (active.includes(id) && occupiesPlace(sub, time)) {
              used++
              if (target === id) ownsPlace = true
            }
            if (subscriptions.length < 40) subscriptions.push(publicSubscription(sub, time))
          }
          if (input.coverage)
            return {
              subscriptions,
              coverage: {
                historyComplete: !damaged && completeHistory(index) && ids.length <= 40,
                available: !damaged && (ownsPlace || used < 20),
              },
            }
          return { subscriptions }
        })
        return { ok: true, data }
      }
      const subscribe = action === 'subscribeBatch'
      if ((subscribe || action === 'activateAuthorized') && allowDirect !== true)
        reject('disabled', '尚未開啟直接授權提醒')
      const selectedConfig =
        subscribe || ['prepareBatch', 'authorizeBatch', 'activateAuthorized'].includes(action)
          ? batchConfig
          : publicConfig
      if (
        action !== 'cancel' &&
        !(['completeAd', 'activate'].includes(action)
          ? publicConfig.enabled || batchConfig.enabled
          : selectedConfig.enabled)
      )
        reject('disabled', selectedConfig.reason)
      if (typeof input.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(input.requestId))
        reject('invalid-input', '操作編號無效')
      const operationId = hash(owner, input.requestId)
      const signature = stableJson({ action, input })
      const newSessionId = randomUUID()
      return await repo.transaction(async (tx) => {
        const previous = await tx.get('operations', operationId)
        if (previous) {
          if (previous.ownerUid !== owner || previous.signature !== signature)
            reject('request-conflict', '操作編號已用於其他提醒操作')
          const saved = previous.response
          // 歷史冪等回執不可讓已停用的時點再次顯示為待發。
          if (
            saved?.data?.subscription?.slots?.some(
              (s) =>
                !LEADS.includes(s.leadSeconds) &&
                ['pending', 'authorized', 'unsubscribed'].includes(s.status),
            )
          )
            return {
              ...saved,
              data: {
                ...saved.data,
                subscription: publicSubscription(saved.data.subscription, time),
              },
            }
          return saved
        }
        let sub
        let responseData
        if (subscribe || action === 'prepare' || action === 'prepareBatch') {
          const occurrence = input.occurrence
          const offset = occurrence?.utcOffsetMinutes
          if (
            offset !== undefined &&
            (!Number.isInteger(offset) || offset < -720 || offset > 840 || offset % 15 !== 0)
          )
            reject('invalid-occurrence', '無效的提醒時區')
          if (!validOccurrence(reference, occurrence))
            reject('invalid-occurrence', '大流行場次不符合權威日程')
          if (!availableLeads(time, occurrence.triggerAtUnixSeconds).length)
            reject('missed', '本場已過開場前 1 小時的訂閱期限')
          if (occurrence.triggerAtUnixSeconds > time + 379 * 3600)
            reject('invalid-occurrence', '場次超出可辦理範圍')
          const key = occurrenceKey(occurrence)
          const id = subIdFor(owner, key)
          await ensureOwnerActive(tx, owner, id, time, subscribe)
          sub = await tx.get('subscriptions', id)
          if (sub && !readable(sub, owner, id)) unavailable()
          if (subscribe) {
            if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)
              reject('invalid-input', '場次版本無效')
            if ((sub?.version ?? 0) !== input.expectedVersion)
              reject('stale-session', '提醒狀態已變更，請重新整理')
          }
          if (!sub) {
            sub = {
              id,
              ownerUid: owner,
              key,
              occurrence: {
                zoneId: occurrence.zoneId,
                eventTypeId: occurrence.eventTypeId,
                triggerAtUnixSeconds: occurrence.triggerAtUnixSeconds,
              },
              fingerprint,
              version: 1,
              epoch: 1,
              adCompleted: false,
              createdAt: time,
              expiresAt: occurrence.triggerAtUnixSeconds + RETENTION_SECONDS,
              slots: STORED_LEADS.map((leadSeconds) => ({
                leadSeconds,
                dueAtUnixSeconds: occurrence.triggerAtUnixSeconds - leadSeconds,
                status: LEADS.includes(leadSeconds) ? 'unsubscribed' : 'cancelled',
                authorized: false,
                generation: 0,
              })),
            }
          } else if (sub.fingerprint !== fingerprint)
            reject('data-changed', '日程資料已變更，原提醒已停止')
          const session = {
            ...(offset === undefined ? {} : { utcOffsetMinutes: offset }),
            ...(subscribe || action === 'prepareBatch'
              ? { mode: 'batch', templates: batchConfig.templates }
              : {}),
            ownerUid: owner,
            subId: id,
            fingerprint,
            epoch: sub.epoch,
            createdAt: time,
            expiresAt: sub.expiresAt,
          }
          if (subscribe) {
            // 同一交易內只檢查一次名額，三個步驟共用場次與模板快照。
            assertCurrent(sub, session, owner, time)
            await bindTemplates(tx, owner, sub, session, input.templateIds, time, true)
            await activateSlots(tx, owner, sub, session, 'activateAuthorized', time, true)
          } else {
            await tx.put('sessions', newSessionId, session)
          }
          sub.cleanupEligible = !sub.slots.some((slot) =>
            ['pending', 'sending', 'unknown'].includes(slot.status),
          )
          await tx.put('subscriptions', id, sub)
          responseData = {
            ...(subscribe ? {} : { sessionId: newSessionId }),
            subscription: publicSubscription(sub, time),
          }
        } else if (action === 'cancel') {
          if (
            typeof input.key !== 'string' ||
            input.key.length > 200 ||
            !Number.isSafeInteger(input.expectedVersion)
          )
            reject('invalid-input', '取消參數無效')
          sub = await tx.get('subscriptions', subIdFor(owner, input.key))
          if (!sub || sub.ownerUid !== owner) reject('not-found', '找不到本人的提醒')
          if (!readable(sub, owner, subIdFor(owner, input.key))) unavailable()
          if (sub.version !== input.expectedVersion)
            reject('version-conflict', '提醒狀態已更新，請重新確認')
          for (const slot of sub.slots) {
            if (['pending', 'authorized', 'unsubscribed'].includes(slot.status)) {
              slot.status = 'cancelled'
              const jobId = jobIdFor(sub.id, slot.leadSeconds)
              const job = await tx.get('jobs', jobId)
              if (job?.status === 'pending') {
                job.status = 'cancelled'
                job.updatedAt = time
                await tx.put('jobs', jobId, job)
              }
            }
          }
          sub.epoch += 1
          sub.version += 1
          sub.cleanupEligible = !sub.slots.some((slot) =>
            ['pending', 'sending', 'unknown'].includes(slot.status),
          )
          await tx.put('subscriptions', sub.id, sub)
          responseData = { subscription: publicSubscription(sub, time) }
        } else {
          if (typeof input.sessionId !== 'string' || input.sessionId.length > 100)
            reject('invalid-input', '流程編號無效')
          const session = await tx.get('sessions', input.sessionId)
          sub = session ? await tx.get('subscriptions', session.subId) : null
          assertCurrent(sub, session, owner, time)
          const sessionConfig = session.mode === 'batch' ? batchConfig : publicConfig
          if (!sessionConfig.enabled) reject('disabled', sessionConfig.reason)
          if (
            (['authorizeBatch', 'activateAuthorized'].includes(action) &&
              session.mode !== 'batch') ||
            (action === 'authorize' && session.mode === 'batch')
          )
            reject('invalid-session', '提醒授權流程類型不符')
          if (action === 'authorizeBatch') {
            await bindTemplates(tx, owner, sub, session, input.templateIds, time)
            await tx.put('sessions', input.sessionId, session)
          } else if (action === 'authorize') {
            if (!LEADS.includes(input.leadSeconds)) reject('invalid-input', '提醒提前量無效')
            const slot = sub.slots.find((item) => item.leadSeconds === input.leadSeconds)
            if (slot.dueAtUnixSeconds <= time) reject('missed', '該提醒時點已錯過')
            if (['unsubscribed', 'cancelled', 'failed'].includes(slot.status)) {
              await ensureOwnerActive(tx, owner, sub.id, time)
              slot.templateId = config.templateId
              slot.authorized = true
              slot.generation += 1
              slot.status = 'authorized'
              sub.version += 1
            }
          } else {
            await activateSlots(tx, owner, sub, session, action, time)
          }
          sub.cleanupEligible = !sub.slots.some((slot) =>
            ['pending', 'sending', 'unknown'].includes(slot.status),
          )
          await tx.put('subscriptions', sub.id, sub)
          responseData = { subscription: publicSubscription(sub, time) }
        }
        const response = { ok: true, data: responseData }
        await tx.put('operations', operationId, {
          ownerUid: owner,
          signature,
          response,
          expiresAt: sub.expiresAt,
        })
        return response
      })
    } catch (error) {
      if (error instanceof ReminderRejection)
        return { ok: false, code: error.code, message: error.message }
      return {
        ok: false,
        code: 'network',
        message: '伺服器暫時無法確認提醒狀態，請稍後查詢',
      }
    }
  }
  return { dispatch }
}
module.exports = { createService, hash, subIdFor, jobIdFor, publicSubscription, RETENTION_SECONDS }
