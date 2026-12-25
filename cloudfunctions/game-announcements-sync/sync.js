const { hasTime, fetchMs, requireTime, deferred } = require('./budget')
const { createHash } = require('crypto')

// 以已清理的公開內容辨認同一篇改稿。物件屬性順序不影響版本，圖文順序仍保留。
function articleRecord(article, checkedAt, previous) {
  const content = JSON.stringify([article.title, article.publishedAt, article.body], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  )
  return {
    ...article,
    contentRevision: createHash('sha256').update(content).digest('hex'),
    checkedAt,
    firstSeenAt: previous?.firstSeenAt ?? checkedAt,
  }
}

const maxWorkers = 4

async function syncAnnouncements({
  now = Date.now(),
  before = Infinity,
  deadline = Infinity,
  readList,
  readFreshness,
  readArticle,
  upsert,
  log = console,
}) {
  const list = await readList()
  const { ids: found, missingPages } = Array.isArray(list) ? { ids: list, missingPages: [] } : list
  for (const page of missingPages) log.warn('公告索引缺頁，下一輪排程再檢查', page)
  if (missingPages.includes(1)) return { saved: 0, failed: [], skipped: 0, missingPages }
  const ids = [...new Set(found)]
  if (ids.length > 100) throw new Error('官網公告索引超出預期')
  if (!ids.length) return { saved: 0, failed: [], skipped: 0, missingPages }
  if (!hasTime(deadline, fetchMs))
    return { saved: 0, failed: [], skipped: 0, missingPages, deferred: ids.length }
  let existing
  try {
    existing = await readFreshness(ids)
  } catch (error) {
    if (error !== deferred) throw error
    return { saved: 0, failed: [], skipped: 0, missingPages, deferred: ids.length }
  }
  const missing = ids.filter((id) => !existing.has(id))
  // 全日只做一次比對，兩頁都要覆蓋。先補漏，再核對既有文章。
  const pending = [...missing, ...ids.filter((id) => existing.has(id))]
  const result = await processArticles({
    pending,
    deadline,
    readArticle,
    log,
    shouldWrite(article) {
      if (article.publishedAt >= before) return false
      return (
        !existing.has(article.id) ||
        existing.get(article.id) !== articleRecord(article, now).contentRevision
      )
    },
    write: (article) => upsert(article, now),
  })
  return { ...result, missingPages }
}

// 晨間與日間共用併發上限、預留時間和結果分類，不將未開始的文章計入已略過。
async function processArticles({
  pending,
  deadline,
  readArticle,
  shouldWrite,
  write,
  log = console,
}) {
  const total = pending.length
  const failed = []
  const deniedArticles = []
  let saved = 0,
    unwritten = 0
  async function next() {
    while (pending.length && hasTime(deadline, fetchMs)) {
      const id = pending.shift()
      let stage = 'article'
      try {
        const article = await readArticle(id)
        if (article?.id !== id) throw Error('公告編號不符')
        if (!shouldWrite(article)) continue
        stage = 'upsert'
        requireTime(deadline)
        if (await write(article)) saved++
      } catch (error) {
        if (error === deferred) {
          unwritten++
          return
        }
        if (stage === 'article' && error?.officialStatus === 403) deniedArticles.push(id)
        failed.push(id)
        log.warn('公告同步失敗', id, stage)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(total, maxWorkers) }, next))
  const remaining = pending.length + unwritten
  return {
    saved,
    failed: failed.sort(),
    ...(deniedArticles.length ? { deniedArticles: deniedArticles.sort() } : {}),
    skipped: total - saved - failed.length - remaining,
    ...(remaining ? { deferred: remaining } : {}),
  }
}

module.exports = { syncAnnouncements, articleRecord, processArticles }
