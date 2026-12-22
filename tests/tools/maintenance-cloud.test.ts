import { afterEach, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { ESLint } from 'eslint'
import { invokeMaintenance } from '../../tools/maintenance-cloud'
import { CLOUDBASE_ENV_ID } from '../../miniprogram/runtime/cloudbase-config'

const payload = { action: 'listApprovedForSync', syncToken: 'synthetic-ticket&<>"' }
const execution = (result: object) => ({
  code: 0,
  stdout: JSON.stringify({
    data: {
      functionType: 'Event',
      InvokeResult: 0,
      ErrMsg: '',
      RetMsg: JSON.stringify({ ok: true, data: [] }),
      ...result,
    },
  }),
  stderr: '',
})
afterEach(() => vi.unstubAllEnvs())

it('只將救援副本排除於 lint，不能排除原始碼或相近的其他路徑', async () => {
  const lint = new ESLint()
  const files = [
    'data/master/.maintenance-sync-recovery/original-1/catalog.js',
    'artifacts/maintenance-sync/rollback-01/displaced-1/catalog.js',
    'data/master/.maintenance-sync-recovery-extra/a.js',
    'artifacts/maintenance-sync/other/source.js',
    'tools/sync-maintenance-work-orders.ts',
    'cloudfunctions/fleet-config/ownership.js',
  ]
  expect(await Promise.all(files.map((f) => lint.isPathIgnored(f)))).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
  ])
})
it('同步 CLI 只呼叫固定新端函數，參數不進命令列，解開 Event 回執並移除暫存檔', async () => {
  vi.stubEnv('CLOUDBASE_ENV_ID', CLOUDBASE_ENV_ID)
  let file = ''
  const run = vi.fn(async (cmd: string, args: readonly string[]) => {
    expect(cmd).toBe('tcb')
    expect(args).toEqual([
      'fn',
      'invoke',
      'officer-maintenance',
      '-e',
      CLOUDBASE_ENV_ID,
      '--json',
      '-d',
      expect.stringMatching(/^@/),
    ])
    expect(args.join(' ')).not.toContain(payload.syncToken)
    file = args[args.length - 1]!.slice(1)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(payload)
    return execution({ Log: payload.syncToken })
  })
  expect(await invokeMaintenance(payload, run)).toEqual({ ok: true, data: [] })
  expect(run).toHaveBeenCalledOnce()
  expect(existsSync(file)).toBe(false)
  expect(existsSync(dirname(file))).toBe(false)
})
it('命令失敗或回包不明不外洩令牌、原始參數和輸出，也不自動重送', async () => {
  vi.stubEnv('CLOUDBASE_ENV_ID', CLOUDBASE_ENV_ID)
  const bad = [
    ...[{ success: false }, { error: '失敗' }].map((outer) => ({
      ...execution({}),
      stdout: JSON.stringify({ ...JSON.parse(execution({}).stdout), ...outer }),
    })),
    execution({ functionType: 'HTTP' }),
    execution({ InvokeResult: 1 }),
    execution({ RetCode: -1 }),
    execution({ ErrMsg: payload.syncToken }),
    execution({ RetMsg: JSON.stringify({ ok: true }) }),
    execution({ RetMsg: 'not-json' + payload.syncToken }),
    { code: 0, stdout: JSON.stringify({ ok: true, data: [] }), stderr: '' },
    { code: 1, stdout: payload.syncToken, stderr: payload.syncToken },
    null,
  ]
  for (const sample of bad) {
    let file = ''
    const run = vi.fn(async (_cmd: string, args: readonly string[]) => {
      file = args[args.length - 1]!.slice(1)
      if (!sample)
        throw Object.assign(Error(payload.syncToken), {
          stderr: payload.syncToken,
          spawnargs: [payload],
        })
      return sample
    })
    const issue = await invokeMaintenance(payload, run).catch((e) => e as Error)
    expect(issue).toBeInstanceOf(Error)
    expect(String(issue) + JSON.stringify(issue)).not.toContain('synthetic-ticket')
    expect(run).toHaveBeenCalledOnce()
    expect(existsSync(dirname(file))).toBe(false)
  }
})
it('拒絕未核實的動作、空令牌及目標漂移，業務拒絕只保留既有狀態碼', async () => {
  const run = vi.fn(async () =>
    execution({
      RetMsg: JSON.stringify({ ok: false, code: 'conflict', message: payload.syncToken }),
    }),
  )
  vi.stubEnv('CLOUDBASE_ENV_ID', 'other')
  await expect(invokeMaintenance(payload, run)).rejects.toThrow()
  vi.stubEnv('CLOUDBASE_ENV_ID', CLOUDBASE_ENV_ID)
  await expect(invokeMaintenance({ ...payload, action: 'erase' }, run)).rejects.toThrow()
  await expect(invokeMaintenance({ ...payload, syncToken: '' }, run)).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
  expect(await invokeMaintenance({ ...payload, action: 'markPublished' }, run)).toEqual({
    ok: false,
    code: 'conflict',
  })
})
