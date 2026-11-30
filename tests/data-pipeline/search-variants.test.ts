import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildGeneratedOutputs } from '../../tools/data-pipeline/generate'

it('資料生成包含可供小程序使用的搜尋字形表', () => {
  const stage = mkdtempSync(join(tmpdir(), 'uwo-search-variants-'))
  try {
    buildGeneratedOutputs(stage)
    const outputPath = join(stage, 'miniprogram/generated/search-variants.js')
    expect(existsSync(outputPath)).toBe(true)
    const output = readFileSync(outputPath, 'utf8')

    expect(output).toContain('达')
    expect(output).toContain('纳')
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
})
