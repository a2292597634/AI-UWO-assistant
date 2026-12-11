const cloud = require('wx-server-sdk')
const { createHandler } = require('./handler')
const { readOfficialList, readOfficialArticle } = require('./source')
const { syncAnnouncements } = require('./sync')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const collection = 'game_announcements'

async function readFreshness(ids) {
  const { data } = await db
    .collection(collection)
    .where({ _id: db.command.in(ids) })
    .field({ _id: true, checkedAt: true })
    .limit(ids.length)
    .get()
  return new Map(data.map((row) => [row._id, row.checkedAt ?? 0]))
}

async function getPrevious(doc, id) {
  try {
    return (await doc.get()).data
  } catch (error) {
    // 雲環境的文件缺失有兩種 SDK 回應，其他錯誤保留重試。
    if (
      error?.errCode === -501001 &&
      error.message === 'document.get:fail -501001 resource system error. Document not found'
    )
      return null
    if (
      String(error?.errCode) === '-1' &&
      error.message === 'document.get:fail document with _id ' + id + ' does not exist'
    )
      return null
    throw error
  }
}

async function upsert({ id, ...article }, checkedAt) {
  return db.runTransaction(async (transaction) => {
    const doc = transaction.collection(collection).doc(id)
    const previous = await getPrevious(doc, id)
    if (previous?.checkedAt >= checkedAt) return false
    await doc.set({
      data: { ...article, checkedAt, firstSeenAt: previous?.firstSeenAt ?? checkedAt },
    })
    return true
  })
}

exports.main = createHandler(cloud, () =>
  syncAnnouncements({
    readList: readOfficialList,
    readFreshness,
    readArticle: readOfficialArticle,
    upsert,
  }),
)
