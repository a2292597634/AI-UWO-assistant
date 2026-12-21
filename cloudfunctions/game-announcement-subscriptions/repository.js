const collectionName = 'game_announcement_subscriptions'
const announcementCollection = 'game_announcements'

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
    read: (id) => readDocument(collection.doc(id), id),
    transaction: (id, update) =>
      db.runTransaction(async (transaction) => {
        const doc = transaction.collection(collectionName).doc(id)
        const row = await readDocument(doc, id)
        const next = update(row)
        if (!next) return row
        const { _id: _ignored, ...data } = next
        await doc.set({ data })
        return data
      }),
    async announcements() {
      const { data } = await db
        .collection(announcementCollection)
        .field({ _id: true, firstSeenAt: true, publishedAt: true, title: true })
        .orderBy('firstSeenAt', 'desc')
        .limit(50)
        .get()
      return data
    },
    async expiredSending(cutoff, limit) {
      const { data } = await collection
        .where({ state: 'sending', attemptedAt: db.command.lte(cutoff) })
        .field({ _id: true, attemptId: true, attemptedAt: true, revision: true })
        .limit(limit)
        .get()
      return data
    },
    async pending(templateId, cutoff, limit) {
      const { data } = await collection
        .where({ state: 'pending', templateId, grantedAt: db.command.lt(cutoff) })
        .orderBy('grantedAt', 'asc')
        .limit(limit)
        .get()
      return data
    },
  }
}

module.exports = { createRepository }
