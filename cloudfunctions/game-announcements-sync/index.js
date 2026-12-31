const { hasTime, fetchMs, listMs, listRetryMs, retryOnce, deferred } = require('./budget')
const cloud = require('wx-server-sdk')
const { createHandler } = require('./handler')
const { readOfficialList, readOfficialEvents, readOfficialArticle } = require('./source')
const { createStore, visible } = require('./storage')
const { collect } = require('./static')
const { deliverEvents } = require('./delivery')
const { readEventConfig } = require('./delivery-shared')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const interval = 15 * 60000
const offset = 8 * 3600000
const day = 86400000
async function run(scheduledAt, deadline) {
  const now = Date.now()
  const slot = Math.floor(scheduledAt / interval) * interval
  const inDay = (slot + offset) % day
  // 排程送達可能延遲，仍按平台原定時間分配公告。夜間和跨日的舊事件不能補跑。
  if (
    inDay < offset ||
    (now + offset) % day < offset ||
    Math.floor((slot + offset) / day) !== Math.floor((now + offset) / day) ||
    slot > now + 60000
  ) {
    return { saved: 0, failed: [], skipped: 0, quiet: true }
  }

  if (!hasTime(deadline, listMs)) return { saved: 0, failed: [], skipped: 0, deferred: 1 }
  // 活動欄獨立取樣。公告缺頁時仍可採用可信的活動欄，反之亦然。
  const events = readOfficialEvents()
  // 缺頁時保留可信首頁。官網明確拒絕即停止重試。
  let list
  for (let attempt = 0; attempt < 2; attempt++) {
    // 避開連續兩次碰到同一段短暫斷線。
    if (!hasTime(deadline, listMs + attempt * listRetryMs)) {
      if (list) break
      return { saved: 0, failed: [], skipped: 0, deferred: 1 }
    }
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, listRetryMs))

    try {
      const result = await readOfficialList(() => {})
      if (!list || !result.missingPages?.includes(1)) {
        list = result
      }
      if (result.deniedPages?.length || !result.missingPages?.length) break
    } catch (error) {
      if (attempt === 1 && !list) throw error
    }
  }
  const ids = Array.isArray(list) ? list : list.ids
  if (ids.length > 100) throw Error('官網公告索引超出預期')
  const eventList = await events
  const pageStatus = {
    missingPages: list.missingPages ?? [],
    ...(list.deniedPages?.length ? { deniedPages: list.deniedPages } : {}),
    ...(eventList.unavailable ? { eventListUnavailable: true } : {}),
    ...(eventList.denied ? { eventListDenied: true } : {}),
  }

  const config = readEventConfig(process.env, now)
  const delivery = { deliveryBatches: 0, sent: 0, sendFailures: 0, unknown: 0 }
  const trusted = cloud.getWXContext()?.SOURCE === 'wx_trigger'
  const result = await collect({
    store: createStore(cloud),
    ids: [...(list.missingPages?.includes(1) ? [] : ids), ...eventList.ids],
    now,
    deadline,
    withdrawn: (process.env.GAME_ANNOUNCEMENT_WITHDRAWN_IDS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    from: config?.eventsFrom ?? 0,
    readArticle: (id) =>
      retryOnce(deadline, fetchMs, async () => {
        const doc = await readOfficialArticle(id)
        if (doc?.id !== id || !Number.isSafeInteger(doc.publishedAt) || doc.publishedAt <= 0)
          throw Error('官網公告無效')
        return doc
      }),
    visible: (current, events) => trusted && visible(current, events, deadline),
    deliver: async (events) => {
      const outcome = await deliverEvents({ cloud, events, deadline: deadline - 4000 })
      delivery.deliveryBatches++
      delivery.sent += outcome.sent ?? 0
      delivery.sendFailures += outcome.failed ?? 0
      delivery.unknown += outcome.unknown ?? 0
      return outcome
    },
  })
  return {
    ...result,
    ...pageStatus,
    ...delivery,
    probeOnly: result.probeOnly && delivery.deliveryBatches === 0,
  }
}

exports.main = async (event, context) => {
  const handler = createHandler(
    cloud,
    async (deadline = Date.now() + Number(context?.time_limit_in_ms ?? 60000)) => {
      const scheduledAt = Date.parse(event.Time)
      try {
        const result = await run(scheduledAt, deadline)
        return { ...result, scheduledAt }
      } catch (error) {
        if (error !== deferred) throw error
        return { scheduledAt, saved: 0, failed: [], skipped: 0, deferred: 1 }
      }
    },
  )
  const result = await handler(event, context)
  return result.missingPages?.length ||
    result.eventListUnavailable ||
    result.deferred ||
    result.queued
    ? { ...result, ok: false }
    : result
}
