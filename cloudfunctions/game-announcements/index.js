const cloud = require('wx-server-sdk')
const { createAnnouncementHandler } = require('./service')
const { storageReader } = require('./static')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = createAnnouncementHandler(
  {
    ...storageReader(cloud),
    async createCode(options) {
      const { buffer } = await cloud.openapi.wxacode.getUnlimited(options)
      return buffer
    },
  },
  () => cloud.getWXContext(),
)
