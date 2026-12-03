import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'

it.each([false, true])(
  '貿易匯入僅寫候選並保留正式資料（舊採納參數 %s）',
  (promote) => {
    const root = mkdtempSync(join(tmpdir(), 'uwo-trade-import-'))
    const source = 'archive/voyage-tw-2026052501-trade-20260904/raw-data'
    const master = 'data/master/trade-goods.json'
    try {
      cpSync(source, join(root, source), { recursive: true })
      cpSync('data/schema', join(root, 'data/schema'), { recursive: true })
      mkdirSync(dirname(join(root, master)), { recursive: true })
      cpSync(master, join(root, master))
      const before = readFileSync(join(root, master))
      const result = spawnSync(
        process.execPath,
        [
          resolve('node_modules/tsx/dist/cli.mjs'),
          resolve('tools/import/run-trade-import.ts'),
          ...(promote ? ['--promote'] : []),
        ],
        { cwd: root, encoding: 'utf8' },
      )
      if (result.error) throw result.error
      expect(readFileSync(join(root, master)).equals(before)).toBe(true)
      expect(result.status).toBe(promote ? 1 : 0)
      if (promote) expect(result.stderr).toContain('TRADE_PROMOTION_REQUIRES_REVIEW')
      const candidate = JSON.parse(
        readFileSync(join(root, 'artifacts/import-candidates/trades/trade-goods.json'), 'utf8'),
      )
      expect(candidate.tradeGoods).toHaveLength(656)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  15000,
)
