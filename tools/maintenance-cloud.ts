import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CloudBaseCommandRunner } from './asset-pipeline/cloudbase-cli'
import { runCloudBaseCommand } from './asset-pipeline/publish-assets'
import { cloudProject } from './release/check-cloud-contracts'

const actions = new Set(['listApprovedForSync', 'getPortraitDownloadUrl', 'markPublished'])
const knownErrors = new Set([
  'invalid-data',
  'invalid-state',
  'conflict',
  'not-found',
  'forbidden',
  'network',
])
const unknown = () => Error('維護函數結果未確認，請先核對雲端與本機回執')
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function resultOf(raw: string) {
  const envelope: unknown = JSON.parse(raw)
  if (!record(envelope) || Object.keys(envelope).some((key) => key !== 'data')) throw unknown()
  const data = envelope.data
  if (
    !record(data) ||
    data.functionType !== 'Event' ||
    typeof data.RetMsg !== 'string' ||
    (data.ErrMsg !== undefined && (typeof data.ErrMsg !== 'string' || data.ErrMsg.trim() !== '')) ||
    (data.RetCode !== undefined && data.RetCode !== 0) ||
    !(
      data.InvokeResult === 0 ||
      (data.RetCode === 0 && (data.InvokeResult === undefined || data.InvokeResult === 200))
    )
  )
    throw unknown()
  const outcome: unknown = JSON.parse(data.RetMsg)
  if (!record(outcome)) throw unknown()
  if (outcome.ok === true && Object.prototype.hasOwnProperty.call(outcome, 'data'))
    return { ok: true, data: outcome.data }
  if (outcome.ok === false && typeof outcome.code === 'string' && knownErrors.has(outcome.code))
    return { ok: false, code: outcome.code }
  throw unknown()
}

// 只用設定中的新端環境。令牌不進程序參數或 CLI 錯誤輸出，臨時請求檔用後立即移除。
export async function invokeMaintenance(
  payload: Record<string, unknown>,
  run: CloudBaseCommandRunner = runCloudBaseCommand,
) {
  const { envId } = cloudProject()
  if (
    (process.env.CLOUDBASE_ENV_ID && process.env.CLOUDBASE_ENV_ID !== envId) ||
    typeof payload.action !== 'string' ||
    !actions.has(payload.action) ||
    typeof payload.syncToken !== 'string' ||
    !payload.syncToken.trim()
  )
    throw Error('維護同步目標、動作或令牌不符')
  const dir = mkdtempSync(join(tmpdir(), 'uwo-sync-input-'))
  const file = join(dir, 'payload.json')
  let result: ReturnType<typeof resultOf> | undefined
  let cleanupFailed = false
  try {
    writeFileSync(file, JSON.stringify(payload), { flag: 'wx', mode: 0o600 })
    const response = await run('tcb', [
      'fn',
      'invoke',
      'officer-maintenance',
      '-e',
      envId,
      '--json',
      '-d',
      '@' + file,
    ])
    if (response.code === 0) result = resultOf(response.stdout)
  } catch {
    // 不透傳 stdout、stderr、臨時下載網址或帶參數的子程序例外。
  } finally {
    try {
      unlinkSync(file)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') cleanupFailed = true
    }
    try {
      rmdirSync(dir)
    } catch {
      cleanupFailed = true
    }
  }
  if (cleanupFailed) throw Error('維護結果待核實，請保護並核對未完全清除的臨時請求目錄 ' + dir)
  if (!result) throw unknown()
  return result
}
