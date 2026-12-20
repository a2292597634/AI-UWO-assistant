import { foreground, inVisit, localReadOptions, type Visit } from './foreground'
import { callSharedCloudFunction, uploadSharedCloudFile } from './shared-cloud-client'
import type {
  OfficerErrorReport,
  OfficerErrorReportDraft,
  OfficerErrorReportStatus,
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

export interface OfficerErrorReportService {
  uploadScreenshots(tempFilePaths: readonly string[]): Promise<readonly string[]>
  createReport(
    draft: OfficerErrorReportDraft & { readonly operationId: string },
  ): Promise<OfficerErrorReport>
  listMine(): Promise<readonly OfficerErrorReport[]>
  appendSupplement(
    input: ErrorReportVersionInput & {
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

// 只合併同一前台正在進行的「我的回報」。完成後立即移除，管理清單每次都驗權。
interface ReportReads {
  generation: number
  pending?: Promise<readonly OfficerErrorReport[]>
}
const mineReads = new WeakMap<object, ReportReads>()
function invalidate(visit: Visit) {
  const state = mineReads.get(visit.id)
  if (state) {
    state.generation++
    state.pending = undefined
  }
}
const invalid = () => new OfficerErrorReportError('network', SAFE_NETWORK_MESSAGE)
async function mine() {
  const visit = foreground()
  if (!visit.visible) throw invalid()
  const state: ReportReads = mineReads.get(visit.id) ?? { generation: 0 }
  mineReads.set(visit.id, state)
  const generation = state.generation
  const old = localReadOptions.shareReportRead ? state.pending : undefined
  const task = old ?? call<readonly OfficerErrorReport[]>('listMyReports', {})
  if (!old) state.pending = task
  try {
    const results = await task
    if (
      !inVisit(visit) ||
      state.generation !== generation ||
      !Array.isArray(results) ||
      !results.every(
        (row) =>
          isRecord(row) &&
          typeof row.reportId === 'string' &&
          row.reportId &&
          typeof row.officerId === 'string' &&
          Array.isArray(row.errorTypes) &&
          row.errorTypes.every((t) => typeof t === 'string') &&
          Number.isSafeInteger(row.revision) &&
          typeof row.updatedAt === 'string' &&
          ['needsInfo', 'pending', 'accepted', 'fixed', 'rejected'].includes(String(row.status)),
      )
    )
      throw invalid()
    return JSON.parse(JSON.stringify(results)) as OfficerErrorReport[]
  } finally {
    if (state.pending === task) state.pending = undefined
  }
}
async function write(action: string, payload: Record<string, unknown>) {
  const visit = foreground()
  if (!visit.visible) throw invalid()
  invalidate(visit)
  try {
    return await call<OfficerErrorReport>(action, payload)
  } finally {
    invalidate(visit)
  }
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

export const createOfficerErrorReportService = (): OfficerErrorReportService => ({
  async uploadScreenshots(tempFilePaths) {
    if (tempFilePaths.length > 3) {
      throw new OfficerErrorReportError('invalid-data', '證據截圖最多三張')
    }
    if (!tempFilePaths.length) return []
    try {
      const visit = foreground()
      const batchId = await createScreenshotBatchId()
      const fileIds: string[] = []
      for (const [index, filePath] of tempFilePaths.entries()) {
        if (!inVisit(visit)) throw invalid()
        const suffix = filePath.toLowerCase().endsWith('.png') ? 'png' : 'jpg'
        const result = await uploadSharedCloudFile({
          cloudPath: `officer-error-reports/${batchId}-${index}.${suffix}`,
          filePath,
        })
        if (!inVisit(visit)) throw invalid()
        fileIds.push(result.fileID)
      }
      return fileIds
    } catch {
      throw new OfficerErrorReportError('network', '證據截圖上傳失敗，請稍後再試')
    }
  },
  createReport: (draft) => write('createReport', { ...draft }),
  listMine: mine,
  appendSupplement: (input) => write('appendReportSupplement', { ...input }),
  listAdmin: (status) => call('listReportsForAdmin', { status }),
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
