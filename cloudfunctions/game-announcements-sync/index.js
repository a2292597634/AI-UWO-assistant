const { hasTime, fetchMs, listMs, listRetryMs, retryOnce, requireTime } = require('./budget')
const cloud = require('wx-server-sdk')
const { createHandler } = require('./handler')
const { readOfficialList, readOfficialArticle } = require('./source')
const { syncAnnouncements, articleRecord, processArticles } = require('./sync')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
let db
function database() {
  return (db ??= cloud.database())
}
const collection = 'game_announcements'

async function readFreshness(ids, deadline) {
  const db = database()
  requireTime(deadline, fetchMs)
  const { data } = await db
    .collection(collection)
    .where({ _id: db.command.in(ids) })
    .field({ _id: true, contentRevision: true })
    .limit(ids.length)
    .get()
  return new Map(data.map((row) => [row._id, row.contentRevision]))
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

async function upsert({ id, ...article }, checkedAt, deadline) {
  const store = database()
  requireTime(deadline)
  return store.runTransaction(async (transaction) => {
    requireTime(deadline)
    const doc = transaction.collection(collection).doc(id)
    const previous = await getPrevious(doc, id)
    const data = articleRecord(article, checkedAt, previous)
    if (previous?.checkedAt >= checkedAt || previous?.contentRevision === data.contentRevision)
      return false
    requireTime(deadline)
    await doc.set({ data })
    return true
  })
}

// 一般列表的日期按官網 UTC+9 解讀。置頂列可能沒有時間，要以正文確認。
function definitelyOld(label, start) {
  if (/^[1-9]\d*天前$/.test(label) && Date.now() - start < 86400000) return true
  if (/^[1-9]\d*小時前$/.test(label) && Date.now() - start < 3600000) return true
  const iso = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(label)
  if (!iso) return false
  const date = iso.slice(1).join('-')
  const end = Date.parse(date + 'T23:59:59+09:00')
  return (
    Number.isFinite(end) &&
    new Date(end + 9 * 3600000).toISOString().slice(0, 10) === date &&
    end < start
  )
}

// 官網兩則跨年置頂缺少列表日期。僅補上 2026-12-24 由正文核對的首發日（UTC+9）。
// 新編號與官網明示的日期優先；晨間核對始終重新讀正文，包含這兩則的改稿。
const pinnedDates = new Map([
  ['1757986656829029738', '2025.09.19'],
  ['1761810727906002495', '2025.10.30'],
])
const interval = 15 * 60000

// 只新增，用官方 ID 作為唯一鍵。日間正常路徑不用先讀資料庫。
async function insert({ id, ...article }, now, deadline) {
  const data = { _id: id, ...articleRecord(article, now) }
  requireTime(deadline)
  const store = database().collection(collection)
  requireTime(deadline)
  try {
    const receipt = await store.add({ data })
    if (receipt?._id !== id) throw Error('新增回執不完整')
    return true
  } catch (error) {
    // 只有寫入結果不明或重複投遞才核實該 ID，已有資料絕不覆寫。
    if (!hasTime(deadline)) throw error
    const existing = await getPrevious(store.doc(id), id)
    if (existing?._id === id) return false
    throw error
  }
}

async function getArticle(id, deadline) {
  return retryOnce(deadline, fetchMs, async () => {
    const article = await readOfficialArticle(id)
    if (
      article?.id !== id ||
      !Number.isSafeInteger(article.publishedAt) ||
      article.publishedAt <= 0
    )
      throw Error('公告時間或編號不符')
    return article
  })
}
async function probe(ids, labels, now, slot, last, deadline) {
  const start = slot - interval
  const end = last ? slot + 60000 : slot
  const todo = ids.filter((id) => {
    const label = labels.get(id)
    return !definitelyOld(label === '' ? pinnedDates.get(id) : label, start)
  })
  const excluded = ids.length - todo.length
  let probeOnly = true
  const result = await processArticles({
    pending: todo,
    deadline,
    readArticle: (id) => getArticle(id, deadline),
    shouldWrite: (article) => article.publishedAt >= start && article.publishedAt < end,
    write: (article) => {
      probeOnly = false
      return retryOnce(deadline, 0, () => insert(article, now, deadline))
    },
  })
  return { ...result, skipped: result.skipped + excluded, probeOnly }
}

const offset = 8 * 3600000
const day = 86400000
async function run(scheduledAt, deadline) {
  const now = Date.now()
  const slot = Math.floor(scheduledAt / interval) * interval
  const inDay = (slot + offset) % day
  // 排程送達可能延遲，仍按平台原定時間分配公告。夜間和跨日的舊事件不能補跑。
  if (
    inDay < offset ||
    (now + offset) % day < offset ||
    Math.floor((slot + offset) / day) !== Math.floor((now + offset) / day) ||
    slot > now + 60000
  ) {
    return { saved: 0, failed: [], skipped: 0, quiet: true }
  }

  // 只重試尚未查庫的列表讀取。缺頁時保留先讀到的有效首頁，兩次的日期不能混用。
  let list, labels
  for (let attempt = 0; attempt < 2; attempt++) {
    // 避開連續兩次碰到同一段短暫斷線。
    if (!hasTime(deadline, listMs + attempt * listRetryMs)) {
      if (list) break
      return { saved: 0, failed: [], skipped: 0, deferred: 1 }
    }
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, listRetryMs))
    const dates = new Map()
    try {
      const result = await readOfficialList((id, label) => {
        if (label || !dates.has(id)) dates.set(id, label)
      })
      if (!list || !result.missingPages?.includes(1)) {
        list = result
        labels = dates
      }
      if (result.deniedPages?.length || !result.missingPages?.length) break
    } catch (error) {
      if (attempt === 1 && !list) throw error
    }
  }
  const ids = Array.isArray(list) ? list : list.ids
  if (ids.length > 100) throw Error('官網公告索引超出預期')
  const pageStatus = {
    missingPages: list.missingPages ?? [],
    ...(list.deniedPages?.length ? { deniedPages: list.deniedPages } : {}),
  }
  if (list.missingPages?.includes(1)) return { saved: 0, failed: [], skipped: 0, ...pageStatus }
  if (inDay !== offset) {
    const result = await probe(
      [...new Set(ids)],
      labels,
      now,
      slot,
      inDay === day - interval,
      deadline,
    )
    return { ...result, ...pageStatus }
  }
  const result = await syncAnnouncements({
    now,
    before: slot,
    deadline,
    readList: async () => list,
    readFreshness: (ids) => retryOnce(deadline, fetchMs, () => readFreshness(ids, deadline)),
    readArticle: (id) => getArticle(id, deadline),
    upsert: (item, stamp) => retryOnce(deadline, 0, () => upsert(item, stamp, deadline)),
  })
  return { ...result, ...pageStatus }
}

exports.main = async (event, context) => {
  // 舊版 handler 不傳入截止時間，仍須服從平台給本輪的較短時限。
  const handler = createHandler(
    cloud,
    async (deadline = Date.now() + Number(context?.time_limit_in_ms ?? 60000)) => {
      const scheduledAt = Date.parse(event.Time)
      const result = await run(scheduledAt, deadline)
      return { ...result, scheduledAt }
    },
  )
  const result = await handler(event, context)
  // 線上原有入口只檢查單篇失敗，缺頁也不能回報為完整。
  return result.missingPages?.length || result.deferred ? { ...result, ok: false } : result
}
