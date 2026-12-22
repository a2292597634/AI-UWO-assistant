/** 航海士資料錯誤回報服務；身份與狀態只由服務端決定。 */

const { createHash } = require('node:crypto')
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ERROR_TYPES = new Set([
  'basic',
  'skill',
  'skillLevel',
  'recruitment',
  'portrait',
  'text',
  'other',
])
const STATUSES = new Set(['pending', 'needsInfo', 'accepted', 'fixed', 'rejected'])
const USER_ACTIONS = new Set([
  'prepareReportScreenshot',
  'createReport',
  'listMyReports',
  'pageMyReports',
  'getMyReport',
  'appendReportSupplement',
])
const ADMIN_ACTIONS = new Set([
  'listReportsForAdmin',
  'pageReportsForAdmin',
  'countPendingReports',
  'getReportForAdmin',
  'requestReportInfo',
  'acceptReport',
  'rejectReport',
  'markReportFixed',
])
const ERROR_REPORT_ACTIONS = new Set([...USER_ACTIONS, ...ADMIN_ACTIONS])

const ok = (data) => ({ ok: true, data })
const fail = (code, message) => ({ ok: false, code, message })
const text = (value) => (typeof value === 'string' ? value.trim() : '')
const clone = (value) => JSON.parse(JSON.stringify(value))
const isStringArray = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim())

const toClient = (record) => {
  const {
    _id: _id,
    ownerOpenId: _ownerOpenId,
    creationDigest: _creationDigest,
    supplementReceipts: _supplementReceipts,
    ...safe
  } = record
  return clone(safe)
}

const toSummary = ({
  reportId,
  officerId,
  errorTypes,
  status,
  revision,
  updatedAt,
  createdAt,
}) => ({ reportId, officerId, errorTypes, status, revision, updatedAt, createdAt })

// 游標只用於識別列表與續讀位置，不能授予身分或權限。每次查詢仍按服務端身分篩選。
function encodeCursor(scope, cursor) {
  const pair = [cursor.updatedAt, cursor.id]
  return (
    'v1.' +
    Buffer.from(JSON.stringify(pair), 'utf8').toString('base64url') +
    '.' +
    digest([scope, pair]).slice(0, 24)
  )
}
function decodeCursor(scope, value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || value.length > 320 || !/^v1\.[\w-]+\.[a-f\d]{24}$/.test(value))
    return null
  try {
    const [updatedAt, id] = JSON.parse(
      Buffer.from(value.split('.')[1], 'base64url').toString('utf8'),
    )
    const cursor = { updatedAt, id }
    return typeof id === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test(id) &&
      typeof updatedAt === 'string' &&
      updatedAt.length > 0 &&
      updatedAt.length <= 48 &&
      encodeCursor(scope, cursor) === value
      ? cursor
      : null
  } catch {
    return null
  }
}

const historyEntry = (record, action, actorRole, reason = null) => ({
  action,
  actorRole,
  reason,
  at: new Date().toISOString(),
  revision: record.revision,
})

const appendHistory = (record, entry) => [
  ...(Array.isArray(record.history) ? record.history : []),
  entry,
]

const validOptionalUrl = (value) => !text(value) || /^https?:\/\/\S+$/i.test(text(value))

function validateDraft(payload, officerIds) {
  if (!officerIds.has(text(payload.officerId))) return fail('invalid-data', '航海士不存在')
  if (
    !Array.isArray(payload.errorTypes) ||
    payload.errorTypes.length === 0 ||
    payload.errorTypes.some((type) => !ERROR_TYPES.has(type))
  ) {
    return fail('invalid-data', '錯誤類型無效')
  }
  if (!text(payload.description)) return fail('invalid-data', '請填寫錯誤說明')
  if (!text(payload.suggestedCorrection)) return fail('invalid-data', '請填寫建議的正確內容')
  if (!validOptionalUrl(payload.sourceUrl)) return fail('invalid-data', '來源網址格式無效')
  if (!isStringArray(payload.screenshotFileIds ?? []) || payload.screenshotFileIds.length > 3) {
    return fail('invalid-data', '證據截圖格式無效')
  }
  return ok({
    officerId: text(payload.officerId),
    errorTypes: [...new Set(payload.errorTypes)],
    description: text(payload.description),
    suggestedCorrection: text(payload.suggestedCorrection),
    sourceUrl: text(payload.sourceUrl),
    screenshotFileIds: clone(payload.screenshotFileIds ?? []),
    supplement: text(payload.supplement),
  })
}

function createErrorReportService(repo, options) {
  const adminOpenIds = options.adminOpenIds ?? new Set()
  const officerIds = options.officerIds ?? new Set()
  const isAdmin = (openid) => Boolean(openid && adminOpenIds.has(openid))

  async function current(payload) {
    const record = await repo.findByReportId(text(payload.reportId))
    if (!record) return { error: fail('not-found', '找不到錯誤回報') }
    if (record.revision !== payload.revision || record.updatedAt !== payload.updatedAt) {
      return { error: fail('conflict', '錯誤回報已被更新，請重新載入') }
    }
    return { record }
  }

  async function update(payload, expectedStatuses, patch) {
    const loaded = await current(payload)
    if (loaded.error) return loaded.error
    const record = loaded.record
    if (!expectedStatuses.includes(record.status))
      return fail('invalid-state', '目前狀態不可執行此操作')
    const updated = await repo.updateIfCurrent(
      record.reportId,
      payload.revision,
      payload.updatedAt,
      patch(record),
    )
    return updated ? ok(toClient(updated)) : fail('conflict', '錯誤回報已被更新，請重新載入')
  }

  async function dispatch(action, payload = {}, openid) {
    if (!ERROR_REPORT_ACTIONS.has(action)) {
      return fail('unknown-action', `未知操作: ${action}`)
    }
    if (!openid) return fail('unauthenticated', '請先登入')
    if (ADMIN_ACTIONS.has(action) && !isAdmin(openid)) {
      return fail('forbidden', '只有白名單管理員可以執行此操作')
    }

    if (action === 'prepareReportScreenshot')
      return prepareScreenshot(options.cloud, openid, payload)
    if (action === 'createReport') {
      const validated = validateDraft(payload, officerIds)
      if (!validated.ok) return validated
      const now = new Date().toISOString()
      const base = {
        ...validated.data,
        reportId: `report_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
        ownerOpenId: openid,
        status: 'pending',
        reviewReply: null,
        fixedDatasetVersion: null,
        supplements: [],
        history: [],
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }
      base.history.push(historyEntry(base, 'created', 'owner'))
      // 相容舊版客戶端；新端每份草稿使用獨立操作編號。
      if (payload.operationId === undefined) return ok(toClient(await repo.insert(base)))
      if (
        typeof payload.operationId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(payload.operationId)
      )
        return fail('invalid-data', '回報操作編號無效')
      const creationDigest = digest(validated.data)
      const stored = await repo.insertOnce(digest([openid, payload.operationId]).slice(0, 32), {
        ...base,
        creationDigest,
      })
      if (stored.ownerOpenId !== openid || stored.creationDigest !== creationDigest)
        return fail('conflict', '回報操作編號已用於其他內容')
      return ok(toClient(stored))
    }
    if (action === 'countPendingReports') return ok({ count: await repo.countPending() })
    if (action === 'getMyReport' || action === 'getReportForAdmin') {
      const reportId = text(payload.reportId)
      if (!reportId || reportId.length > 128) return fail('invalid-data', '回報編號無效')
      const record = await repo.findByReportId(reportId)
      if (!record || (action === 'getMyReport' && record.ownerOpenId !== openid))
        return fail('not-found', '找不到錯誤回報')
      const detail = toClient(record)
      if (action === 'getReportForAdmin')
        await signScreenshots(options.cloud, detail, record.ownerOpenId)
      return ok(detail)
    }
    if (action === 'pageMyReports' || action === 'pageReportsForAdmin') {
      const own = action === 'pageMyReports'
      if (!own && !STATUSES.has(payload.status)) return fail('invalid-status', '錯誤回報狀態無效')
      const filter = own ? { ownerOpenId: openid } : { status: payload.status }
      const scope = [action, openid, own ? null : payload.status]
      const cursor = decodeCursor(scope, payload.cursor)
      if (cursor === null) return fail('invalid-data', '清單位置已失效，請重新載入')
      const page = await repo.readPage(filter, cursor, 20)
      return ok({
        items: page.items.map(toSummary),
        nextCursor: page.after ? encodeCursor(scope, page.after) : null,
      })
    }
    if (action === 'listMyReports') {
      return ok((await repo.listByOwner(openid)).map(toClient))
    }
    if (action === 'listReportsForAdmin') {
      if (!STATUSES.has(payload.status)) return fail('invalid-status', '錯誤回報狀態無效')
      return ok((await repo.listByStatus(payload.status)).map(toClient))
    }
    if (action === 'appendReportSupplement') {
      const record = await repo.findByReportId(text(payload.reportId))
      if (!record || record.ownerOpenId !== openid) return fail('not-found', '找不到本人的錯誤回報')
      const operation = payload.operationId
      if (
        operation !== undefined &&
        (typeof operation !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(operation))
      )
        return fail('invalid-data', '補充操作編號無效')
      const supplementText = text(payload.text)
      const sourceUrl = text(payload.sourceUrl)
      const screenshots = payload.screenshotFileIds ?? []
      if (!supplementText && !sourceUrl && screenshots.length === 0) {
        return fail('invalid-data', '請填寫補充內容')
      }
      if (!validOptionalUrl(sourceUrl) || !isStringArray(screenshots) || screenshots.length > 3) {
        return fail('invalid-data', '補充資料格式無效')
      }
      const receipt = operation
        ? {
            key: digest([openid, record.reportId, operation]),
            content: digest([
              payload.revision,
              payload.updatedAt,
              supplementText,
              sourceUrl,
              screenshots,
            ]),
          }
        : null
      const conflict = () => fail('conflict', '錯誤回報已被更新，請重新載入')
      const replay = (row) => {
        if (
          !receipt ||
          !row ||
          row.ownerOpenId !== openid ||
          !Array.isArray(row.supplementReceipts)
        )
          return null
        const match = row.supplementReceipts.find((item) => item.key === receipt.key)
        return match ? (match.content === receipt.content ? ok(toClient(row)) : conflict()) : null
      }
      const previous = replay(record)
      if (previous) return previous
      if (record.revision !== payload.revision || record.updatedAt !== payload.updatedAt)
        return conflict()
      if (record.status !== 'needsInfo') return fail('invalid-state', '目前不需要補充資料')
      const updated = await repo.updateIfCurrent(
        record.reportId,
        payload.revision,
        payload.updatedAt,
        {
          status: 'pending',
          ...(receipt
            ? {
                supplementReceipts: [
                  ...(Array.isArray(record.supplementReceipts) ? record.supplementReceipts : []),
                  receipt,
                ],
              }
            : {}),
          supplements: [
            ...(Array.isArray(record.supplements) ? record.supplements : []),
            {
              text: supplementText,
              sourceUrl,
              screenshotFileIds: clone(screenshots),
              createdAt: new Date().toISOString(),
            },
          ],
          history: appendHistory(record, historyEntry(record, 'supplemented', 'owner')),
        },
      )
      if (updated) return ok(toClient(updated))
      return (receipt && replay(await repo.findByReportId(record.reportId))) || conflict()
    }

    const reply = text(payload.reply)
    if ((action === 'requestReportInfo' || action === 'rejectReport') && !reply) {
      return fail('review-reply-required', '請填寫管理員回覆')
    }
    if (action === 'requestReportInfo') {
      return update(payload, ['pending', 'needsInfo', 'accepted'], (record) => ({
        status: 'needsInfo',
        reviewReply: reply,
        history: appendHistory(record, historyEntry(record, 'infoRequested', 'admin', reply)),
      }))
    }
    if (action === 'acceptReport') {
      return update(payload, ['pending', 'needsInfo'], (record) => ({
        status: 'accepted',
        reviewReply: reply || null,
        history: appendHistory(record, historyEntry(record, 'accepted', 'admin', reply || null)),
      }))
    }
    if (action === 'rejectReport') {
      return update(payload, ['pending', 'needsInfo'], (record) => ({
        status: 'rejected',
        reviewReply: reply,
        history: appendHistory(record, historyEntry(record, 'rejected', 'admin', reply)),
      }))
    }
    const datasetVersion = text(payload.datasetVersion)
    if (!datasetVersion) return fail('dataset-version-required', '請填寫修正資料版本')
    return update(payload, ['accepted'], (record) => ({
      status: 'fixed',
      fixedDatasetVersion: datasetVersion,
      reviewReply: reply || record.reviewReply,
      history: appendHistory(record, historyEntry(record, 'fixed', 'admin', datasetVersion)),
    }))
  }

  return { dispatch }
}

module.exports = {
  createErrorReportService,
  isErrorReportAction: (action) => ERROR_REPORT_ACTIONS.has(action),
  validateDraft,
}

function digits(hash) {
  return Array.from(Buffer.from(hash.slice(0, 32), 'hex'), (byte) =>
    String(byte).padStart(3, '0'),
  ).join('')
}
// 工單只存 fileID。用原工單擁有者重算後半段，防止轉貼另一帳號的路徑取得簽名。
function ownerTag(owner, token, index, suffix) {
  return digits(digest([owner, token, index, suffix]))
}
function storageEnvironment(cloud) {
  const env = cloud?.getWXContext?.()?.ENV
  if (typeof env !== 'string' || !/^[a-z0-9-]+$/.test(env)) return null
  const bucket = process.env.REPORT_STORAGE_BUCKET
  if (!bucket) return env
  return new RegExp('^\\d{4}-' + env + '-\\d{10}$').test(bucket) ? env + '.' + bucket : null
}

async function prepareScreenshot(
  cloud,
  owner,
  { operationId, nonce, index, suffix, size, sha256, recover = false },
) {
  if (
    typeof operationId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(operationId) ||
    typeof nonce !== 'string' ||
    !/^\d{48}$/.test(nonce) ||
    ![0, 1, 2].includes(index) ||
    !['jpg', 'png'].includes(suffix) ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    typeof recover !== 'boolean'
  )
    return fail('invalid-data', '截圖資訊無效')
  const env = storageEnvironment(cloud)
  if (!env) return fail('network', '無法確認儲存環境')
  // 不接收客戶端指定的讀取位置。保留原有十進位路徑與 128 位元亂數來源。
  const hash = digest([owner, operationId, nonce, index, suffix, size, sha256])
  const token = digits(hash)
  const id = token + ownerTag(owner, token, index, suffix)
  const cloudPath = 'officer-error-reports/' + id + '-' + index + '.' + suffix
  const missing = ok({ cloudPath, fileID: null })
  if (!recover) return missing
  const fileID = 'cloud://' + env + '/' + cloudPath
  try {
    const { fileContent } = await cloud.downloadFile({ fileID })
    if (!Buffer.isBuffer(fileContent)) return fail('network', '無法核實截圖')
    if (
      fileContent.length !== size ||
      createHash('sha256').update(fileContent).digest('hex') !== sha256
    )
      return fail('conflict', '截圖內容不符')
    return ok({ cloudPath, fileID })
  } catch {
    // SDK 可能將下載錯誤統一轉成 -1，僅採信同一個物件的明確缺件狀態。
    if (await confirmMissing(cloud, fileID)) return missing
    return fail('network', '無法核實截圖')
  }
}

// 只處理授權詳情副本，不把臨時 URL 寫回工單或傳給投稿人。
async function signScreenshots(cloud, detail, owner) {
  const env = storageEnvironment(cloud)
  if (!env) return
  if (typeof owner !== 'string' || !owner) return
  const prefix = 'cloud://' + env + '/officer-error-reports/'
  const owns = (id) => {
    if (typeof id !== 'string' || !id.startsWith(prefix)) return false
    const match = /^(\d{48})(\d{48})-([0-2])[.](png|jpg)$/.exec(id.slice(prefix.length))
    return !!match && match[2] === ownerTag(owner, match[1], Number(match[3]), match[4])
  }
  const groups = [detail, ...(detail.supplements ?? [])]
    .map((item) => item.screenshotFileIds)
    .filter(Array.isArray)
  const ids = new Set(groups.flat().filter(owns))
  if (!ids.size) return
  try {
    const fileList = Array.from(ids, (fileID) => ({ fileID, maxAge: 300 }))
    const response = await cloud.getTempFileURL({ fileList })
    const signed = new Map()
    for (const row of response.fileList) {
      if (
        ids.has(row?.fileID) &&
        row.status === 0 &&
        typeof row.tempFileURL === 'string' &&
        /^https:\/\/[^\s]+$/.test(row.tempFileURL)
      )
        signed.set(row.fileID, row.tempFileURL)
    }
    for (const group of groups)
      group.forEach((id, i) => {
        if (signed.has(id)) group[i] = signed.get(id)
      })
  } catch {
    // 暫時無法簽名時保留原參照和文字，讓頁面走既有預覽失敗提示。
  }
}

async function confirmMissing(cloud, fileID) {
  try {
    const { fileList } = await cloud.getTempFileURL({ fileList: [fileID] })
    return (
      Array.isArray(fileList) &&
      fileList.length === 1 &&
      fileList[0]?.fileID === fileID &&
      fileList[0].status === -503003
    )
  } catch {
    return false
  }
}
