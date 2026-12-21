const { createHash } = require('node:crypto')

const functionName = 'game-announcement-subscriptions'
const appId = 'wxd0bc7afdc9cd334a'
const triggerName = 'game-announcement-reminders'
const sendingLeaseMs = 120_000
const thingField = /^thing\d{1,3}$/

function readConfig(env) {
  const {
    GAME_ANNOUNCEMENT_TEMPLATE_ID: templateId,
    GAME_ANNOUNCEMENT_TITLE_FIELD: titleField,
    GAME_ANNOUNCEMENT_TIME_FIELD: timeField,
    GAME_ANNOUNCEMENT_CATEGORY_FIELD: categoryField,
    GAME_ANNOUNCEMENT_MINIPROGRAM_STATE: state,
  } = env
  if (
    !/^[a-zA-Z0-9_-]{20,128}$/.test(templateId) ||
    !thingField.test(titleField) ||
    !/^(?:time|date)\d{1,3}$/.test(timeField) ||
    (categoryField && (!thingField.test(categoryField) || categoryField === titleField)) ||
    !['developer', 'trial', 'formal'].includes(state)
  )
    return null
  return { templateId, titleField, timeField, categoryField, state }
}

function currentState(row, config, now) {
  if (!row || row.state === 'cancelled') return 'idle'
  if (
    row.state === 'unknown' ||
    (row.state === 'sending' && row.attemptedAt <= now - sendingLeaseMs)
  )
    return 'unknown'
  // 更換模板不等於撤回舊授權；舊待辦仍可取消，已開始的投遞不能撤回。
  if (
    row.state !== 'pending' &&
    row.state !== 'sending' &&
    config &&
    row.templateId !== config.templateId
  )
    return 'idle'
  return row.state
}

function statusOf(row, config, now) {
  const state = currentState(row, config, now)
  return {
    ok: true,
    data: {
      templateId:
        ['pending', 'sending'].includes(state) && row.templateId !== config?.templateId
          ? ''
          : config?.templateId || '',
      state,
      revision: row?.revision || 0,
    },
  }
}

function createSubscriptions(repository, config, now = Date.now) {
  return async function subscriptions(event, openid) {
    const action = event?.action
    if (!openid || !['status', 'subscribe', 'cancel'].includes(action)) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    const owner = createHash('sha256')
      .update(appId + ':' + openid)
      .digest('hex')
    if (action === 'status') return statusOf(await repository.read(owner), config, now())
    if (!Number.isSafeInteger(event.revision) || event.revision < 0) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    if (action === 'subscribe' && (!config || event.templateId !== config.templateId)) {
      return { ok: false, code: 'TEMPLATE_UNAVAILABLE' }
    }

    const result = await repository.transaction(owner, (row) => {
      if ((row?.revision || 0) !== event.revision) return
      const time = now()
      const state = currentState(row, config, time)
      if (action === 'cancel') {
        if (row?.state !== 'pending' || row.openid !== openid) return
        return { ...row, openid: '', state: 'cancelled', revision: event.revision + 1 }
      }
      if (state === 'pending' || state === 'sending') return
      return {
        openid,
        templateId: config.templateId,
        state: 'pending',
        revision: event.revision + 1,
        grantedAt: time,
      }
    })
    if (action === 'cancel') {
      if (result?.state === 'sending') return { ok: false, code: 'ALREADY_SENDING' }
      if (result?.state !== 'cancelled' || result.revision !== event.revision + 1)
        return { ok: false, code: 'REVISION_CONFLICT' }
    }
    return statusOf(result, config, now())
  }
}

function createSubscriptionHandler({
  getContext,
  subscribe,
  deliver,
  hasApiToken,
  now = Date.now,
  log = console,
}) {
  const reject = (code) => {
    log.warn(code)
    return { ok: false, code }
  }
  return async (event, context) => {
    const platform = getContext()
    if (
      platform?.APPID !== appId ||
      ![undefined, ''].includes(platform.FROM_APPID) ||
      ![undefined, ''].includes(platform.FROM_OPENID)
    )
      return reject('FORBIDDEN')

    if (platform.SOURCE !== 'wx_trigger') {
      if (
        platform.ENV !== 'uwo-staging-d4guwh8hyd3932655' ||
        !['wx_client', 'wx_devtools'].includes(platform.SOURCE) ||
        typeof platform.OPENID !== 'string' ||
        !platform.OPENID ||
        platform.OPENID.length > 100
      )
        return reject('FORBIDDEN')
      return subscribe(event, platform.OPENID)
    }

    if (
      platform.OPENID ||
      context?.function_name !== functionName ||
      !(context.request_id || context.requestId) ||
      !Number.isFinite(context.time_limit_in_ms) ||
      !(context.time_limit_in_ms > 0 && context.time_limit_in_ms <= 60_000) ||
      event?.TriggerName !== triggerName ||
      !['timer', 'Timer'].includes(event.Type) ||
      typeof event.Time !== 'string' ||
      !Number.isFinite(Date.parse(event.Time))
    )
      return reject('FORBIDDEN')
    if (!deliver) return reject('TEMPLATE_UNAVAILABLE')
    if (!hasApiToken()) return reject('WECHAT_CONTEXT_UNAVAILABLE')

    const data = await deliver(now() + context.time_limit_in_ms)
    log.info('game-announcement-reminders-tick', data)
    if (data.stopped) return { ok: false, code: 'DELIVERY_INCOMPLETE', data }
    return { ok: true, data }
  }
}

module.exports = { createSubscriptions, readConfig, createSubscriptionHandler, sendingLeaseMs }
