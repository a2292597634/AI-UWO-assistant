const pageSize = 20
const validId = (value) => typeof value === 'string' && /^\d{19}$/.test(value)
const invalid = () => ({ ok: false, code: 'INVALID_INPUT' })
const success = (data) => ({ ok: true, data })

const validCursor = (cursor) =>
  cursor && validId(cursor.id) && Number.isSafeInteger(cursor.publishedAt) && cursor.publishedAt > 0

const summary = (row) => ({
  id: row._id,
  title: row.title,
  publishedAt: row.publishedAt,
  ...(typeof row.contentRevision === 'string' && /^[a-f0-9]{64}$/.test(row.contentRevision)
    ? { contentRevision: row.contentRevision }
    : {}),
})

// 只接受固定入口，配隊碼完全不含玩家資訊。快取僅在本雲函數實例內有效。
const sharePages = new Map([
  ['adventure', 'pages/adventure-fleet/index'],
  ['battle', 'subpkg-fleet/pages/index/index'],
  ['announcement', 'subpkg-game-announcements/pages/detail/index'],
])

function createService(repository) {
  const codes = new Map()
  async function shareCode(event) {
    const { target, id } = event
    const page = sharePages.get(target)
    const article = target === 'announcement'
    if (
      !page ||
      // 微信會附加 userInfo 和 tcbContext，只忽略這兩個欄位。身分仍由入口的 getWXContext 核對。
      Object.keys(event).some(
        (key) =>
          key !== 'userInfo' &&
          key !== 'tcbContext' &&
          key !== 'action' &&
          key !== 'target' &&
          !(article && key === 'id'),
      )
    )
      return invalid()
    if (article && !validId(id)) return invalid()
    const scene = article ? id : target
    try {
      if (article && !(await repository.detail(id))) return { ok: false, code: 'NOT_FOUND' }
      if (!codes.has(scene)) {
        const buffer = await repository.createCode({
          page,
          scene,
          envVersion: 'release',
          width: 430,
          checkPath: true,
        })
        if (
          !Buffer.isBuffer(buffer) ||
          buffer.length > 256 * 1024 ||
          !(
            buffer.subarray(0, 3).toString('hex') === 'ffd8ff' ||
            buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          )
        )
          throw new Error('無效圖片')
        if (codes.size >= 32) codes.delete(codes.keys().next().value)
        codes.set(scene, buffer.toString('base64'))
      }
      return success({ base64: codes.get(scene) })
    } catch (error) {
      if (error?.code === 'COS_DENIED') return { ok: false, code: 'FORBIDDEN' }
      return { ok: false, code: 'CODE_UNAVAILABLE' }
    }
  }
  return async function main(event) {
    if (event?.action === 'snapshot') {
      if (
        typeof event.file !== 'string' ||
        Object.keys(event).some(
          (key) => !['action', 'file', 'userInfo', 'tcbContext'].includes(key),
        )
      )
        return invalid()
      try {
        const value = await repository.snapshot(event.file)
        return value ? success(value) : { ok: false, code: 'NOT_FOUND' }
      } catch (error) {
        if (error?.code === 'COS_DENIED') return { ok: false, code: 'FORBIDDEN' }
        if (['WITHDRAWN', 'REPLACED'].includes(error?.code)) return { ok: false, code: error.code }
        return { ok: false, code: 'UNAVAILABLE' }
      }
    }
    if (event?.action === 'shareCode') return shareCode(event)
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
