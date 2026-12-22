import { foreground, inVisit, localReadOptions, type Visit } from './foreground'
import { callSharedCloudFunction, uploadSharedCloudFile } from './shared-cloud-client'
import type {
  OfficerErrorReport,
  OfficerErrorReportDraft,
  OfficerErrorReportStatus,
  ReportSummary,
  ReportPage,
} from '../contracts/officer-error-report'
import { OFFICER_MAINTENANCE_FUNCTION_NAME } from './cloudbase-config'

export type OfficerErrorReportErrorCode =
  | 'network'
  | 'unknown-action'
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid-data'
  | 'invalid-status'
  | 'not-found'
  | 'conflict'
  | 'invalid-state'
  | 'review-reply-required'
  | 'dataset-version-required'

export class OfficerErrorReportError extends Error {
  readonly code: OfficerErrorReportErrorCode

  constructor(code: OfficerErrorReportErrorCode, message: string) {
    super(message)
    this.name = 'OfficerErrorReportError'
    this.code = code
  }
}

export interface ErrorReportVersionInput {
  readonly reportId: string
  readonly revision: number
  readonly updatedAt: string
}

export interface ReportUploads {
  readonly operationId: string
  readonly uploaded: Map<string, string>
}

export interface OfficerErrorReportService {
  uploadScreenshots(
    tempFilePaths: readonly string[],
    progress?: ReportUploads,
    current?: () => boolean,
  ): Promise<readonly string[]>
  createReport(
    draft: OfficerErrorReportDraft & { readonly operationId: string },
  ): Promise<OfficerErrorReport>
  pageMine(cursor?: string): Promise<ReportPage>
  pageAdmin(status: OfficerErrorReportStatus, cursor?: string): Promise<ReportPage>
  countPending(): Promise<number>
  detail(reportId: string, admin: boolean): Promise<OfficerErrorReport>
  listMine(): Promise<readonly OfficerErrorReport[]>
  appendSupplement(
    input: ErrorReportVersionInput & {
      readonly operationId?: string
      readonly text: string
      readonly sourceUrl?: string
      readonly screenshotFileIds?: readonly string[]
    },
  ): Promise<OfficerErrorReport>
  listAdmin(status: OfficerErrorReportStatus): Promise<readonly OfficerErrorReport[]>
  requestInfo(
    input: ErrorReportVersionInput & { readonly reply: string },
  ): Promise<OfficerErrorReport>
  accept(input: ErrorReportVersionInput & { readonly reply: string }): Promise<OfficerErrorReport>
  reject(input: ErrorReportVersionInput & { readonly reply: string }): Promise<OfficerErrorReport>
  markFixed(
    input: ErrorReportVersionInput & {
      readonly datasetVersion: string
      readonly reply?: string
    },
  ): Promise<OfficerErrorReport>
}

interface FunctionResult {
  readonly ok: boolean
  readonly data?: unknown
  readonly code?: unknown
  readonly message?: unknown
}

const SAFE_NETWORK_MESSAGE = '伺服器暫時無法處理請求，請稍後再試'
const ERROR_CODES = new Set<OfficerErrorReportErrorCode>([
  'network',
  'unknown-action',
  'unauthenticated',
  'forbidden',
  'invalid-data',
  'invalid-status',
  'not-found',
  'conflict',
  'invalid-state',
  'review-reply-required',
  'dataset-version-required',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFunctionResult = (value: unknown): value is FunctionResult =>
  isRecord(value) && typeof value.ok === 'boolean'

const call = async <Result>(action: string, payload: Record<string, unknown>): Promise<Result> => {
  let response: unknown
  try {
    response = await callSharedCloudFunction({
      name: OFFICER_MAINTENANCE_FUNCTION_NAME,
      data: { action, ...payload },
    })
  } catch {
    throw new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
  }
  if (!isRecord(response) || !isFunctionResult(response.result)) {
    throw new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
  }
  const result = response.result
  if (!result.ok) {
    const code = typeof result.code === 'string' ? result.code : ''
    if (
      !ERROR_CODES.has(code as OfficerErrorReportErrorCode) ||
      typeof result.message !== 'string'
    ) {
      throw new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
    }
    throw new OfficerErrorReportError(code as OfficerErrorReportErrorCode, result.message)
  }
  if (!Object.prototype.hasOwnProperty.call(result, 'data')) {
    throw new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
  }
  return result.data as Result
}

// 只合併同一前台、同一游標正在進行的個人清單。完成即移除，管理操作每次都驗權。
interface ReportReads {
  generation: number
  pending: Map<string, Promise<unknown>>
}
const mineReads = new WeakMap<object, ReportReads>()
function invalidate(visit: Visit) {
  const state = mineReads.get(visit.id)
  if (state) {
    state.generation++
    state.pending.clear()
  }
}
const invalid = () => new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
async function read<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  const visit = foreground()
  if (!visit.visible) throw invalid()
  const state = mineReads.get(visit.id) ?? {
    generation: 0,
    pending: new Map<string, Promise<unknown>>(),
  }
  mineReads.set(visit.id, state)
  const generation = state.generation
  const share = !!key && localReadOptions.shareReportRead
  const task = (share ? state.pending.get(key) : undefined) ?? fetch()
  if (share) state.pending.set(key, task)
  try {
    const value = await task
    if (!inVisit(visit) || state.generation !== generation) throw invalid()
    return JSON.parse(JSON.stringify(value)) as T
  } finally {
    if (share && state.pending.get(key) === task) state.pending.delete(key)
  }
}

const nonempty = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
function isSummary(row: unknown): row is ReportSummary {
  return (
    isRecord(row) &&
    nonempty(row.reportId) &&
    nonempty(row.officerId) &&
    Array.isArray(row.errorTypes) &&
    row.errorTypes.length > 0 &&
    row.errorTypes.every(
      (t) =>
        typeof t === 'string' &&
        ['basic', 'skill', 'skillLevel', 'recruitment', 'portrait', 'text', 'other'].includes(t),
    ) &&
    Number.isSafeInteger(row.revision) &&
    Number(row.revision) > 0 &&
    nonempty(row.updatedAt) &&
    nonempty(row.createdAt) &&
    typeof row.status === 'string' &&
    ['needsInfo', 'pending', 'accepted', 'fixed', 'rejected'].includes(row.status)
  )
}
function isDetail(value: unknown): value is OfficerErrorReport {
  if (!isRecord(value)) return false
  const row: Record<string, unknown> = value
  return (
    isSummary(value) &&
    typeof row.description === 'string' &&
    typeof row.suggestedCorrection === 'string' &&
    typeof row.supplement === 'string' &&
    typeof row.sourceUrl === 'string' &&
    (row.reviewReply === null || typeof row.reviewReply === 'string') &&
    (row.fixedDatasetVersion === null || typeof row.fixedDatasetVersion === 'string') &&
    Array.isArray(row.screenshotFileIds) &&
    row.screenshotFileIds.every(nonempty) &&
    Array.isArray(row.history) &&
    row.history.every(
      (entry) =>
        isRecord(entry) &&
        nonempty(entry.at) &&
        nonempty(entry.action) &&
        Number.isSafeInteger(entry.revision) &&
        (entry.actorRole === 'owner' || entry.actorRole === 'admin') &&
        (entry.reason === null || typeof entry.reason === 'string'),
    ) &&
    Array.isArray(row.supplements) &&
    row.supplements.every(
      (s) =>
        isRecord(s) &&
        typeof s.text === 'string' &&
        typeof s.sourceUrl === 'string' &&
        Array.isArray(s.screenshotFileIds) &&
        s.screenshotFileIds.every(nonempty) &&
        nonempty(s.createdAt),
    )
  )
}

async function legacyList(status?: OfficerErrorReportStatus) {
  const rows = await (status
    ? call<unknown>('listReportsForAdmin', { status })
    : call<unknown>('listMyReports', {}))
  if (
    !Array.isArray(rows) ||
    !rows.every(isDetail) ||
    rows.some((row) => status && row.status !== status)
  )
    throw invalid()
  return rows
}

async function page(cursor?: string, status?: OfficerErrorReportStatus): Promise<ReportPage> {
  const visit = foreground()
  return read(status ? '' : 'page-' + (cursor ?? ''), async () => {
    let result: unknown
    try {
      result = await call(status ? 'pageReportsForAdmin' : 'pageMyReports', {
        ...(status ? { status } : {}),
        ...(cursor ? { cursor } : {}),
      })
    } catch (error) {
      if (
        !inVisit(visit) ||
        cursor ||
        !(error instanceof OfficerErrorReportError) ||
        error.code !== 'unknown-action'
      )
        throw error
      const items = await legacyList(status)
      return { items, nextCursor: null }
    }
    if (!isRecord(result) || !Array.isArray(result.items) || result.items.length > 20)
      throw invalid()
    const { items, nextCursor } = result
    if (
      !items.every(isSummary) ||
      new Set(items.map((r) => r.reportId)).size !== items.length ||
      items.some((row) => status && row.status !== status) ||
      (nextCursor !== null &&
        (!nonempty(nextCursor) ||
          nextCursor.length > 320 ||
          nextCursor === cursor ||
          !items.length))
    )
      throw invalid()
    return {
      items: items.map(
        ({ reportId, officerId, status, revision, updatedAt, createdAt, errorTypes }) => ({
          reportId,
          officerId,
          status,
          revision,
          updatedAt,
          createdAt,
          errorTypes,
        }),
      ),
      nextCursor,
    }
  })
}
function matchesWrite(row: OfficerErrorReport, action: string, payload: Record<string, unknown>) {
  const text = (key: string) => (typeof payload[key] === 'string' ? payload[key].trim() : '')
  const files = (ids: readonly string[]) =>
    JSON.stringify(ids) === JSON.stringify(payload.screenshotFileIds ?? [])
  if (action === 'createReport') {
    return (
      row.officerId === payload.officerId &&
      row.description === text('description') &&
      row.suggestedCorrection === text('suggestedCorrection') &&
      row.sourceUrl === text('sourceUrl') &&
      row.supplement === text('supplement') &&
      files(row.screenshotFileIds) &&
      Array.isArray(payload.errorTypes) &&
      JSON.stringify(row.errorTypes) === JSON.stringify([...new Set(payload.errorTypes)])
    )
  }
  if (
    row.reportId !== payload.reportId ||
    typeof payload.revision !== 'number' ||
    row.revision <= payload.revision
  )
    return false
  if (action === 'appendReportSupplement') {
    // 歷史記錄保存動作發生前的版本。重放後可能已有下一次回覆，需核對這一輪所對應的補件。
    const entries = row.history.filter(
      (entry) => entry.actorRole === 'owner' && entry.action === 'supplemented',
    )
    const i = entries.findIndex((entry) => entry.revision === payload.revision)
    if (i < 0 || entries.length > row.supplements.length) return false
    const s = row.supplements[row.supplements.length - entries.length + i]
    return (
      !!s &&
      s.text === text('text') &&
      s.sourceUrl === text('sourceUrl') &&
      files(s.screenshotFileIds)
    )
  }
  if (action === 'markReportFixed')
    return (
      row.status === 'fixed' &&
      row.fixedDatasetVersion === text('datasetVersion') &&
      (!text('reply') || row.reviewReply === text('reply'))
    )
  const expected =
    action === 'acceptReport' ? 'accepted' : action === 'rejectReport' ? 'rejected' : 'needsInfo'
  return row.status === expected && (row.reviewReply ?? '') === text('reply')
}

async function write(action: string, payload: Record<string, unknown>) {
  const visit = foreground()
  if (!visit.visible) throw invalid()
  invalidate(visit)
  try {
    const row = await call<unknown>(action, payload)
    if (!inVisit(visit) || !isDetail(row) || !matchesWrite(row, action, payload)) throw invalid()
    return row
  } finally {
    invalidate(visit)
    const current = foreground()
    if (visit !== current) invalidate(current)
  }
}

// 暫存路徑可能重用，僅在同一份編輯中依實際檔案內容復用回執。摘要會傳給回報雲函數，用於派生路徑及核實已上傳的實物。
function screenshotInfo(filePath: string, operationId: string) {
  return new Promise<{ key: string; size: number; sha256: string }>((resolve, reject) => {
    wx.getFileSystemManager().getFileInfo({
      filePath,
      digestAlgorithm: 'sha256',
      success: ({ size, digest }) => {
        if (
          !Number.isSafeInteger(size) ||
          size <= 0 ||
          typeof digest !== 'string' ||
          !/^[a-f0-9]{64}$/i.test(digest)
        ) {
          reject(invalid())
          return
        }
        const sha256 = digest.toLowerCase()
        resolve({ key: operationId + '-' + size + '-' + sha256, size, sha256 })
      },
      fail: () => reject(invalid()),
    })
  })
}

async function screenshotKey(filePath: string, operationId: string) {
  return (await screenshotInfo(filePath, operationId)).key
}

async function createScreenshotBatchId(): Promise<string> {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    wx.getUserCryptoManager().getRandomValues({
      length: 16,
      success: (result) => resolve(result.randomValues),
      fail: reject,
    })
  })
  if (bytes.byteLength !== 16) throw new Error('無法建立證據截圖批次編號')
  // 每個位元組固定三位數，保留完整的 128 位元亂數及既有數字路徑契約。
  return Array.from(new Uint8Array(bytes), (byte) => String(byte).padStart(3, '0')).join('')
}

// 只在此編輯實例保留尚待重新核實的上傳回執。不將未確認的 ID 交給頁面或下一個帳號。
interface ScreenshotRequest {
  operationId: string
  nonce: string
  index: number
  suffix: string
  size: number
  sha256: string
}
interface PendingUpload {
  readonly source: string
  readonly reply: Promise<string>
}
const tentativeUploads = new WeakMap<
  ReportUploads,
  {
    pending: Map<string, PendingUpload>
    requests: Map<string, { request: ScreenshotRequest; cloudPath: string }>
  }
>()
export const createOfficerErrorReportService = (): OfficerErrorReportService => ({
  async uploadScreenshots(tempFilePaths, progress, current = () => true) {
    if (tempFilePaths.length > 3) {
      throw new OfficerErrorReportError('invalid-data', '證據截圖最多三張')
    }
    if (!tempFilePaths.length) return []
    try {
      const visit = foreground()
      let batchId = ''
      const active = () => inVisit(visit) && current()
      const state = progress
        ? (tentativeUploads.get(progress) ?? {
            pending: new Map<string, PendingUpload>(),
            requests: new Map<string, { request: ScreenshotRequest; cloudPath: string }>(),
          })
        : undefined
      if (progress && state) tentativeUploads.set(progress, state)
      const tentative = state?.pending
      const fileIds: string[] = []
      for (const [index, filePath] of tempFilePaths.entries()) {
        if (!active()) throw invalid()
        const info = progress ? await screenshotInfo(filePath, progress.operationId) : undefined
        const key = info?.key ?? ''
        if (!active()) throw invalid()
        const saved = progress?.uploaded.get(key)
        if (saved) {
          fileIds.push(saved)
          continue
        }
        const upload = async () => {
          const savedRequest = state?.requests.get(key)
          if (!savedRequest && !batchId) batchId = await createScreenshotBatchId()
          if (!active()) throw invalid()
          const suffix = filePath.toLowerCase().endsWith('.png') ? 'png' : 'jpg'
          let cloudPath = 'officer-error-reports/' + batchId + '-' + index + '.' + suffix
          if (progress && state && info) {
            const request = savedRequest?.request ?? {
              operationId: progress.operationId,
              nonce: batchId,
              index,
              suffix,
              size: info.size,
              sha256: info.sha256,
            }
            const reply = await call<unknown>('prepareReportScreenshot', {
              ...request,
              recover: !!savedRequest,
            }).catch((error: unknown) => {
              // 僅已核實內容衝突的舊路徑不可再用。未知結果保留原路徑繼續核對。
              if (
                savedRequest &&
                state.requests.get(key) === savedRequest &&
                error instanceof OfficerErrorReportError &&
                error.code === 'conflict'
              )
                state.requests.delete(key)
              throw error
            })
            if (
              !active() ||
              !isRecord(reply) ||
              typeof reply.cloudPath !== 'string' ||
              (savedRequest && reply.cloudPath !== savedRequest.cloudPath) ||
              !/^officer-error-reports\/\d{96}-[0-2]\.(png|jpg)$/.test(reply.cloudPath) ||
              !reply.cloudPath.endsWith('-' + request.index + '.' + request.suffix)
            )
              throw invalid()
            cloudPath = reply.cloudPath
            if (reply.fileID !== null) {
              if (
                !savedRequest ||
                typeof reply.fileID !== 'string' ||
                !/^cloud:\/\/[a-z0-9-]+(?:[.]\d{4}-[a-z0-9-]+-\d{10})?\//.test(reply.fileID) ||
                reply.fileID.split('/').slice(3).join('/') !== cloudPath
              )
                throw invalid()
              return reply.fileID
            }
            state.requests.set(key, { request, cloudPath })
          }
          if (!active()) throw invalid()
          const result = await uploadSharedCloudFile({ cloudPath, filePath })
          if (!nonempty(result?.fileID)) throw invalid()
          return result.fileID
        }
        // 舊回執尚未完成傳輸後核對，另一條路徑的同名摘要不能替原來源作證。
        const previous = tentative?.get(key)
        if (previous && progress && previous.source !== filePath) {
          await previous.reply.catch(() => undefined)
          if (!active()) throw invalid()
          const verified = await screenshotKey(previous.source, progress.operationId).catch(
            () => null,
          )
          if (!active()) throw invalid()
          if (verified !== key && tentative?.get(key) === previous) tentative.delete(key)
          const completed = progress.uploaded.get(key)
          if (completed) {
            fileIds.push(completed)
            continue
          }
        }
        const task = tentative?.get(key) ?? { source: filePath, reply: upload() }
        tentative?.set(key, task)
        const fileId = await task.reply.catch((error) => {
          if (tentative?.get(key) === task) tentative.delete(key)
          throw error
        })
        if (!active()) throw invalid()
        if (progress) {
          const verified = await screenshotKey(task.source, progress.operationId)
          if (verified !== key) {
            if (tentative?.get(key) === task) tentative.delete(key)
            throw invalid()
          }
          if (
            task.source !== filePath &&
            (await screenshotKey(filePath, progress.operationId)) !== key
          )
            throw invalid()
          if (!active()) throw invalid()
          progress.uploaded.set(key, fileId)
          state?.requests.delete(key)
          tentative?.delete(key)
        }
        fileIds.push(fileId)
      }
      return fileIds
    } catch {
      throw new OfficerErrorReportError('network', '證據截圖上傳失敗，請稍後再試')
    }
  },
  createReport: (draft) => write('createReport', { ...draft }),
  listMine: () => read('legacy', () => legacyList()),
  pageMine: (cursor) => page(cursor),
  pageAdmin: (status, cursor) => page(cursor, status),
  countPending: () =>
    read('', async () => {
      const data = await call<{ count: number }>('countPendingReports', {})
      if (!Number.isSafeInteger(data?.count) || data.count < 0) throw invalid()
      return data.count
    }),
  detail: (reportId, admin) =>
    read('', async () => {
      const row = await call(admin ? 'getReportForAdmin' : 'getMyReport', { reportId })
      if (!isDetail(row) || row.reportId !== reportId) throw invalid()
      return row
    }),
  appendSupplement: (input) => write('appendReportSupplement', { ...input }),
  listAdmin: (status) => read('', () => legacyList(status)),
  requestInfo: (input) => write('requestReportInfo', { ...input }),
  accept: (input) => write('acceptReport', { ...input }),
  reject: (input) => write('rejectReport', { ...input }),
  markFixed: (input) => write('markReportFixed', { ...input }),
})

let instance: OfficerErrorReportService | null = null

export const getOfficerErrorReportService = (): OfficerErrorReportService => {
  if (!instance) instance = createOfficerErrorReportService()
  return instance
}
