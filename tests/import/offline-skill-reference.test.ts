import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { offlineSkillReference } from '../../tools/import/offline-skill-reference'
import { skillPosition } from '../../tools/import/offline-skill-position'
import type { CanonicalSkill } from '../../tools/import/types'

const skills = JSON.parse(readFileSync('data/master/skills.json', 'utf8')) as CanonicalSkill[]

describe('新增航海士的技能引用', () => {
  it.each([
    ['令人不安的資產管理', 'skill_skill50999925'],
    ['艱難的過去', 'skill_skill509999177'],
    ['實現利益', 'skill_skill50999862'],
  ])('%s 依已確認的同名引用，不依賴記錄順序', (name, id) => {
    const rows = skills.filter((s) => s.name === name)
    expect(rows).toHaveLength(2)
    const other = rows.find((s) => s.id !== id)!
    const chosen = rows.find((s) => s.id === id)!
    expect(offlineSkillReference([chosen], name)).toBeNull()
    expect(offlineSkillReference([...rows, { ...other, id: 'third' }], name)).toBeNull()
    for (const field of ['id', 'categoryId', 'description', 'levelInfo'] as const) {
      expect(
        offlineSkillReference([chosen, { ...other, [field]: 'changed' }], name),
        field,
      ).toBeNull()
    }
    for (const input of [rows, [...rows].reverse()]) {
      expect(offlineSkillReference(Object.freeze(input), name)).toEqual({ skillId: id })
    }
    expect(
      offlineSkillReference(
        rows.filter((s) => s.id !== id),
        name,
      ),
    ).toBeNull()
  })

  it.each(['突擊', '運用', '不存在的技能'])('%s 不能按名稱直接採納', (name) => {
    expect(offlineSkillReference(skills, name)).toBeNull()
  })

  it('未登記的名稱只接受唯一命中', () => {
    const first = { ...skills[0], id: 'one', name: '海圖' }
    expect(offlineSkillReference([first], first.name)).toEqual({ skillId: first.id })
    expect(offlineSkillReference([first, { ...first, id: 'two' }], first.name)).toBeNull()
    expect(offlineSkillReference([first], '海')).toBeNull()
  })
  it('拼圖預期與已核實的關係衝突時不能把 sk0 當成被動', () => {
    const fields = {
      ...skillPosition('普通被動', 0),
      ...offlineSkillReference(skills, '防禦力增加', 10),
    }
    expect(fields.sourceGroup).toBe('sk0')
    expect(fields).not.toHaveProperty('kind')
  })
  it.each(['skill_skill509998255', '實現利益', '艱難的過去'])(
    '天生效果 %s 不能接受其他解鎖門檻',
    (query) => {
      expect(offlineSkillReference(skills, query, 1)).toBeTruthy()
      expect(offlineSkillReference(skills, query, 50)).toBeNull()
    },
  )
  it.each([0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])('不接受非法門檻 %s', (level) => {
    expect(offlineSkillReference(skills, '應急處理', level)).toBeNull()
  })

  it.each([
    ['應急處理', 1, 'skill_skill100010', 'sk4'],
    ['海盜剿滅', 1, 'skill_skillT0097', 'sk5'],
    ['織物交易達人', 1, 'skill_skillT0032', 'sk5'],
    ['防禦力增加', 10, 'skill_skill400481', 'sk0'],
    ['防禦力增加', 50, 'skill_skill400481', 'sk2'],
    ['防禦力增加', 1, 'skill_skill400481', 'sk2'],
    ['skill_skill509998255', 1, 'skill_skill509998255', 'sk1'],
  ] as const)('%s 解鎖等級 %s 按已確認的跨組例外引用', (name, level, skillId, sourceGroup) => {
    expect(offlineSkillReference(skills, name, level)).toEqual({ skillId, sourceGroup })
  })
  it('缺少解鎖等級或門檻不明時不得套用防禦力增加的來源組', () => {
    expect(offlineSkillReference(skills, '防禦力增加')).toBeNull()
    expect(offlineSkillReference(skills, '防禦力增加', 30)).toBeNull()
  })
})
