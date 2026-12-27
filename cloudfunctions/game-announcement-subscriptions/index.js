const cloud = require('wx-server-sdk')
const { createRepository, readEventConfig } = require('./delivery-shared')
const { createSubscriptions, createSubscriptionHandler } = require('./service')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 每次讀取切換時間，暖啟動實例也能在預定時刻開啟訂閱。
let repository
function subscribe(event, openid) {
  repository ??= createRepository(cloud.database())
  const config = readEventConfig(process.env, Date.now())
  return createSubscriptions(repository, config)(event, openid)
}

exports.main = createSubscriptionHandler({
  getContext: () => cloud.getWXContext(),
  subscribe,
  // 已排隊或遲到的計時事件只回覆停用，不接觸資料庫或微信發送介面。
  deliver: async () => ({ paused: true, sent: 0 }),
  hasApiToken: () => Boolean(process.env.WX_API_TOKEN || process.env.WX_TRIGGER_API_TOKEN_V0),
})
