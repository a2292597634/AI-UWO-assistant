const { timingSafeEqual } = require('node:crypto')

const functionName = 'game-announcements-sync'
const triggerName = 'game-announcements-every-10-minutes'
const tokenPattern = /^[a-f0-9]{64}$/

function trustedTimer(event, wxContext, context, env) {
  if (
    wxContext?.OPENID ||
    wxContext?.FROM_OPENID ||
    context?.function_name !== functionName ||
    !(context.request_id || context.requestId) ||
    !(context.time_limit_in_ms > 0 && context.time_limit_in_ms <= 60_000) ||
    event?.TriggerName !== triggerName ||
    typeof event.Time !== 'string' ||
    !Number.isFinite(Date.parse(event.Time))
  )
    return false
  if (wxContext?.SOURCE === 'wx_trigger') {
    return (
      wxContext.APPID === 'wxd0bc7afdc9cd334a' && (event.Type === 'timer' || event.Type === 'Timer')
    )
  }
  if (wxContext?.SOURCE || event.Type !== 'Timer') return false
  const token = env.GAME_ANNOUNCEMENTS_TIMER_TOKEN
  return (
    tokenPattern.test(token) &&
    tokenPattern.test(event.Message) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(event.Message))
  )
}

function createHandler(cloud, run, env = process.env) {
  return async (event, context) => {
    if (!trustedTimer(event, cloud.getWXContext(), context, env)) {
      return { ok: false, code: 'FORBIDDEN' }
    }
    const result = await run(Date.now() + Number(context.time_limit_in_ms))
    return {
      ok: result.failed.length === 0 && !result.missingPages?.length && !result.deferred,
      ...result,
    }
  }
}

module.exports = { createHandler, trustedTimer }
