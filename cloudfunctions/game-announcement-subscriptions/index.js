const cloud = require('wx-server-sdk')
const { createRepository } = require('./repository')
const { createSubscriptions, readConfig, createSubscriptionHandler } = require('./service')
const { createDelivery } = require('./worker')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const repository = createRepository(cloud.database())
const config = readConfig(process.env)
const subscribe = createSubscriptions(repository, config)
const deliver =
  config &&
  createDelivery(repository, config, (payload) => cloud.openapi.subscribeMessage.send(payload))

exports.main = createSubscriptionHandler({
  getContext: () => cloud.getWXContext(),
  subscribe,
  deliver,
  hasApiToken: () => Boolean(process.env.WX_API_TOKEN || process.env.WX_TRIGGER_API_TOKEN_V0),
})
