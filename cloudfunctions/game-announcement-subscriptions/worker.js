const { randomUUID } = require('node:crypto')
const { sendingLeaseMs } = require('./service')
const batchSize = 24
const maxBatches = 10
const sendTimeoutMs = 7000
const writebackReserveMs = 4000

function grantCutoff(article) {
  // 官網只精確到分鐘。同一分鐘內首次同步的公告仍可提醒。
  return Math.min(article.firstSeenAt, article.publishedAt + 60_000)
}

function selectAnnouncement(announcements, grantedAt) {
  return announcements.find((article) => grantedAt < grantCutoff(article))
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

// 新投遞以原嘗試號、修訂及領取時間比對。舊版沒有嘗試號時仍須核對後兩項。
function sameAttempt(current, attempt) {
  return (
    current?.state === 'sending' &&
    current.revision === attempt.revision &&
    current.attemptId === attempt.attemptId &&
    current.attemptedAt === attempt.attemptedAt
  )
}

function createDelivery(repository, config, send, now = Date.now) {
  return async function deliver(deadline) {
    const counts = { sent: 0, failed: 0, unknown: 0 }
    const add = (key) => {
      counts[key] = (counts[key] ?? 0) + 1
    }
    const stop = (reason) => {
      counts.stopped = true
      add(reason)
    }
    const hasBudget = () => now() + sendTimeoutMs + writebackReserveMs < deadline

    // 先收尾再查公告，沒有新文章或換過模板也不能遺留已過期的收件資料。
    try {
      if (now() + writebackReserveMs < deadline) {
        const cutoff = now() - sendingLeaseMs
        const expired = await repository.expiredSending(cutoff, batchSize)
        for (const item of expired) {
          if (now() + writebackReserveMs >= deadline) break
          let changed = false
          await repository.transaction(item._id, (current) => {
            changed =
              sameAttempt(current, item) &&
              Number.isSafeInteger(current.attemptedAt) &&
              current.attemptedAt <= cutoff
            // 狀態查詢已對外顯示 unknown，只持久化並清理收件欄位，不額外消耗新授權的版本。
            if (changed) return { ...current, state: 'unknown', openid: '' }
          })
          if (changed) counts.unknown++
        }
      }
    } catch {
      stop('recoveryErrors')
      return counts
    }
    if (!hasBudget()) return counts
    let articles
    try {
      articles = (await repository.announcements())
        .filter(
          (row) =>
            /^\d{19}$/.test(row?._id) &&
            typeof row.title === 'string' &&
            row.title.trim() &&
            Number.isSafeInteger(row.publishedAt) &&
            Number.isSafeInteger(row.firstSeenAt) &&
            row.publishedAt > 0 &&
            row.publishedAt <= 8.64e15 - 9 * 3_600_000,
        )
        .sort((a, b) => a.publishedAt - b.publishedAt || a._id.localeCompare(b._id))
    } catch {
      stop('readErrors')
      return counts
    }
    if (!articles.length) return counts
    const cutoff = Math.max(...articles.map(grantCutoff))

    async function processCandidate(candidate, article) {
      const attemptId = randomUUID()
      const row = await repository.transaction(candidate._id, (current) => {
        if (
          counts.stopped ||
          !hasBudget() ||
          current?.state !== 'pending' ||
          current.templateId !== config.templateId ||
          current.revision !== candidate.revision ||
          !current.openid ||
          !(current.grantedAt < grantCutoff(article))
        )
          return
        return {
          ...current,
          state: 'sending',
          attemptId,
          announcementId: article._id,
          attemptedAt: now(),
          revision: current.revision + 1,
        }
      })
      if (row?.state !== 'sending' || row.attemptId !== attemptId) return
      // 只有還未進入微信呼叫的這一筆可以退回。其他通道已開始的請求仍須回寫。
      const defer = counts.stopped || !hasBudget()
      let state = 'pending'
      if (!defer) {
        const outcome = await sendOnce(send, {
          touser: row.openid,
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
          if (defer) {
            const {
              attemptId: _attempt,
              attemptedAt: _time,
              announcementId: _article,
              ...pending
            } = current
            return { ...pending, state: 'pending', revision: current.revision + 1 }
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
      if (defer) add('deferred')
      else counts[state]++
    }
    async function takeNext(candidates) {
      while (!counts.stopped && candidates.length && hasBudget()) {
        const candidate = candidates.shift()
        try {
          const article = selectAnnouncement(articles, candidate.grantedAt)
          if (article) await processCandidate(candidate, article)
        } catch {
          stop('claimErrors')
        }
      }
    }
    for (let batch = 0; batch < maxBatches && !counts.stopped && hasBudget(); batch++) {
      let candidates
      try {
        candidates = await repository.pending(config.templateId, cutoff, batchSize)
      } catch {
        stop('readErrors')
        break
      }
      const size = candidates.length
      const before = counts.sent + counts.failed + counts.unknown
      // 每個通道都自行記錄異常；等待所有在途收束後才回報結果。
      await Promise.all(Array.from({ length: Math.min(size, 4) }, () => takeNext(candidates)))
      if (size < batchSize || counts.sent + counts.failed + counts.unknown === before) break
    }
    return counts
  }
}

module.exports = { selectAnnouncement, createDelivery }
