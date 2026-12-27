// 兩個函數獨立打包。修改後將本檔原樣複製到 game-announcements-sync，由契約測試比對。
const appId = 'wxd0bc7afdc9cd334a'
const sendingLeaseMs = 120_000
const thingField = /^thing\d{1,3}$/

function readConfig(env) {
  const {
    GAME_ANNOUNCEMENT_TEMPLATE_ID: templateId,
    GAME_ANNOUNCEMENT_TITLE_FIELD: titleField,
    GAME_ANNOUNCEMENT_TIME_FIELD: timeField,
    GAME_ANNOUNCEMENT_CATEGORY_FIELD: categoryField,
    GAME_ANNOUNCEMENT_MINIPROGRAM_STATE: state,
  } = env
  if (
    !/^[a-zA-Z0-9_-]{20,128}$/.test(templateId) ||
    !thingField.test(titleField) ||
    !/^(?:time|date)\d{1,3}$/.test(timeField) ||
    (categoryField && (!thingField.test(categoryField) || categoryField === titleField)) ||
    !['developer', 'trial', 'formal'].includes(state)
  )
    return null
  return { templateId, titleField, timeField, categoryField, state }
}

function readEventConfig(env, now) {
  const value = env.GAME_ANNOUNCEMENT_EVENTS_FROM
  if (typeof value !== 'string' || !/^[1-9]\d{12}$/.test(value) || Number(value) > now) return null
  const config = readConfig(env)
  return config && { ...config, eventsFrom: Number(value) }
}

const collectionName = 'game_announcement_subscriptions'

async function readDocument(doc, id) {
  try {
    const { data } = await doc.get()
    return Number.isSafeInteger(data?.revision) ? data : undefined
  } catch (error) {
    if (
      error?.errCode === -501001 &&
      error.message === 'document.get:fail -501001 resource system error. Document not found'
    )
      return
    if (
      String(error?.errCode) === '-1' &&
      error.message === 'document.get:fail document with _id ' + id + ' does not exist'
    )
      return
    throw error
  }
}

function createRepository(db) {
  const collection = db.collection(collectionName)
  return {
    async hasOpenAttempt(templateId, eventKeys, now) {
      const { data } = await collection
        .where({
          templateId,
          eventKey: db.command.in(eventKeys),
          state: db.command.in(['pending', 'sending']),
          leaseUntil: db.command.gt(now),
        })
        .field({ _id: true })
        .limit(1)
        .get()
      return data.length > 0
    },
    async pending(templateId, cutoff, limit, updatesOnly) {
      const { data } = await collection
        .where({
          state: 'pending',
          templateId,
          grantedAt: db.command.lt(cutoff),
          ...(updatesOnly ? { includeUpdates: true } : {}),
        })
        .orderBy('grantedAt', 'asc')
        .limit(limit)
        .get()
      return data
    },
    read: (id) => readDocument(collection.doc(id), id),
    // 以版本作單筆條件寫入。即使兩個實例同時讀到 pending，也只有成功更新該版者可發送。
    async transaction(id, update) {
      const row = await readDocument(collection.doc(id), id)
      const next = update(row)
      if (!next) return row
      const { _id: _ignored, ...data } = next
      if (!row) {
        const created = await collection.add({ data: { ...data, _id: id } })
        if (created?._id !== id) throw Error('公告授權建立回執不明')
        return data
      }
      const expected = { _id: id, revision: row.revision, state: row.state }
      if (next.state === 'sending' && next.kind === 'update') expected.includeUpdates = true
      if (row.state === 'sending' && row.attemptId) expected.attemptId = row.attemptId
      const patch = { ...data }
      for (const key of [
        'attemptId',
        'attemptedAt',
        'announcementId',
        'contentRevision',
        'kind',
        'eventKey',
        'leaseUntil',
      ]) {
        if (Object.hasOwn(row, key) && !Object.hasOwn(data, key)) patch[key] = db.command.remove()
      }
      const result = await collection.where(expected).update({ data: patch })
      if (result?.stats?.updated === 1) return data
      if (result?.stats?.updated !== 0) throw Error('公告授權更新回執不明')
      return readDocument(collection.doc(id), id)
    },
  }
}
module.exports = { appId, sendingLeaseMs, readConfig, readEventConfig, createRepository }
