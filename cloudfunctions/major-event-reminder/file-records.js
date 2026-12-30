// 保留既有六類記錄的鍵與內容。帳號索引獨立放在加密目錄。
const { createHash } = require('node:crypto')
const { occurrenceKey, LEADS } = require('./policy')
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const key = (name, id) => name + '/' + id
function check(ok) {
  if (!ok) throw Error('提醒檔案資料不一致')
}
function split(records) {
  const groups = new Map()
  for (const [path, row] of records) {
    if (!path.startsWith('subscriptions/')) continue
    const { id, ownerUid: uid } = row
    check(
      typeof uid === 'string' &&
        uid &&
        row.key === occurrenceKey(row.occurrence) &&
        id === hash(uid, row.key) &&
        path === key('subscriptions', id),
    )
    check(Array.isArray(row.slots) && row.slots.length === 3 && Number.isSafeInteger(row.expiresAt))
    groups.set(id, new Map([[path, row]]))
  }
  for (const [path, row] of records) {
    const [kind, id] = path.split('/')
    check(id && path === key(kind, id) && row && typeof row === 'object')
    const uid = row.ownerUid
    let slot
    switch (kind) {
      case 'subscriptions':
        continue
      case 'owners':
        // 舊庫在最後一場清理後仍保留此索引。單獨存放在加密目錄，不依附任一場次。
        check(typeof uid === 'string' && uid && id === hash(uid))
        check(
          [row.active, row.recent].every(
            (ids) =>
              Array.isArray(ids) && ids.length <= 20 && ids.every((v) => typeof v === 'string'),
          ),
        )
        groups.set(path, new Map([[path, row]]))
        continue
      case 'operations':
        slot = hash(uid, row.response?.data?.subscription?.key)
        break
      case 'jobs':
        check(id === row.id && id === hash(row.subId, row.leadSeconds))
        slot = row.subId
        break
      case 'sessions':
        slot = row.subId
        break
      case 'locks': {
        const job = records.get(key('jobs', row.jobId))
        check(job && id === hash(job.ownerUid, row.templateId) && (!uid || uid === job.ownerUid))
        slot = job.subId
        break
      }
      default:
        throw Error('未知的提醒記錄')
    }
    const bundle = groups.get(slot)
    check(
      bundle &&
        ((kind === 'locks' && !uid) || bundle.get(key('subscriptions', slot)).ownerUid === uid),
    )
    bundle.set(path, row)
  }
  return groups
}
function pointer(id, rows, file, revision, previous) {
  const sub = rows.get(key('subscriptions', id))
  const jobs = []
  let next = null
  for (const [path, job] of rows) {
    if (!path.startsWith('jobs/')) continue
    jobs.push(job.id)
    if (['pending', 'sending'].includes(job.status)) {
      check(Number.isSafeInteger(job.nextRunAt))
      next = Math.min(next ?? job.nextRunAt, job.nextRunAt)
    }
  }
  return {
    id,
    owner: hash(sub.ownerUid),
    file,
    expires: sub.expiresAt,
    next,
    jobs,
    locks: [...rows.keys()].filter((k) => k.startsWith('locks/')),
    operations: [...rows.keys()].filter((k) => k.startsWith('operations/')),
    rank: previous?.rank ?? (jobs.length ? revision : null),
  }
}
function canExpire(rows, t) {
  for (const [path, row] of rows) {
    if (path.startsWith('owners/')) continue
    if (!Number.isSafeInteger(row.expiresAt) || row.expiresAt > t) return false
    if (
      path.startsWith('subscriptions/') &&
      (!row.cleanupEligible ||
        row.slots.some((s) => ['pending', 'sending', 'unknown'].includes(s.status)))
    )
      return false
    if (path.startsWith('jobs/') && !['failed', 'missed', 'sent', 'cancelled'].includes(row.status))
      return false
    if (path.startsWith('locks/') && (row.status === 'unknown' || !(row.blockedUntil <= t)))
      return false
  }
  return true
}

// 轉入和回滾均須確認不會遺漏仍在途的任務。已過期的個人索引可指向已清理的場次。
function checkFrozen(records, now) {
  split(records)
  for (const [name, data] of records) {
    if (name.startsWith('locks/')) check(data.status !== 'sending')
    if (name.startsWith('jobs/')) {
      check(data.status !== 'sending')
      if (data.status === 'pending') {
        const sub = records.get(key('subscriptions', data.subId))
        check(
          sub.slots.some(
            (slot) => slot.leadSeconds === data.leadSeconds && slot.status === 'pending',
          ),
        )
      }
    }
    if (!name.startsWith('subscriptions/')) continue
    const owner = records.get(key('owners', hash(data.ownerUid)))
    check(owner?.ownerUid === data.ownerUid)
    for (const [i, lead] of LEADS.entries()) {
      const slot = data.slots[i]
      check(
        slot.leadSeconds === lead &&
          slot.dueAtUnixSeconds === data.occurrence.triggerAtUnixSeconds - lead,
      )
      check(slot.status !== 'sending')
      if (slot.status !== 'pending') continue
      const job = records.get(key('jobs', hash(data.id, lead)))
      check(
        (owner.active.includes(data.id) ||
          (data.occurrence.triggerAtUnixSeconds <= now && owner.recent.includes(data.id))) &&
          job?.status === 'pending' &&
          job.generation === slot.generation &&
          job.dueAt === slot.dueAtUnixSeconds &&
          Number.isSafeInteger(job.nextRunAt) &&
          job.nextRunAt >= job.dueAt &&
          job.nextRunAt <= job.dueAt + 301 &&
          occurrenceKey(job.occurrence) === data.key &&
          typeof job.templateId === 'string' &&
          job.templateId.length > 0 &&
          ((slot.templateId === undefined &&
            job.activationMode === undefined &&
            data.adCompleted === true) ||
            job.templateId === slot.templateId),
      )
    }
  }
}
const bodyPath = /^body\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.json$/
const metadata = /^(?:(?:rev|watch)\/(?:0|[1-9][0-9]{0,14})|tip|retired)\.json$/
function validPath(path) {
  return typeof path === 'string' && (bodyPath.test(path) || metadata.test(path))
}
module.exports = {
  check,
  hash,
  key,
  split,
  pointer,
  canExpire,
  checkFrozen,
  bodyPath,
  metadata,
  validPath,
}
