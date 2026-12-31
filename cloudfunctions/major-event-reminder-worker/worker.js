const { createHash, randomUUID } = require('node:crypto')
const { LEADS, STORED_LEADS, validOccurrence } = require('./shared/policy')
const {
  validateConfig,
  validateBatchConfig,
  resolveJobConfig,
  notificationData,
  resolveOwnerProfile,
  resolveSharedConfig,
} = require('./shared/config')
const lockIdFor = (owner, template) =>
  createHash('sha256')
    .update(JSON.stringify([owner, template]))
    .digest('hex')
const PROTECTED = ['pending', 'sending', 'unknown']
// 與登記端 jobIdFor 使用同一持久化鍵。傳入資料裡的 subId 和提前量都可能已損壞。
const matchesJobId = (job, lead) =>
  job.id ===
  createHash('sha256')
    .update(JSON.stringify([job.subId, lead]))
    .digest('hex')
const TERMINAL = ['sent', 'failed', 'missed', 'cancelled']
const documentId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200
const validSlots = (sub) =>
  Array.isArray(sub?.slots) &&
  sub.slots.length === STORED_LEADS.length &&
  STORED_LEADS.every(
    (lead) =>
      sub.slots.filter(
        (slot) =>
          slot?.leadSeconds === lead &&
          Number.isSafeInteger(slot.generation) &&
          typeof slot.status === 'string' &&
          Number.isSafeInteger(slot.dueAtUnixSeconds),
      ).length === 1,
  )
function validJob(job, id) {
  return (
    job.id === id &&
    documentId(job.subId) &&
    documentId(job.ownerUid) &&
    documentId(job.templateId) &&
    Number.isSafeInteger(job.generation) &&
    job.generation >= 0 &&
    Number.isSafeInteger(job.attempts) &&
    job.attempts >= 0 &&
    job.attempts < 3 &&
    Number.isSafeInteger(job.nextRunAt) &&
    Number.isSafeInteger(job.dueAt) &&
    STORED_LEADS.includes(job.leadSeconds) &&
    matchesJobId(job, job.leadSeconds) &&
    Number.isSafeInteger(job.occurrence?.triggerAtUnixSeconds) &&
    job.occurrence.triggerAtUnixSeconds === job.dueAt + job.leadSeconds
  )
}
// 5.0.1-beta.1 將微信明確的非零回覆拋為 CloudSDKError。-1 也可能來自傳輸層。
function confirmedRejection(error) {
  return error instanceof Error &&
    error.constructor?.name === 'CloudSDKError' &&
    typeof error.errMsg === 'string' &&
    error.code === undefined &&
    error.errcode === undefined &&
    (error.errCode === 43101 || error.errCode === 45009)
    ? { errCode: error.errCode }
    : null
}
function safeDeliveryDiagnostic(error) {
  const value = error && typeof error === 'object' ? error : {}
  const code = value.errCode ?? value.errcode
  const errCode = Number.isSafeInteger(code) ? code : undefined
  const networkCode = [
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
  ].includes(value.code)
    ? value.code
    : undefined
  // 僅辨認固定 SDK 錯誤類別；原文不儲存，也不影響重試判斷。
  const message =
    typeof value.errMsg === 'string'
      ? value.errMsg
      : typeof value.message === 'string'
        ? value.message
        : ''
  const reason = /missing wxCloudApiToken/i.test(message)
    ? 'missing-wx-cloud-api-token'
    : [48001, 48002].includes(errCode)
      ? 'permission-denied'
      : networkCode
        ? 'network-error'
        : errCode !== undefined
          ? 'sdk-error'
          : 'unknown'
  return {
    reason,
    ...(errCode !== undefined ? { errCode } : {}),
    ...(networkCode ? { networkCode } : {}),
  }
}
function createWorker(
  repo,
  {
    reference,
    fingerprint,
    config,
    send,
    now = () => Math.floor(Date.now() / 1000),
    timeoutMilliseconds = 20000,
  },
) {
  async function updateSlot(tx, job, status, expected) {
    if (!documentId(job.subId)) return
    const sub = await tx.get('subscriptions', job.subId)
    if (
      !validSlots(sub) ||
      sub.ownerUid !== job.ownerUid ||
      sub.id !== job.subId ||
      !Number.isSafeInteger(sub.version)
    )
      return
    const slot = sub.slots.find((item) => matchesJobId(job, item.leadSeconds))
    if (slot && slot.generation === job.generation && (!expected || slot.status === expected)) {
      slot.status = status
      sub.version += 1
      sub.cleanupEligible = !sub.slots.some((item) => PROTECTED.includes(item.status))
      await tx.put('subscriptions', job.subId, sub)
    }
  }
  // 單輪平台期限以秒計。預留交易回寫與收尾時間，再決定是否能開始一次完整投遞。
  function createBudget(deadline, duration) {
    // 先為掃描、交易與收尾各留一段時間。短時限同步縮短微信等待，長時限仍最多等待 20 秒。
    const reserve = Math.max(1, Math.min(5, duration / 5))
    const sendWindow = duration - 2 * reserve
    const sendTimeout = Math.min(timeoutMilliseconds, Math.floor(sendWindow * 1000))
    return {
      insufficient: sendWindow < 1,
      sendTimeout,
      canSend: () => sendWindow >= 1 && now() + sendTimeout / 1000 + reserve < deadline,
      canMaintain: () => now() + 1 < deadline,
    }
  }

  async function claim(id, deferOnly, budget) {
    const attemptId = randomUUID()
    return repo.transaction(async (tx) => {
      const job = await tx.get('jobs', id)
      const time = now()
      if (!job || job.status !== 'pending') return null
      if (Number.isSafeInteger(job.nextRunAt) && job.nextRunAt > time) return null
      // 僅隔離交易內確實讀到的異常資料。讀寫失敗一律向外傳遞，不批量結案。
      const isolate = async (reason) => {
        await tx.put('jobs', id, { ...job, status: 'failed', resultCode: reason, updatedAt: time })
        if (
          reason === 'invalid-job' &&
          job.id === id &&
          documentId(job.ownerUid) &&
          Number.isSafeInteger(job.generation)
        )
          await updateSlot(tx, job, 'failed', 'pending')
        return 'isolated'
      }
      if (!validJob(job, id)) return isolate('invalid-job')
      if (time < job.dueAt) {
        await tx.put('jobs', id, { ...job, nextRunAt: job.dueAt, updatedAt: time })
        return null
      }
      const sub = await tx.get('subscriptions', job.subId)
      if (
        sub &&
        (!validSlots(sub) || !Number.isSafeInteger(sub.version) || !Number.isSafeInteger(sub.epoch))
      )
        return isolate('invalid-subscription')
      const slot = sub?.slots.find((item) => item.leadSeconds === job.leadSeconds)
      // 免廣告資格只取服務端開通時寫入的任務標記，並綁定當次授權、模板及取消代數。
      const entitled =
        job.activationMode === 'authorization-only'
          ? !!sub &&
            sub.id === job.subId &&
            slot?.authorized === true &&
            typeof job.templateId === 'string' &&
            job.templateId.length > 0 &&
            slot.templateId === job.templateId &&
            Number.isSafeInteger(job.activationEpoch) &&
            job.activationEpoch > 0 &&
            job.activationEpoch === sub.epoch &&
            slot.dueAtUnixSeconds === job.dueAt &&
            sub.occurrence?.zoneId === job.occurrence?.zoneId &&
            sub.occurrence?.eventTypeId === job.occurrence?.eventTypeId &&
            sub.occurrence?.triggerAtUnixSeconds === job.occurrence?.triggerAtUnixSeconds
          : job.activationMode === undefined &&
            sub?.adCompleted === true &&
            slot?.authorized === true &&
            (slot.templateId === undefined || slot.templateId === job.templateId) &&
            slot.dueAtUnixSeconds === job.dueAt &&
            sub.occurrence?.zoneId === job.occurrence.zoneId &&
            sub.occurrence?.eventTypeId === job.occurrence.eventTypeId &&
            sub.occurrence?.triggerAtUnixSeconds === job.occurrence.triggerAtUnixSeconds
      let excluded = null
      if (
        !sub ||
        sub.id !== job.subId ||
        !LEADS.includes(job.leadSeconds) ||
        !entitled ||
        slot?.status !== 'pending' ||
        slot.generation !== job.generation ||
        sub.ownerUid !== job.ownerUid
      )
        excluded = 'cancelled'
      else if (
        job.fingerprint !== fingerprint ||
        sub.fingerprint !== fingerprint ||
        !validOccurrence(reference, job.occurrence)
      )
        excluded = 'failed'
      else if (time > job.dueAt + 300 || time >= job.occurrence.triggerAtUnixSeconds)
        excluded = 'missed'
      if (excluded) {
        job.status = excluded
        job.resultCode = excluded === 'failed' ? 'data-changed' : excluded
        job.updatedAt = time
        await tx.put('jobs', id, job)
        // 掃描後槽可能已被另一交易更新；不能用舊pending任務覆寫其在途／終態。
        if (slot?.status === 'pending') await updateSlot(tx, job, excluded)
        return excluded
      }
      // 缺registry仍先核對狀態及窗口，保留有效pending並讓出全域掃描首批。
      if (!resolveJobConfig(config, job.templateId, job.ownerUid)) {
        job.nextRunAt = Math.min(time + 30, job.dueAt + 301, job.occurrence.triggerAtUnixSeconds)
        job.updatedAt = time
        await tx.put('jobs', id, job)
        return null
      }
      if (deferOnly) return null
      const lockId = lockIdFor(job.ownerUid, job.templateId)
      const lock = await tx.get('locks', lockId)
      // 部署必須限制函數最長執行60秒；120秒隔離期後只准不同 job 繼續。
      // 原 unknown 永不回 pending；這不是利用租約重試原來的微信請求。
      if (lock) {
        if (
          !documentId(lock.jobId) ||
          !Number.isFinite(lock.blockedUntil) ||
          lock.blockedUntil > time
        )
          return null
        const previous = await tx.get('jobs', lock.jobId)
        if (previous?.status === 'sending') {
          if (
            previous.id !== lock.jobId ||
            previous.ownerUid !== job.ownerUid ||
            previous.templateId !== job.templateId ||
            !documentId(lock.attemptId) ||
            previous.attemptId !== lock.attemptId ||
            !Number.isSafeInteger(previous.leaseUntil) ||
            previous.leaseUntil > time
          )
            return null
          previous.status = 'unknown'
          previous.resultCode = 'lease-expired'
          previous.updatedAt = time
          await tx.put('jobs', lock.jobId, previous)
          await updateSlot(tx, previous, 'unknown')
        }
      }
      if (!budget.canSend()) return null
      job.status = 'sending'
      job.attemptId = attemptId
      job.claimEpoch = sub.epoch
      job.attempts += 1
      job.startedAt = time
      job.leaseUntil = time + 120
      job.nextRunAt = job.leaseUntil
      job.updatedAt = time
      await tx.put('locks', lockId, {
        ownerUid: job.ownerUid,
        templateId: job.templateId,
        jobId: id,
        attemptId,
        status: 'sending',
        leaseUntil: job.leaseUntil,
        blockedUntil: job.leaseUntil,
        expiresAt: job.expiresAt,
      })
      await tx.put('jobs', id, job)
      await updateSlot(tx, job, 'sending')
      return { ...job, lockId }
    })
  }
  async function staleSending(id) {
    return repo.transaction(async (tx) => {
      const job = await tx.get('jobs', id)
      if (
        !job ||
        job.status !== 'sending' ||
        !Number.isFinite(job.leaseUntil) ||
        job.leaseUntil > now()
      )
        return
      job.status = 'unknown'
      job.resultCode = 'lease-expired'
      job.updatedAt = now()
      await tx.put('jobs', id, job)
      if (job.id === id) await updateSlot(tx, job, 'unknown')
      if (!documentId(job.ownerUid) || !documentId(job.templateId)) return
      const lockId = lockIdFor(job.ownerUid, job.templateId)
      const lock = await tx.get('locks', lockId)
      if (!lock || (lock.jobId === id && lock.attemptId === job.attemptId))
        await tx.put('locks', lockId, {
          ...(lock || {}),
          jobId: id,
          attemptId: job.attemptId,
          status: 'unknown',
          blockedUntil: job.leaseUntil,
        })
      return 'unknown'
    })
  }
  async function finish(job, response, internalStatus = null, diagnostic = null) {
    return repo.transaction(async (tx) => {
      const current = await tx.get('jobs', job.id)
      if (!current || current.attemptId !== job.attemptId || current.status !== 'sending') return
      const time = now()
      if (
        [
          'id',
          'subId',
          'leadSeconds',
          'ownerUid',
          'templateId',
          'generation',
          'attempts',
          'leaseUntil',
          'claimEpoch',
          'dueAt',
        ].some((k) => current[k] !== job[k]) ||
        current.occurrence?.triggerAtUnixSeconds !== job.occurrence.triggerAtUnixSeconds
      ) {
        // 在途資料失配時只記錄原文件鍵的未知結果。不得拿異常 id、代次或槽位去覆寫其他工作。
        await tx.put('jobs', job.id, {
          ...current,
          status: 'unknown',
          resultCode: 'identity-changed',
          updatedAt: time,
        })
        await updateSlot(tx, job, 'unknown', 'sending')
        return 'unknown'
      }
      const rawCode = response?.errcode ?? response?.errCode
      const code = Number.isSafeInteger(rawCode) ? rawCode : undefined
      const sub = await tx.get('subscriptions', current.subId)
      const cancelledDuringSend = !sub || sub.epoch !== current.claimEpoch
      let status =
        internalStatus ||
        (typeof code === 'number' && Number.isInteger(code)
          ? code === 0
            ? 'sent'
            : 'failed'
          : 'unknown')
      if (
        !cancelledDuringSend &&
        time < current.leaseUntil &&
        [-1, 45009].includes(code) &&
        current.attempts < 3 &&
        time + 30 <= current.dueAt + 300 &&
        time + 30 < current.occurrence.triggerAtUnixSeconds
      ) {
        status = 'pending'
        current.nextRunAt = time + 30
      }
      // 已明確未受理時遵守發送期間的取消；sent／unknown 仍不能宣稱撤回。
      if (
        cancelledDuringSend &&
        !internalStatus &&
        typeof code === 'number' &&
        Number.isInteger(code) &&
        code !== 0
      )
        status = 'cancelled'
      if (internalStatus === 'pending') {
        // 領取交易耗盡預算，尚未呼叫微信；下一輪可安全再領取。
        current.attempts -= 1
        current.nextRunAt = time
        if (cancelledDuringSend) status = 'cancelled'
      }
      const expired = !internalStatus && time >= current.leaseUntil
      if (expired) status = 'unknown'
      current.status = status
      current.resultCode = expired
        ? 'lease-expired'
        : internalStatus
          ? response.reason
          : (code ?? 'network-unknown')
      current.updatedAt = time
      if (diagnostic) current.deliveryDiagnostic = diagnostic
      await tx.put('jobs', job.id, current)
      await updateSlot(tx, current, status)
      const lock = await tx.get('locks', job.lockId)
      if (lock?.attemptId === job.attemptId) {
        if (status === 'unknown') await tx.put('locks', job.lockId, { ...lock, status: 'unknown' })
        else await tx.remove('locks', job.lockId)
      }
      return status
    })
  }
  async function deliver(job, budget, result, stopped) {
    // 領取後進程暫停超過租約／窗口時不再進入外部 API。
    if (
      now() >= job.leaseUntil ||
      now() > job.dueAt + 300 ||
      now() >= job.occurrence.triggerAtUnixSeconds
    ) {
      return finish(job, { reason: 'window-expired-before-send' }, 'missed')
    }
    if (stopped() || !budget.canSend()) {
      return finish(job, { reason: 'deferred-before-send' }, 'pending')
    }
    const profile = resolveOwnerProfile(config, job.ownerUid, true)
    const jobConfig = resolveJobConfig(config, job.templateId, job.ownerUid)
    let data
    try {
      if (!profile || !jobConfig) throw new Error('提醒來源設定不可用')
      data = notificationData(jobConfig, reference, job.occurrence, job.leadSeconds)
    } catch {
      return finish(job, { reason: 'invalid-template-data' }, 'failed')
    }
    let timer
    let response
    let diagnostic = null
    const started = Date.now()
    try {
      const payload = {
        touser: profile.openId,
        templateId: job.templateId,
        page: `subpkg-trade/pages/popularity/index?zoneId=${encodeURIComponent(job.occurrence.zoneId)}&eventTypeId=${encodeURIComponent(job.occurrence.eventTypeId)}&triggerAtUnixSeconds=${job.occurrence.triggerAtUnixSeconds}`,
        miniprogramState: jobConfig.miniprogramState,
        lang: 'zh_TW',
        data,
      }
      response = await Promise.race([
        profile.appId === 'wx8f961bcd8b26996a' ? send(payload) : send(payload, profile.appId),
        new Promise((resolve) => {
          timer = setTimeout(() => {
            // 本地等待結束不會取消底層呼叫；本輪不再開新通道。
            result.timedOut = true
            resolve(null)
          }, budget.sendTimeout)
        }),
      ])
    } catch (error) {
      response = confirmedRejection(error)
      diagnostic = safeDeliveryDiagnostic(error)
    } finally {
      clearTimeout(timer)
      result.maxSendMs = Math.max(result.maxSendMs, Date.now() - started)
    }
    // 傳輸錯誤與業務碼並存時不能確定微信是否受理；先停領，再等待在途回寫。
    if (typeof response?.code === 'string') {
      diagnostic = safeDeliveryDiagnostic(response)
      response = null
    }
    if (!Number.isSafeInteger(response?.errcode ?? response?.errCode)) {
      if (diagnostic?.networkCode === 'ETIMEDOUT') result.timedOut = true
      else if (!result.timedOut) result.unconfirmed = true
    }
    if ((response?.errcode ?? response?.errCode) === 45009) result.limited = true
    return finish(job, response, null, diagnostic)
  }
  async function cleanup(deadline = Infinity) {
    const time = now()
    const budget = createBudget(deadline, deadline - time)
    let deleted = 0
    for (const collection of ['operations', 'sessions', 'jobs', 'subscriptions', 'locks']) {
      const records = []
      // 依終態索引查詢，避免大量永不清理的 unknown 佔滿前50筆。
      const filters =
        collection === 'jobs'
          ? TERMINAL.map((status) => ({ status }))
          : collection === 'subscriptions'
            ? [{ cleanupEligible: true }]
            : [{}]
      for (const filter of filters) {
        if (!budget.canMaintain()) return { deleted }
        if (records.length >= 50) break
        records.push(
          ...(await repo.scan(
            collection,
            { ...filter, expiresAt: { lte: time } },
            'expiresAt',
            50 - records.length,
          )),
        )
      }
      for (const row of records) {
        if (!budget.canMaintain()) return { deleted }
        await repo.transaction(async (tx) => {
          const record = await tx.get(collection, row._id)
          if (!record || record.expiresAt > time) return
          if (collection === 'jobs' && !TERMINAL.includes(record.status)) return
          if (
            collection === 'subscriptions' &&
            (!validSlots(record) || record.slots.some((slot) => PROTECTED.includes(slot.status)))
          )
            return
          if (collection === 'locks' && record.blockedUntil > time) return
          await tx.remove(collection, row._id)
          deleted += 1
        })
      }
    }
    return { deleted }
  }
  async function run(deadline = Infinity, duration = deadline - now()) {
    const budget = createBudget(deadline, duration)
    const shared = resolveSharedConfig(config, true)
    const profiles = [config, ...(shared ? [shared] : [])]
    const enabled = profiles.some(
      (profile) => validateConfig(profile).enabled || validateBatchConfig(profile).enabled,
    )
    const result = {
      enabled,
      claimed: 0,
      isolated: 0,
      observedDue: 0,
      oldestDueAt: null,
      leastRemainingSeconds: null,
      maxSendMs: 0,
      sent: 0,
      failed: 0,
      missed: 0,
      cancelled: 0,
      unknown: 0,
      pending: 0,
      limited: false,
      ...(budget.insufficient ? { budgetInsufficient: true } : {}),
    }
    if (!enabled || !budget.canMaintain()) return result

    const time = now()
    const due = { status: 'pending', nextRunAt: { lte: time } }
    // 快照只查一次，防止把掃描 pending 後才並發領取的任務混入本輪舊租約。
    const stale = await repo.scan(
      'jobs',
      { status: 'sending', nextRunAt: { lte: time } },
      'nextRunAt',
      50,
    )
    if (!budget.canMaintain()) return result
    const candidates = new Map()
    const maintenance = new Map()
    const addCandidate = (row) => {
      if (!documentId(row?._id)) {
        result.isolated++
        return
      }
      // 過期或缺模板的任務仍須推進狀態，但不能擠佔有效投遞的前 50 筆。
      const outsideWindow =
        !validJob(row, row._id) ||
        !LEADS.includes(row.leadSeconds) ||
        time > row.dueAt + 300 ||
        time >= row.occurrence.triggerAtUnixSeconds
      const queue =
        !outsideWindow && resolveJobConfig(config, row.templateId, row.ownerUid)
          ? candidates
          : maintenance
      queue.set(row._id, row)
    }
    for (const row of await repo.scan('jobs', due, 'nextRunAt', 50)) addCandidate(row)
    const templateIds = new Set(
      profiles.flatMap((profile) => [
        ...(validateConfig(profile).enabled ? [profile.templateId] : []),
        ...validateBatchConfig(profile)
          .templates.filter((t) => LEADS.includes(t.leadSeconds))
          .map((template) => template.templateId),
      ]),
    )
    for (const templateId of templateIds) {
      if (!budget.canSend()) break
      const rows = await repo.scan('jobs', { ...due, templateId }, 'nextRunAt', 50)
      for (const row of rows) addCandidate(row)
    }

    // 僅報告本輪有界查詢看到的積壓，不另作全庫計數，也不輸出收件身分。
    const observed = [...candidates.values(), ...maintenance.values()]
    result.observedDue = observed.length
    const valid = observed.filter((row) => validJob(row, row._id))
    if (valid.length) {
      result.oldestDueAt = Math.min(...valid.map((row) => row.dueAt))
      result.leastRemainingSeconds = Math.max(
        0,
        Math.min(
          ...valid.map(
            (row) => Math.min(row.dueAt + 300, row.occurrence.triggerAtUnixSeconds) - time,
          ),
        ),
      )
    }
    const record = (status) => {
      if (
        ['sent', 'failed', 'missed', 'cancelled', 'unknown', 'pending', 'isolated'].includes(status)
      )
        result[status]++
    }
    const seen = new Set(),
      busy = new Set()
    const ready = [...candidates.values()].sort((a, b) => a.nextRunAt - b.nextRunAt).slice(0, 50)
    let aborted = false
    const stopped = () => aborted || result.limited || result.timedOut || result.unconfirmed
    // 同一使用者不並行，跨實例仍以交易內的使用者／模板鎖為準。限流或庫故障後收束在途工作。
    const runLane = async () => {
      while (!stopped() && budget.canSend()) {
        const index = ready.findIndex((row) => !busy.has(row.ownerUid))
        if (index === -1) return
        const [row] = ready.splice(index, 1)
        const identity = lockIdFor(row.ownerUid, row.templateId)
        if (seen.has(identity)) continue
        busy.add(row.ownerUid)
        try {
          const job = await claim(row._id, false, budget)
          if (!job || typeof job === 'string') {
            record(job)
            continue
          }
          seen.add(identity)
          result.claimed++
          record(await deliver(job, budget, result, stopped))
        } catch {
          aborted = true
        } finally {
          busy.delete(row.ownerUid)
        }
      }
    }
    await Promise.all([runLane(), runLane()])
    if (aborted) throw new Error('提醒交易未完成，已停止本輪領取')

    // 領取停下後還有收尾預留，交錯處理延期與過期租約，兩類各最多 50 筆。
    if (!budget.canMaintain()) return result
    const deferred = [...maintenance.values()].slice(0, 50)
    for (let i = 0; i < Math.max(deferred.length, stale.length); i++) {
      if (!budget.canMaintain()) break
      if (deferred[i]) record(await claim(deferred[i]._id, true, budget))
      if (!budget.canMaintain()) break
      if (documentId(stale[i]?._id)) record(await staleSending(stale[i]._id))
    }
    return result
  }
  return { run, cleanup }
}
module.exports = { createWorker }
