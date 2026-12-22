const cloud = require('wx-server-sdk')
const { createHandler } = require('./handler')
const { readOfficialList, readOfficialArticle } = require('./source')
const { syncAnnouncements, articleRecord } = require('./sync')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
let db
function database() {
  return (db ??= cloud.database())
}
const collection = 'game_announcements'

async function readFreshness(ids) {
  const db = database()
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
  return database().runTransaction(async (transaction) => {
    const doc = transaction.collection(collection).doc(id)
    const previous = await getPrevious(doc, id)
    if (previous?.checkedAt >= checkedAt) return false
    await doc.set({
      data: articleRecord(article, checkedAt, previous),
    })
    return true
  })
}

// 一般列表的日期按官網 UTC+9 解讀。置頂列可能沒有時間，要以正文確認。
function definitelyOld(label, now) {
  if (/^[1-9]\d*天前$/.test(label)) return true
  const iso = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(label)
  if (!iso) return false
  const date = iso.slice(1).join('-')
  const end = Date.parse(date + 'T23:59:59+09:00')
  return (
    Number.isFinite(end) &&
    new Date(end + 9 * 3600000).toISOString().slice(0, 10) === date &&
    end < now - 7200000
  )
}

exports.main = createHandler(cloud, async () => {
  const now = Date.now()
  const beijing = new Date(now + 8 * 3600000)
  const hour = beijing.getUTCHours()
  if (hour < 8) return { saved: 0, failed: [], skipped: 0, quiet: true }

  // 只重試尚未查庫的列表讀取。缺頁時保留先讀到的有效首頁，兩次的日期不能混用。
  let list, labels
  for (let attempt = 0; attempt < 2; attempt++) {
    // 避開連續兩次碰到同一段短暫斷線。
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 700))
    const dates = new Map()
    try {
      const result = await readOfficialList((id, label) => {
        if (label || !dates.has(id)) dates.set(id, label)
      })
      if (!list || !result.missingPages?.includes(1)) {
        list = result
        labels = dates
      }
      if (!result.missingPages?.length) break
    } catch (error) {
      if (attempt === 1 && !list) throw error
    }
  }
  const ids = Array.isArray(list) ? list : list.ids
  const checked = new Map()
  // 八個白天雙數整點保留原有全量比對與改稿檢查。其他輪次只判斷近期新文。
  const full = hour % 2 === 0 && beijing.getUTCMinutes() < 15
  if (!full && ids.length && !list.missingPages?.length) {
    const uncertain = ids.filter((id) => !definitelyOld(labels.get(id), now))
    // 額外探測最多預讀四篇正文。單篇無法確認時，避免把其他舊文章一起送回資料庫。
    if (uncertain.length <= 4) {
      await Promise.allSettled(
        uncertain.map(async (id) => {
          const article = await readOfficialArticle(id)
          if (
            article.id === id &&
            Number.isSafeInteger(article.publishedAt) &&
            article.publishedAt > 0
          )
            checked.set(id, article)
        }),
      )
    }
    const candidates = uncertain.filter(
      (id) => !checked.has(id) || checked.get(id).publishedAt >= now - 7200000,
    )
    if (!candidates.length) return { saved: 0, failed: [], skipped: ids.length, probeOnly: true }
    list = Array.isArray(list) ? candidates : { ...list, ids: candidates }
  }
  return syncAnnouncements({
    now,
    readList: async () => list,
    readFreshness,
    readArticle: async (id) => checked.get(id) ?? readOfficialArticle(id),
    upsert,
  })
})
