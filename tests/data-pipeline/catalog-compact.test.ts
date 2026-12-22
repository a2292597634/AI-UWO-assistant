import { it, expect } from 'vitest'
import { runInNewContext } from 'node:vm'
import { catalogModule } from '../../tools/data-pipeline/build-runtime-data'
import { getCatalog } from '../../miniprogram/runtime/main-data-store'
import { loadCanonicalOfficers } from '../../tools/data-pipeline/load-officers'

it('實際生成名鑑逐人對照主資料，保留每一種技能的次序與兩種等級', () => {
  const source = loadCanonicalOfficers()
  const catalog = getCatalog()
  expect(catalog.map((o) => o.id)).toEqual(source.map((o) => o.id))
  for (const [i, officer] of source.entries()) {
    const row = catalog[i]!
    for (const kind of ['active', 'passive'] as const) {
      expect(kind === 'active' ? row.activeSkills : row.passiveSkills).toEqual(
        officer.skills.filter((r) => r.kind === kind).map((r) => r.skillId),
      )
    }
    for (const field of ['level', 'unlockLevel'] as const) {
      const levels = Object.fromEntries(
        officer.skills.filter((r) => r[field] !== 1).map((r) => [r.skillId, r[field]]),
      )
      expect((field === 'level' ? row.skillLevels : row.skillUnlockLevels) ?? {}).toEqual(levels)
    }
  }
})

it('配隊名鑑壓縮後，逐人保留主被動、解鎖等級與技能等級', () => {
  const catalog = getCatalog()
  const source = catalogModule(catalog)
  const target = { exports: [] }
  runInNewContext(source, { module: target })
  expect(JSON.parse(JSON.stringify(target.exports))).toEqual(catalog)
  expect(Buffer.byteLength(source)).toBeLessThan(
    Buffer.byteLength(JSON.stringify(catalog)) - 190000,
  )
})

it('跨人物重複的技能只編碼一次，保留每個人的順序和空白技能欄位', () => {
  const id = 'skill_repeated_test_example'
  const row = {
    ...getCatalog()[0]!,
    activeSkills: [id],
    passiveSkills: ['skill_b'],
    skillUnlockLevels: { skill_b: 14, [id]: 3 },
    skillLevels: undefined,
  }
  const entries = [
    row,
    {
      ...row,
      id: 'officer_other',
      activeSkills: [],
      passiveSkills: [id],
      skillUnlockLevels: undefined,
    },
  ]
  const source = catalogModule(entries)
  expect(source.split(id)).toHaveLength(2)
  expect(source).toBe(catalogModule(entries))
  const target = { exports: [] }
  runInNewContext(source, { module: target })
  expect(JSON.parse(JSON.stringify(target.exports))).toEqual(JSON.parse(JSON.stringify(entries)))
  expect(row.activeSkills).toEqual([id])
  expect(() => catalogModule([{ ...row, skillUnlockLevels: { skill_missing: 2 } }])).toThrow(
    '找不到解鎖技能',
  )
})
