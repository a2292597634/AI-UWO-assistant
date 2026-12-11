const pageSize = 20
const validId = (value) => typeof value === 'string' && /^\d{19}$/.test(value)
const invalid = () => ({ ok: false, code: 'INVALID_INPUT' })
const success = (data) => ({ ok: true, data })

const validCursor = (cursor) =>
  cursor && validId(cursor.id) && Number.isSafeInteger(cursor.publishedAt) && cursor.publishedAt > 0

const summary = (row) => ({ id: row._id, title: row.title, publishedAt: row.publishedAt })

function createService(repository) {
  return async function main(event) {
    if (event?.action === 'detail') {
      if (!validId(event.id)) return invalid()
      const row = await repository.detail(event.id)
      return row ? success({ ...summary(row), body: row.body }) : { ok: false, code: 'NOT_FOUND' }
    }
    if (event?.action !== 'list') return invalid()
    const { keyword = '', cursor = null } = event
    if (
      typeof keyword !== 'string' ||
      keyword.length > 80 ||
      (cursor !== null && !validCursor(cursor))
    ) {
      return invalid()
    }
    const searchPattern = keyword
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase()
      .replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&')
    const rows = await repository.list({ searchPattern, cursor, limit: pageSize + 1 })
    const items = rows.slice(0, pageSize).map(summary)
    const last = items.at(-1)
    const nextCursor =
      rows.length > pageSize ? { id: last.id, publishedAt: last.publishedAt } : null
    return success({ items, nextCursor })
  }
}

function createAnnouncementHandler(repository, getContext) {
  const serve = createService(repository)
  return async (event) => {
    const identity = getContext()
    if (
      identity?.APPID !== 'wxd0bc7afdc9cd334a' ||
      identity.ENV !== 'uwo-staging-d4guwh8hyd3932655' ||
      !['wx_client', 'wx_devtools'].includes(identity.SOURCE) ||
      ![undefined, ''].includes(identity.FROM_APPID) ||
      ![undefined, ''].includes(identity.FROM_OPENID) ||
      typeof identity.OPENID !== 'string' ||
      !identity.OPENID ||
      identity.OPENID.length > 100
    )
      return { ok: false, code: 'FORBIDDEN' }
    return serve(event)
  }
}

module.exports = { createService, createAnnouncementHandler }
