import { it, expect } from 'vitest'
import { loadCanonicalOfficers } from '../../tools/data-pipeline/load-officers'
import {
  buildPaidOfficers,
  buildRegularOfficerIds,
} from '../../tools/data-pipeline/build-paid-officers'
import rules from '../../data/master/paid-officers.json'
const officers = loadCanonicalOfficers()
it('只投影已確認的付費人物及完整依賴鏈', () => {
  const rows = buildPaidOfficers(rules, officers)
  expect(officers).toHaveLength(651)
  expect(rows).toHaveLength(228)
  expect(rows.filter((r) => r.adm)).toHaveLength(35)
  expect(rows.filter((r) => !r.adm && !r.requires.length)).toHaveLength(67)
  expect(new Set(rows.map((r) => r.requires.slice(-1)[0]).filter(Boolean)).size).toBe(28)
  expect(rows.find((r) => r.id === 'officer_wo_offline_calix')?.requires).toEqual([
    'officer_chast084',
    'officer_chast083',
  ])
  for (const id of ['officer_chacbb028', 'officer_chacbd021'])
    expect(rows.some((r) => r.id === id)).toBe(false)
})
it('拒絕重複、未知與循環前置', () => {
  for (const extra of [rules[0], { ...rules[0], id: 'missing' }])
    expect(() => buildPaidOfficers([...rules, extra], officers)).toThrow()
  expect(() =>
    buildPaidOfficers(
      rules.map((r) => (r.dep ? { ...r, dep: r.id } : r)),
      officers,
    ),
  ).toThrow()
})

it('拉希德隸屬伊歐琳編年史，四種直接付費管道合併且不重複', () => {
  const rows = buildPaidOfficers(rules, officers)
  expect(rows.find((r) => r.id === 'officer_chasbd021')).toMatchObject({
    requires: ['officer_chasab012'],
    cats: ['聯動限定', '提督編年史'],
  })
  expect(rows.filter((r) => r.cats.includes('提督編年史'))).toHaveLength(126)
  const direct = rows.filter((r) => !r.adm && r.cats.includes('付費航海士'))
  expect(direct).toHaveLength(50)
  expect(direct.every((r) => new Set(r.cats).size === r.cats.length)).toBe(true)
})

it('普通名冊精確包含付費以外的正式和自訂人物，按唯一 ID 分組', () => {
  const regular = buildRegularOfficerIds(officers, rules)
  expect(regular).toHaveLength(423)
  expect(new Set(regular).size).toBe(423)
  expect(regular).toEqual(expect.arrayContaining(['officer_chacbb028', 'officer_chacbd021']))
  expect(regular.some((id) => rules.some((r) => r.id === id))).toBe(false)
  expect(new Set([...regular, ...rules.map((r) => r.id)])).toEqual(
    new Set(officers.map((o) => o.id)),
  )
})

it('十二月名冊按實際取得方式分類，三人技能與解鎖門檻保持獨立', () => {
  const paid = buildPaidOfficers(rules, officers)
  const regular = buildRegularOfficerIds(officers, rules)
  const expected = [
    ['瑪麗埃塔', 'skill_skill203526', 'skill_skill400821'],
    ['維維安', 'skill_skill203266', 'skill_skill400591'],
    ['奇里亞科·德·皮奇科利', 'skill_skill200921', 'skill_skill400821'],
  ] as const
  for (const [name, passive, active] of expected) {
    const found = officers.filter((officer) => officer.name === name)
    expect(found).toHaveLength(1)
    const officer = found[0]
    expect(officer.skills).toHaveLength(14)
    expect(officer.skills.filter((r) => r.kind === 'active')).toHaveLength(3)
    expect(officer.skills.filter((r) => r.level === 2)).toEqual([
      expect.objectContaining({ skillId: active, unlockLevel: 50, kind: 'active' }),
      expect.objectContaining({ skillId: passive, unlockLevel: 70, kind: 'passive' }),
    ])
    expect(regular.includes(officer.id)).toBe(name !== '瑪麗埃塔')
    if (name === '瑪麗埃塔')
      expect(paid.find((r) => r.id === officer.id)).toMatchObject({ adm: false, cats: ['STEP UP'] })
  }
})
