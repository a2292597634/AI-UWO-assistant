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
  const ids = [...new Set(await readList())]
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
  return { saved, failed: failed.sort(), skipped }
}

module.exports = { syncAnnouncements }
