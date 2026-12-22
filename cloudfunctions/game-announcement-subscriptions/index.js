const cloud = require('wx-server-sdk')
const { createRepository } = require('./repository')
const { createSubscriptions, createSubscriptionHandler } = require('./service')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 暫停新訂閱。空模板隱藏入口及其影片，已登記的使用者仍可查看與取消。
let subscriptions
function subscribe(event, openid) {
  subscriptions ??= createSubscriptions(createRepository(cloud.database()), null)
  return subscriptions(event, openid)
}

exports.main = createSubscriptionHandler({
  getContext: () => cloud.getWXContext(),
  subscribe,
  // 已排隊或遲到的計時事件只回覆停用，不接觸資料庫或微信發送介面。
  deliver: async () => ({ paused: true, sent: 0 }),
  hasApiToken: () => Boolean(process.env.WX_API_TOKEN || process.env.WX_TRIGGER_API_TOKEN_V0),
})
