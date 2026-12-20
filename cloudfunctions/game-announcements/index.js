const cloud = require('wx-server-sdk')
const { createAnnouncementHandler } = require('./service')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const collection = db.collection('game_announcements')
const command = db.command

exports.main = createAnnouncementHandler(
  {
    async createCode(options) {
      const { buffer } = await cloud.openapi.wxacode.getUnlimited(options)
      return buffer
    },
    async detail(id) {
      const { data } = await collection.where({ _id: id }).limit(1).get()
      return data[0]
    },
    async list({ searchPattern, cursor, limit }) {
      const filters = []
      if (searchPattern) filters.push({ searchText: db.RegExp({ regexp: searchPattern }) })
      if (cursor) {
        filters.push(
          command.or([
            { publishedAt: command.lt(cursor.publishedAt) },
            { publishedAt: cursor.publishedAt, _id: command.lt(cursor.id) },
          ]),
        )
      }
      const where = filters.length > 1 ? command.and(filters) : filters[0] || {}
      const { data } = await collection
        .where(where)
        .field({ _id: true, title: true, publishedAt: true, contentRevision: true })
        .orderBy('publishedAt', 'desc')
        .orderBy('_id', 'desc')
        .limit(limit)
        .get()
      return data
    },
  },
  () => cloud.getWXContext(),
)
