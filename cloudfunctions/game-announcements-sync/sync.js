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
const refreshMs = 4 * 60 * 60 * 1000
const maxPerCycle = 24

async function syncAnnouncements({
  now = Date.now(),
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
  const existing = await readFreshness(ids)
  const missing = ids.filter((id) => !existing.has(id))
  const stale = ids.filter((id) => existing.has(id) && existing.get(id) <= now - refreshMs)
  const pending = [...missing, ...stale].slice(0, maxPerCycle)
  let saved = 0
  const failed = []

  async function processNext() {
    let id
    while ((id = pending.shift()) !== undefined) {
      try {
        const article = await readArticle(id)
        if (await upsert(article, now)) saved++
      } catch (error) {
        failed.push(id)
        log.warn('公告同步失敗', id, error instanceof Error ? error.message : '未知錯誤')
      }
    }
  }

  const skipped = ids.length - pending.length
  await Promise.all(Array.from({ length: Math.min(maxWorkers, pending.length) }, processNext))
  return { saved, failed: failed.sort(), skipped, missingPages }
}

module.exports = { syncAnnouncements, articleRecord }
