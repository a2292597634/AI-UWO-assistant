const { createHash, randomUUID } = require('node:crypto')
const { validOccurrence } = require('./shared/policy')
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
const TERMINAL = ['sent', 'failed', 'missed', 'cancelled']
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
  async function updateSlot(tx, job, status) {
    const sub = await tx.get('subscriptions', job.subId)
    if (!sub) return
    const slot = sub.slots.find((item) => item.leadSeconds === job.leadSeconds)
    if (slot && slot.generation === job.generation) {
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
      if (!job || job.status !== 'pending' || job.nextRunAt > time) return null
      const sub = await tx.get('subscriptions', job.subId)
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
          : !!sub?.adCompleted
      let excluded = null
      if (
        !sub ||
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
        return null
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
        if (!Number.isFinite(lock.blockedUntil) || lock.blockedUntil > time) return null
        const previous = await tx.get('jobs', lock.jobId)
        if (previous?.status === 'sending') {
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
      if (!job || job.status !== 'sending' || job.leaseUntil > now()) return
      job.status = 'unknown'
      job.resultCode = 'lease-expired'
      job.updatedAt = now()
      await tx.put('jobs', id, job)
      await updateSlot(tx, job, 'unknown')
      const lockId = lockIdFor(job.ownerUid, job.templateId)
      const lock = await tx.get('locks', lockId)
      if (!lock || lock.jobId === id)
        await tx.put('locks', lockId, {
          ...(lock || {}),
          jobId: id,
          attemptId: job.attemptId,
          status: 'unknown',
          blockedUntil: job.leaseUntil,
        })
    })
  }
  async function finish(job, response, internalStatus = null, diagnostic = null) {
    await repo.transaction(async (tx) => {
      const current = await tx.get('jobs', job.id)
      if (
        !current ||
        current.attemptId !== job.attemptId ||
        !['sending', 'unknown'].includes(current.status)
      )
        return
      const time = now()
      const code = response?.errcode ?? response?.errCode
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
      current.status = status
      current.resultCode = internalStatus ? response.reason : (code ?? 'network-unknown')
      current.updatedAt = time
      if (diagnostic) current.deliveryDiagnostic = diagnostic
      await tx.put('jobs', current.id, current)
      await updateSlot(tx, current, status)
      const lock = await tx.get('locks', job.lockId)
      if (lock?.attemptId === job.attemptId) {
        if (status === 'unknown') await tx.put('locks', job.lockId, { ...lock, status: 'unknown' })
        else await tx.remove('locks', job.lockId)
      }
    })
  }
  async function deliver(job, budget) {
    // 領取後進程暫停超過租約／窗口時不再進入外部 API。
    if (
      now() >= job.leaseUntil ||
      now() > job.dueAt + 300 ||
      now() >= job.occurrence.triggerAtUnixSeconds
    ) {
      await finish(job, { reason: 'window-expired-before-send' }, 'missed')
      return
    }
    if (!budget.canSend()) {
      await finish(job, { reason: 'deferred-before-send' }, 'pending')
      return
    }
    const profile = resolveOwnerProfile(config, job.ownerUid)
    const jobConfig = resolveJobConfig(config, job.templateId, job.ownerUid)
    let data
    try {
      if (!profile || !jobConfig) throw new Error('提醒來源設定不可用')
      data = notificationData(jobConfig, reference, job.occurrence, job.leadSeconds)
    } catch {
      await finish(job, { reason: 'invalid-template-data' }, 'failed')
      return
    }
    let timer
    let response
    let diagnostic = null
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
          timer = setTimeout(() => resolve(null), budget.sendTimeout)
        }),
      ])
    } catch (error) {
      // 拋出例外不能證明微信未受理，不解析錯誤字串來推測是否可重送。
      response = null
      diagnostic = safeDeliveryDiagnostic(error)
    } finally {
      clearTimeout(timer)
    }
    await finish(job, response, null, diagnostic)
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
            record.slots.some((slot) => PROTECTED.includes(slot.status))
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
    const shared = resolveSharedConfig(config)
    const profiles = [config, ...(shared ? [shared] : [])]
    const enabled = profiles.some(
      (profile) => validateConfig(profile).enabled || validateBatchConfig(profile).enabled,
    )
    const result = {
      enabled,
      claimed: 0,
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
      // 過期或缺模板的任務仍須推進狀態，但不能擠佔有效投遞的前 50 筆。
      const outsideWindow = time > row.dueAt + 300 || time >= row.occurrence?.triggerAtUnixSeconds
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
        ...validateBatchConfig(profile).templates.map((template) => template.templateId),
      ]),
    )
    for (const templateId of templateIds) {
      if (!budget.canSend()) break
      const rows = await repo.scan('jobs', { ...due, templateId }, 'nextRunAt', 50)
      for (const row of rows) addCandidate(row)
    }

    const seen = new Set()
    const ready = [...candidates.values()].sort((a, b) => a.nextRunAt - b.nextRunAt).slice(0, 50)
    for (const row of ready) {
      if (!budget.canSend()) break
      const identity = lockIdFor(row.ownerUid, row.templateId)
      if (seen.has(identity)) continue
      const job = await claim(row._id, false, budget)
      if (!job) continue
      seen.add(identity)
      result.claimed += 1
      await deliver(job, budget)
    }

    // 領取停下後還有收尾預留，交錯處理延期與過期租約，兩類各最多 50 筆。
    if (!budget.canMaintain()) return result
    const deferred = [...maintenance.values()].slice(0, 50)
    for (let i = 0; i < Math.max(deferred.length, stale.length); i++) {
      if (!budget.canMaintain()) break
      if (deferred[i]) await claim(deferred[i]._id, true, budget)
      if (!budget.canMaintain()) break
      if (stale[i]) await staleSending(stale[i]._id)
    }
    return result
  }
  return { run, cleanup }
}
module.exports = { createWorker }
