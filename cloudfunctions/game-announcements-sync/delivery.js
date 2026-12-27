const { appId, readEventConfig, createRepository } = require('./delivery-shared')
const { createDelivery, hasBudget } = require('./delivery-worker')

function eligible(event, from, now) {
  return (
    typeof event?.id === 'string' &&
    /^\d{19}$/.test(event.id) &&
    typeof event.contentRevision === 'string' &&
    /^[a-f0-9]{64}$/.test(event.contentRevision) &&
    typeof event.title === 'string' &&
    event.title.trim() &&
    Number.isSafeInteger(event.publishedAt) &&
    event.publishedAt > 0 &&
    Number.isSafeInteger(event.detectedAt) &&
    event.detectedAt >= from &&
    event.detectedAt <= now &&
    event.publishedAt <= event.detectedAt &&
    (event.kind === 'update' || (event.kind === 'new' && event.publishedAt >= from))
  )
}

// 外層已驗證定時事件。本層只接受微信本端的無使用者觸發，不能用函數互調代替。
function ready(context, env) {
  return (
    context?.SOURCE === 'wx_trigger' &&
    context.APPID === appId &&
    [context.FROM_APPID, context.FROM_OPENID, context.OPENID].every(
      (value) => value === undefined || value === '',
    ) &&
    [env.WX_API_TOKEN, env.WX_TRIGGER_API_TOKEN_V0].some(
      (token) => typeof token === 'string' && token.trim(),
    )
  )
}

async function deliverEvents({ cloud, events, deadline, env = process.env }) {
  const now = Date.now()
  const config = readEventConfig(env, now)
  if (!config || !Array.isArray(events)) return { complete: true, sent: 0 }
  const articles = events
    .filter((event) => eligible(event, config.eventsFrom, now))
    .map((event) => ({
      _id: event.id,
      eventKey: [event.id, event.kind, event.contentRevision, event.detectedAt].join(':'),
      title: event.kind === 'update' ? '【更新】' + event.title : event.title,
      kind: event.kind,
      publishedAt: event.publishedAt,
      firstSeenAt: event.detectedAt,
      contentRevision: event.contentRevision,
    }))
  if (!articles.length) return { complete: true, sent: 0 }
  let enteredTransaction = false
  try {
    if (
      !Number.isSafeInteger(deadline) ||
      !hasBudget(Date.now(), deadline) ||
      !ready(cloud.getWXContext(), env) ||
      typeof cloud.openapi?.subscribeMessage?.send !== 'function'
    )
      return { complete: false, sent: 0, notStarted: true }
    const repo = createRepository(cloud.database())
    // 首次查詢就失敗時確知沒有領取動作。進入交易後，即使回執遺失也不能假設尚未開始。
    const deliver = createDelivery(
      {
        ...repo,
        transaction(id, transform) {
          enteredTransaction = true
          return repo.transaction(id, transform)
        },
      },
      config,
      (payload) => cloud.openapi.subscribeMessage.send(payload),
    )
    const result = await deliver(deadline, articles)
    if (!result.complete) return enteredTransaction ? result : { ...result, notStarted: true }
    // 另一輪可能已領取但尚未開始，甚至剛退回 pending。僅查本批事件的有效租約。
    const keys = articles.map((article) => article.eventKey)
    for (let i = 0; i < keys.length; i += 20) {
      try {
        if (
          !hasBudget(Date.now(), deadline) ||
          (await repo.hasOpenAttempt(config.templateId, keys.slice(i, i + 20), Date.now()))
        )
          return { ...result, complete: false }
      } catch {
        return { ...result, complete: false, readErrors: 1 }
      }
    }
    return result
  } catch {
    return {
      complete: false,
      sent: 0,
      readErrors: 1,
      ...(!enteredTransaction ? { notStarted: true } : {}),
    }
  }
}

module.exports = { deliverEvents }
