const { createHash } = require('crypto')
const rules = require('./paid-officers.json')
const ids = Object.keys(rules)
const regularIds = new Set(require('./regular-officers.json'))
const collection = 'fleet_ownership'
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
// 首次讀取也在交易中建檔，避免兩台裝置各自推斷預設值。
async function ownership(db, ownerUid, payload) {
  if (!ownerUid) return { ok: false, code: 'unauthenticated', message: '無法確認身分' }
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
  return db.runTransaction(async (tx) => {
    const doc = tx.collection(collection).doc(key)
    // 新端 PG 在交易中可能以通用系統錯誤回報文件缺失，不能只判斷錯誤碼。
    const { data } = await doc.get().catch((error) => {
      if (
        error?.errCode === -501001 &&
        error.message === 'document.get:fail -501001 resource system error. Document not found'
      )
        return { data: null }
      if (
        (error?.errCode === -1 || error?.errCode === '-1') &&
        error.message === 'document.get:fail document with _id ' + key + ' does not exist'
      )
        return { data: null }
      throw error
    })
    if (
      data !== null &&
      (!data ||
        data.key !== key ||
        !Number.isSafeInteger(data.version) ||
        data.version < 1 ||
        !validRecord(data))
    )
      throw Error('持有資料異常')
    if (write && (!data || payload.version !== data.version)) {
      return { ok: false, code: 'conflict', message: '名單已更新' }
    }
    if (write && data.known.some((id) => !payload.known.includes(id)))
      return { ok: false, code: 'invalid-state', message: '請更新小程序' }
    const record = write
      ? { key, version: data.version + 1, known: payload.known, owned: payload.owned }
      : data
        ? // 規則更新後，舊名單可能缺少新前置。只在讀取時過濾，不改寫原記錄。
          { key, version: data.version, owned: eligible(data.owned), known: data.known }
        : { key, version: 1, owned: ids, known: ids }
    // 舊版僅提交付費選擇，保留同一版本中已取消的普通人物。舊記錄沒有此欄時預設全部取得。
    record.regularExcluded =
      (write ? payload.regularExcluded : undefined) ?? data?.regularExcluded ?? []
    if (write || !data) await doc.set({ data: record })
    return { ok: true, data: record }
  })
}
module.exports = { ownership, collection }
