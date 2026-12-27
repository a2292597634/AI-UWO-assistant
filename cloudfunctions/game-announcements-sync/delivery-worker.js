const { randomUUID } = require('node:crypto')
const { sendingLeaseMs } = require('./delivery-shared')
const batchSize = 24
const maxBatches = 10
const sendTimeoutMs = 7000
const writebackReserveMs = 4000

function grantCutoff(article) {
  if (article.kind === 'update') return article.firstSeenAt
  // 官網只精確到分鐘。同一分鐘內首次同步的公告仍可提醒。
  return Math.min(article.firstSeenAt, article.publishedAt + 60_000)
}

function selectAnnouncement(announcements, grantedAt) {
  return announcements.find((article) => grantedAt < grantCutoff(article))
}

function hasBudget(now, deadline) {
  return now + sendTimeoutMs + writebackReserveMs < deadline
}

function wechatData(article, config) {
  const title = [...article.title.replace(/\s+/g, ' ').trim()]
  const shortTitle = title.length > 20 ? title.slice(0, 19).join('') + '…' : title.join('')
  const [date, time] = new Date(article.publishedAt + 9 * 3_600_000).toISOString().split('T')
  const [year, month, day] = date.split('-')
  const dateText = year + '年' + Number(month) + '月' + Number(day) + '日'
  const result = {
    [config.titleField]: { value: shortTitle },
    [config.timeField]: {
      value: config.timeField.startsWith('date') ? dateText : dateText + ' ' + time.slice(0, 5),
    },
  }
  if (config.categoryField) result[config.categoryField] = { value: '遊戲公告' }
  return result
}

const timeout = Symbol('timeout')
const limited = Symbol('limited')
function classifySend(value, thrown) {
  // 傳輸失敗時附帶的業務碼不足以確認微信已拒絕。
  if (value?.code === 'ETIMEDOUT') return timeout
  if (typeof value?.code === 'string') return 'unknown'
  const errCode = value?.errCode ?? value?.errcode
  if (!thrown && errCode === 0) return 'sent'
  if (errCode === 45009) return limited
  return Number.isSafeInteger(errCode) && errCode > 0 ? 'failed' : 'unknown'
}
async function sendOnce(send, payload) {
  let timer
  try {
    const response = await Promise.race([
      send(payload),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(timeout), sendTimeoutMs)
      }),
    ])
    if (response === timeout) return timeout
    return classifySend(response, false)
  } catch (error) {
    return classifySend(error, true)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// 只有同一次交易領取的結果可回寫。
function sameAttempt(current, attempt) {
  return (
    current?.state === 'sending' &&
    current.revision === attempt.revision &&
    current.attemptId === attempt.attemptId &&
    current.attemptedAt === attempt.attemptedAt
  )
}

function createDelivery(repository, config, send, now = Date.now) {
  return async function deliver(deadline, articles) {
    const counts = { complete: false, sent: 0, failed: 0, unknown: 0 }
    const add = (key) => {
      counts[key] = (counts[key] ?? 0) + 1
    }
    const stop = (reason) => {
      counts.stopped = true
      add(reason)
    }
    const canStart = () => hasBudget(now(), deadline)

    async function processCandidate(candidate, article) {
      const attemptId = randomUUID()
      let recipient
      const row = await repository.transaction(candidate._id, (current) => {
        if (
          counts.stopped ||
          !canStart() ||
          current?.state !== 'pending' ||
          current.templateId !== config.templateId ||
          current.revision !== candidate.revision ||
          typeof current.openid !== 'string' ||
          !current.openid ||
          !Number.isSafeInteger(current.grantedAt) ||
          current.grantedAt !== candidate.grantedAt ||
          (article.kind === 'update' && current.includeUpdates !== true) ||
          !(current.grantedAt < grantCutoff(article))
        )
          return
        // 即使領取後程序中斷也不遺留收件人。逾時的 sending 由狀態查詢呈現為 unknown。
        recipient = current.openid
        const attemptedAt = now()
        return {
          ...current,
          openid: '',
          state: 'sending',
          contentRevision: article.contentRevision,
          kind: article.kind,
          attemptId,
          announcementId: article._id,
          attemptedAt,
          eventKey: article.eventKey,
          leaseUntil: attemptedAt + sendingLeaseMs,
          revision: current.revision + 1,
        }
      })
      // 另一輪領取後可能因預算不足退回同一份授權，此時不能將舊快照算作完成。
      if (
        row?.state === 'pending' &&
        row.templateId === config.templateId &&
        row.grantedAt === candidate.grantedAt &&
        row.revision !== candidate.revision &&
        (article.kind !== 'update' || row.includeUpdates === true)
      ) {
        stop('deferred')
        return
      }
      if (row?.state !== 'sending' || row.attemptId !== attemptId) return
      // 只有還未進入微信呼叫的這一筆可以退回。其他通道已開始的請求仍須回寫。
      const defer = counts.stopped || !canStart()
      let state = 'pending'
      if (!defer) {
        const outcome = await sendOnce(send, {
          touser: recipient,
          templateId: config.templateId,
          page: 'subpkg-game-announcements/pages/detail/index?id=' + article._id,
          miniprogramState: config.state,
          lang: 'zh_TW',
          data: wechatData(article, config),
        })
        if (outcome === timeout) stop('timeouts')
        else if (outcome === limited) stop('limits')
        else if (outcome === 'unknown') stop('unconfirmedSends')
        state = outcome === timeout ? 'unknown' : outcome === limited ? 'failed' : outcome
      }
      const write = () =>
        repository.transaction(candidate._id, (current) => {
          if (!sameAttempt(current, row)) return
          // 若另一輪剛讀完 pending，退回仍保留事件及原租約，讓它能辨認這份未送授權。
          if (defer) {
            const {
              attemptId: _attempt,
              attemptedAt: _time,
              announcementId: _article,
              contentRevision: _revision,
              kind: _kind,
              ...pending
            } = current
            return {
              ...pending,
              openid: recipient,
              state: 'pending',
              revision: current.revision + 1,
            }
          }
          return { ...current, state, openid: '', revision: current.revision + 1 }
        })
      let stored
      try {
        stored = await write()
      } catch {
        stop('writebackErrors')
        // 回包可能遺失。只再核對並寫回原嘗試一次，絕不再次調用微信。
        if (now() + writebackReserveMs >= deadline) {
          add('unconfirmed')
          return
        }
        try {
          stored = await write()
        } catch {
          add('unconfirmed')
          return
        }
      }
      if (
        stored?.revision !== row.revision + 1 ||
        stored.state !== state ||
        (!defer && stored.attemptId !== attemptId)
      ) {
        add('superseded')
        return
      }
      if (defer) stop('deferred')
      else counts[state]++
    }
    async function takeNext(candidates, group) {
      while (!counts.stopped && candidates.length && canStart()) {
        const candidate = candidates.shift()
        try {
          const article = selectAnnouncement(group, candidate.grantedAt)
          if (article) await processCandidate(candidate, article)
        } catch {
          stop('claimErrors')
        }
      }
    }

    // 先處理新文，再只查詢明確接受更新且尚未消耗的授權。
    let remaining = maxBatches
    let newCutoff = 0
    const priorityOrder = []
    for (const updatesOnly of [false, true]) {
      const order = updatesOnly ? 'firstSeenAt' : 'publishedAt'
      const group = articles
        .filter((article) => (article.kind === 'update') === updatesOnly)
        .sort((a, b) => a[order] - b[order] || a._id.localeCompare(b._id))
      if (!group.length) continue
      const cutoff = Math.max(...group.map(grantCutoff))
      if (updatesOnly && cutoff <= newCutoff) continue
      if (!updatesOnly) newCutoff = cutoff
      // 新文查詢後才退回的授權可能在改稿查詢中出現，仍須先匹配最早的新文。
      priorityOrder.push(...group)
      while (true) {
        if (!canStart() || remaining-- <= 0) return counts
        let candidates
        try {
          candidates = await repository.pending(config.templateId, cutoff, batchSize, updatesOnly)
        } catch {
          stop('readErrors')
          return counts
        }
        const size = candidates.length
        const before = counts.sent + counts.failed + counts.unknown
        await Promise.all(
          Array.from({ length: Math.min(size, 4) }, () => takeNext(candidates, priorityOrder)),
        )
        if (counts.stopped || candidates.length || !canStart()) return counts
        if (size < batchSize) break
        if (counts.sent + counts.failed + counts.unknown === before) return counts
      }
    }
    return { ...counts, complete: true }
  }
}

module.exports = { createDelivery, hasBudget, selectAnnouncement }
