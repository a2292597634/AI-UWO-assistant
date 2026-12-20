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

async function sendOnce(send, payload) {
  let timer
  try {
    const response = await Promise.race([
      send(payload),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), sendTimeoutMs)
      }),
    ])
    const errCode = response?.errCode ?? response?.errcode
    if (errCode === 0) return 'sent'
    return typeof errCode === 'number' ? 'failed' : 'unknown'
  } catch (error) {
    const errCode = error?.errCode ?? error?.errcode
    return typeof errCode === 'number' && errCode > 0 ? 'failed' : 'unknown'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function createDelivery(repository, config, send, now = Date.now) {
  return async function deliver(deadline) {
    const counts = { sent: 0, failed: 0, unknown: 0 }
    const articles = (await repository.announcements())
      .filter(
        (row) =>
          /^\d{19}$/.test(row._id) &&
          typeof row.title === 'string' &&
          row.title.trim() &&
          Number.isSafeInteger(row.publishedAt) &&
          Number.isSafeInteger(row.firstSeenAt) &&
          row.publishedAt > 0,
      )
      .sort((a, b) => a.publishedAt - b.publishedAt || a._id.localeCompare(b._id))
    if (!articles.length) return counts
    const cutoff = Math.max(...articles.map(grantCutoff))
    const hasBudget = () => now() + sendTimeoutMs + writebackReserveMs < deadline
    async function takeNext(candidates) {
      while (candidates.length && hasBudget()) {
        const candidate = candidates.shift()
        const article = selectAnnouncement(articles, candidate.grantedAt)
        if (!article) continue
        let claimed = false
        const row = await repository.transaction(candidate._id, (current) => {
          claimed =
            current?.state === 'pending' &&
            current.templateId === config.templateId &&
            current.revision === candidate.revision &&
            Boolean(current.openid) &&
            current.grantedAt < grantCutoff(article)
          if (!claimed) return
          return {
            ...current,
            state: 'sending',
            announcementId: article._id,
            attemptedAt: now(),
            revision: current.revision + 1,
          }
        })
        if (!claimed) continue
        const state = await sendOnce(send, {
          touser: row.openid,
          templateId: config.templateId,
          page: 'subpkg-game-announcements/pages/detail/index?id=' + article._id,
          miniprogramState: config.state,
          lang: 'zh_TW',
          data: wechatData(article, config),
        })
        await repository.transaction(candidate._id, (current) => {
          if (current?.state !== 'sending' || current.revision !== row.revision) return
          return { ...current, state, openid: '', revision: current.revision + 1 }
        })
        counts[state]++
      }
    }
    // 同一計費時段內分批清空待發項，不提高微信發送併發。
    for (let batch = 0; batch < maxBatches && hasBudget(); batch++) {
      const candidates = await repository.pending(config.templateId, cutoff, batchSize)
      const size = candidates.length
      const before = counts.sent + counts.failed + counts.unknown
      await Promise.all(Array.from({ length: Math.min(size, 4) }, () => takeNext(candidates)))
      if (size < batchSize || counts.sent + counts.failed + counts.unknown === before) break
    }
    return counts
  }
}

module.exports = { selectAnnouncement, createDelivery }
