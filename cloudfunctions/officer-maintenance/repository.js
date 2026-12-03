/**
 * 航海士維護工單 CloudBase 儲存庫。
 *
 * 所有條件更新均同時比對工單 ID、revision 與 updatedAt，避免較舊畫面
 * 覆蓋任何後續保存的工單內容。
 */

const COLLECTION = 'officer_maintenance_work_orders'
const QUERY_PAGE_SIZE = 100

const getIdempotencyDocumentId = (ownerUid, idempotencyKey) =>
  `idempotency_${encodeURIComponent(ownerUid)}_${encodeURIComponent(idempotencyKey)}`

const sortNewestFirst = (records) =>
  [...records].sort((left, right) => {
    const timeComparison = String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''))
    return timeComparison || (right.revision ?? 0) - (left.revision ?? 0)
  })

/**
 * CloudBase 對普通巢狀物件會按子欄位合併；這些欄位可從 null 變為物件，
 * 必須用 set 整體替換，否則會嘗試在 null 上建立子欄位。
 */
const withNullableObjectReplacements = (db, data) => {
  const next = { ...data }
  for (const key of ['portraitMeta', 'reviewedData']) {
    if (Object.prototype.hasOwnProperty.call(data, key)) next[key] = db.command.set(data[key])
  }
  return next
}

function createRepository(db) {
  const collection = db.collection(COLLECTION)
  let collectionReady = false

  async function ensureCollection() {
    if (collectionReady) return
    try {
      await db.createCollection(COLLECTION)
    } catch {
      // 集合已存在或正由另一個請求建立時，後續查詢仍可繼續。
    }
    collectionReady = true
  }

  async function getAll(filter = {}) {
    await ensureCollection()
    const records = []
    let offset = 0
    while (true) {
      const result = await collection.where(filter).skip(offset).limit(QUERY_PAGE_SIZE).get()
      records.push(...result.data)
      if (result.data.length < QUERY_PAGE_SIZE) return records
      offset += result.data.length
    }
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

  async function findByWorkOrderId(workOrderId) {
    const records = await getAll({ workOrderId })
    return records[0] ?? null
  }

  async function findByOwnerAndIdempotencyKey(ownerUid, idempotencyKey) {
    const records = await getAll({ ownerUid, idempotencyKey })
    return records[0] ?? null
  }

  /**
   * 以 owner + 幂等鍵的 deterministic 文件 ID 做交易式一次性插入，
   * 避免網路重試在 check-then-insert 競態下建立兩筆新增工單。
   */
  async function insertIfAbsent(record) {
    await ensureCollection()
    const existing = await findByOwnerAndIdempotencyKey(record.ownerUid, record.idempotencyKey)
    if (existing) return existing
    const now = new Date().toISOString()
    const { _id: _ignoredId, ...data } = {
      ...record,
      createdAt: record.createdAt ?? now,
      updatedAt: record.updatedAt ?? now,
      revision: record.revision ?? 1,
    }
    const documentId = getIdempotencyDocumentId(record.ownerUid, record.idempotencyKey)
    if (typeof db.runTransaction !== 'function' || typeof collection.doc !== 'function') {
      const result = await collection.add({ data })
      return { ...data, _id: result._id }
    }
    return db.runTransaction(async (transaction) => {
      const document = transaction.collection(COLLECTION).doc(documentId)
      const current = await document.get()
      if (current?.data) return current.data
      await document.set({ data })
      return { ...data, _id: documentId }
    })
  }

  async function listByOwner(ownerUid) {
    return sortNewestFirst(await getAll({ ownerUid }))
  }

  async function listByStatus(status) {
    return sortNewestFirst(await getAll({ status }))
  }

  /**
   * 以 workOrderId、revision、updatedAt 三欄執行 compare-and-swap。
   * revision 只由儲存庫遞增，呼叫端無法指定下一個版本。
   */
  async function updateIfCurrent(workOrderId, revision, updatedAt, patch) {
    await ensureCollection()
    const nextUpdatedAt = new Date().toISOString()
    const data = withNullableObjectReplacements(db, {
      ...patch,
      revision: revision + 1,
      updatedAt: nextUpdatedAt,
    })
    const result = await collection.where({ workOrderId, revision, updatedAt }).update({
      data,
    })
    if (!result.stats || result.stats.updated !== 1) return null
    return findByWorkOrderId(workOrderId)
  }

  // 意圖與工單共用受保護集合。意圖沒有 workOrderId、ownerUid 或 status，
  // 不會出現在任何工單清單或同步查詢中。
  async function beginPortraitIntent(id, data) {
    await ensureCollection()
    await collection.add({ data: { ...data, _id: id } })
  }

  async function listDuePortraitIntents(time) {
    await ensureCollection()
    return (
      await collection
        .where({ portraitCleanupAt: db.command.lte(time) })
        .orderBy('portraitCleanupAt', 'asc')
        .limit(4)
        .field({ _id: true, portraitCleanupAt: true })
        .get()
    ).data
  }

  async function claimPortraitIntent(id, previousTime, nextTime) {
    return db.runTransaction(async (tx) => {
      const document = tx.collection(COLLECTION).doc(id)
      const intent = (await document.get()).data
      if (!intent?.portraitPath || intent.portraitCleanupAt !== previousTime) return null
      await document.update({ data: { portraitCleanupAt: nextTime } })
      return intent
    })
  }

  return {
    beginPortraitIntent,
    listDuePortraitIntents,
    claimPortraitIntent,
    identifyPortraitIntent: (id, fileID) => collection.doc(id).update({ data: { fileID } }),
    removePortraitIntent: (id) => collection.doc(id).remove(),
    insert,
    insertIfAbsent,
    findByWorkOrderId,
    findByOwnerAndIdempotencyKey,
    listByOwner,
    listByStatus,
    updateIfCurrent,
  }
}

module.exports = { createRepository }
