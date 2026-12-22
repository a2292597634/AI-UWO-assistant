/** 航海士資料錯誤回報 CloudBase 儲存庫。 */

const COLLECTION = 'officer_error_reports'
const QUERY_PAGE_SIZE = 100
const SUMMARY_FIELDS = {
  _id: true,
  reportId: true,
  officerId: true,
  errorTypes: true,
  status: true,
  revision: true,
  updatedAt: true,
  createdAt: true,
}

const newestFirst = (records) =>
  [...records].sort((left, right) =>
    String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? '')),
  )

function createErrorReportRepository(db) {
  const collection = db.collection(COLLECTION)
  let collectionReady = false

  async function ensureCollection() {
    if (collectionReady) return
    try {
      await db.createCollection(COLLECTION)
    } catch {
      // 集合已存在或同時由其他請求建立時，後續查詢仍可繼續。
    }
    collectionReady = true
  }

  // _id 唯一且不因補充、狀態變更而移動。不可依當下的陣列位置跳過已讀頁數。
  async function select(filter, after, size) {
    await ensureCollection()
    const where = after ? { ...filter, _id: db.command.gt(after) } : filter
    const { data } = await collection.where(where).orderBy('_id', 'asc').limit(size).get()
    if (
      !Array.isArray(data) ||
      data.length > size ||
      data.some(
        (row, i) =>
          typeof row._id !== 'string' || !row._id || row._id <= (i ? data[i - 1]._id : after),
      )
    )
      throw new Error('回報清單游標異常')
    return data
  }

  async function getAll(filter) {
    const records = []
    let after = ''
    while (true) {
      const rows = await select(filter, after, QUERY_PAGE_SIZE)
      records.push(...rows)
      if (rows.length < QUERY_PAGE_SIZE) return records
      after = rows[rows.length - 1]._id
    }
  }

  async function readPage(filter, after, limit) {
    if (!Number.isInteger(limit) || limit < 1 || limit >= QUERY_PAGE_SIZE)
      throw new Error('回報分頁筆數無效')
    // 新版摘要保留更新倒序，同時間由唯一鍵打破平手。游標保存上頁結尾原值，不必再找到該行。
    await ensureCollection()
    const where = after
      ? db.command.or([
          { ...filter, updatedAt: db.command.lt(after.updatedAt) },
          { ...filter, updatedAt: after.updatedAt, _id: db.command.gt(after.id) },
        ])
      : filter
    const { data } = await collection
      .where(where)
      .field(SUMMARY_FIELDS)
      .orderBy('updatedAt', 'desc')
      .orderBy('_id', 'asc')
      .limit(limit + 1)
      .get()
    if (!Array.isArray(data) || data.length > limit + 1) throw new Error('回報分頁無效')
    const cursor = (row) => ({ updatedAt: row.updatedAt, id: row._id })
    let previous = after
    for (const row of data) {
      if (
        typeof row._id !== 'string' ||
        !row._id ||
        typeof row.updatedAt !== 'string' ||
        !row.updatedAt ||
        (previous &&
          (row.updatedAt > previous.updatedAt ||
            (row.updatedAt === previous.updatedAt && row._id <= previous.id)))
      )
        throw new Error('回報清單游標異常')
      previous = cursor(row)
    }
    return {
      items: data.slice(0, limit),
      after: data.length > limit ? cursor(data[limit - 1]) : null,
    }
  }

  async function countPending() {
    await ensureCollection()
    const result = await collection.where({ status: 'pending' }).count()
    if (!Number.isSafeInteger(result.total) || result.total < 0) throw new Error('回報筆數無效')
    return result.total
  }

  async function insert(record) {
    await ensureCollection()
    const now = new Date().toISOString()
    const stored = {
      ...record,
      createdAt: record.createdAt ?? now,
      updatedAt: record.updatedAt ?? now,
      revision: record.revision ?? 1,
    }
    const result = await collection.add({ data: stored })
    return { ...stored, _id: result._id }
  }

  async function insertOnce(documentId, record) {
    await ensureCollection()
    return db.runTransaction(async (tx) => {
      const document = tx.collection(COLLECTION).doc(documentId)
      let existing
      try {
        existing = (await document.get()).data
      } catch (error) {
        // 相容已確認的 PG 及舊環境缺文件回應；其他資料庫故障不能當作首次建立。
        const pgMissing =
          error?.errCode === -501001 &&
          error.message === 'document.get:fail -501001 resource system error. Document not found'
        const legacyMissing =
          [-1, '-1'].includes(error?.errCode) &&
          error.message === `document.get:fail document with _id ${documentId} does not exist`
        if (!pgMissing && !legacyMissing) throw error
      }
      if (
        existing &&
        !Array.isArray(existing) &&
        Object.keys(existing).some((key) => key !== '_id')
      )
        return existing
      await document.set({ data: record })
      return record
    })
  }

  async function findByReportId(reportId) {
    await ensureCollection()
    const { data } = await collection.where({ reportId }).limit(1).get()
    return data[0] ?? null
  }

  async function listByOwner(ownerOpenId) {
    return newestFirst(await getAll({ ownerOpenId }))
  }

  async function listByStatus(status) {
    return newestFirst(await getAll({ status }))
  }

  async function updateIfCurrent(reportId, revision, updatedAt, patch) {
    await ensureCollection()
    const result = await collection.where({ reportId, revision, updatedAt }).update({
      data: {
        ...patch,
        revision: revision + 1,
        updatedAt: new Date().toISOString(),
      },
    })
    if (!result.stats || result.stats.updated !== 1) return null
    return findByReportId(reportId)
  }

  return {
    insert,
    insertOnce,
    findByReportId,
    readPage,
    countPending,
    listByOwner,
    listByStatus,
    updateIfCurrent,
  }
}

module.exports = { createErrorReportRepository }
