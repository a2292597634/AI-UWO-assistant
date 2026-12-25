const { getOptionalDocument } = require('./fleet-config-repository')
const { createHash } = require('crypto')
const rules = require('./paid-officers.json')
const ids = Object.keys(rules)
const regularIds = new Set(require('./regular-officers.json'))
const collection = 'fleet_ownership'
// schemaVersion 表示業務結構，version 僅用於每次寫入的併發校驗。舊資料未標版本時視為 v1。
const schemaVersion = 1
const incompatible = () => ({
  ok: false,
  code: 'invalid-state',
  message: '持有資料格式需更新，請保留待同步變更並更新小程序',
})
function valid(ids) {
  return (
    Array.isArray(ids) &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(rules, id))
  )
}
function validRecord({ known, owned, regularExcluded = [] }) {
  return (
    valid(known) &&
    valid(owned) &&
    owned.every((id) => known.includes(id)) &&
    Array.isArray(regularExcluded) &&
    new Set(regularExcluded).size === regularExcluded.length &&
    regularExcluded.every((id) => regularIds.has(id))
  )
}
function eligible(owned) {
  const selected = new Set(owned)
  return owned.filter((id) => rules[id].every((parent) => selected.has(parent)))
}
// 舊端維持首次建檔；手動模式以版本 0 代表尚未建檔。
async function ownership(db, ownerUid, payload) {
  if (!ownerUid) return { ok: false, code: 'unauthenticated', message: '無法確認身分' }
  if (payload.schemaVersion !== undefined && payload.schemaVersion !== schemaVersion)
    return incompatible()
  const key = createHash('sha256').update(ownerUid).digest('hex').slice(0, 32)
  // 微信會附加 userInfo 等平台資料。只用名單契約欄位辨識寫入，身分仍取自可信上下文。
  const write = ['key', 'version', 'known', 'owned', 'regularExcluded'].some((field) =>
    Object.prototype.hasOwnProperty.call(payload, field),
  )
  if (
    write &&
    (payload.key !== key ||
      !Number.isSafeInteger(payload.version) ||
      !validRecord(payload) ||
      eligible(payload.owned).length !== payload.owned.length)
  ) {
    return { ok: false, code: 'invalid-state', message: '持有資料無效，請重新載入' }
  }
  if (!write && payload.manual === true && payload.resumeKey === key)
    return { ok: true, data: { confirmedKey: key } }
  return db.runTransaction(async (tx) => {
    const doc = tx.collection(collection).doc(key)
    const { data } = await getOptionalDocument(doc, key)
    if (data?.schemaVersion !== undefined && data.schemaVersion !== schemaVersion)
      return incompatible()
    if (
      data !== null &&
      (!data ||
        data.key !== key ||
        !Number.isSafeInteger(data.version) ||
        data.version < 1 ||
        !validRecord(data))
    )
      throw Error('持有資料異常')
    const firstSave = !data && payload.manual === true && payload.version === 0
    if (write && !firstSave && (!data || payload.version !== data.version)) {
      return { ok: false, code: 'conflict', message: '名單已更新' }
    }
    if (write && data && data.known.some((id) => !payload.known.includes(id)))
      return { ok: false, code: 'invalid-state', message: '請更新小程序' }
    const record = write
      ? { key, version: (data?.version ?? 0) + 1, known: payload.known, owned: payload.owned }
      : data
        ? // 規則更新後，舊名單可能缺少新前置。只在讀取時過濾，不改寫原記錄。
          { key, version: data.version, owned: eligible(data.owned), known: data.known }
        : { key, version: payload.manual === true ? 0 : 1, owned: ids, known: ids }
    // 舊版僅提交付費選擇，保留同一版本中已取消的普通人物。舊記錄沒有此欄時預設全部取得。
    record.regularExcluded =
      (write ? payload.regularExcluded : undefined) ?? data?.regularExcluded ?? []
    if (!data && !write && payload.manual === true) return { ok: true, data: record }
    if (!data) await doc.set({ data: { ...record, schemaVersion } })
    else if (write) {
      if (!Number.isSafeInteger(record.version)) return incompatible()
      // 更新交易只提交本版允許修改的欄位，保留未知伺服端擴充，忽略客戶端額外資料。
      const patch = {
        schemaVersion,
        version: record.version,
        known: record.known,
        owned: record.owned,
      }
      if (payload.regularExcluded !== undefined) patch.regularExcluded = record.regularExcluded
      const result = await doc.update({ data: patch })
      if (result?.stats?.updated !== 1) throw Error('持有名單寫入結果不明')
    }
    return { ok: true, data: record }
  })
}
module.exports = { ownership, collection }
