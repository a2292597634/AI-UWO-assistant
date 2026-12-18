import { it, expect } from 'vitest'
import { runInNewContext } from 'node:vm'
import { catalogModule } from '../../tools/data-pipeline/build-runtime-data'
import { getCatalog } from '../../miniprogram/runtime/main-data-store'
it('配隊名鑑壓縮後，逐人保留主被動、解鎖等級與技能等級', () => {
  const catalog = getCatalog()
  const source = catalogModule(catalog)
  const target = { exports: [] }
  runInNewContext(source, { module: target })
  expect(JSON.parse(JSON.stringify(target.exports))).toEqual(catalog)
  expect(Buffer.byteLength(source)).toBeLessThan(Buffer.byteLength(JSON.stringify(catalog)) - 60000)
})
