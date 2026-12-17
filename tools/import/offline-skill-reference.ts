import { readFileSync } from 'node:fs'
import type { CanonicalSkill, CanonicalSkillRelation } from './types'

type SkillKey = Pick<CanonicalSkill, 'name' | 'id' | 'categoryId' | 'description' | 'levelInfo'>
type Reference = Pick<CanonicalSkillRelation, 'skillId'> &
  Partial<Pick<CanonicalSkillRelation, 'sourceGroup'>>

// 每對只允許已核對的兩筆，首筆為新增關係使用的 ID。
const confirmedPairs = new Map<string, readonly [string, string]>([
  ['令人不安的資產管理', ['skill_skill50999925', 'skill_skill509999176']],
  ['艱難的過去', ['skill_skill509999177', 'skill_skill50999955']],
  ['實現利益', ['skill_skill50999862', 'skill_skill509998306']],
])

function findSkill(skills: readonly SkillKey[], query: string): SkillKey | undefined {
  const matches = skills.filter((s) => s.id === query || s.name === query)
  const pair = confirmedPairs.get(query)
  if (!pair) return matches.length === 1 ? matches[0] : undefined
  if (matches.length !== 2) return
  const [preferred, other] = pair.map((id) => matches.find((s) => s.id === id))
  if (!preferred || !other || preferred.categoryId !== other.categoryId) return
  for (const field of ['description', 'levelInfo'] as const) {
    if (
      typeof preferred[field] !== 'string' ||
      typeof other[field] !== 'string' ||
      preferred[field].normalize('NFKC') !== other[field].normalize('NFKC')
    )
      return
  }
  return preferred
}

// 僅供新航海士的離線候選使用。無法唯一確認時不產生引用。
export function offlineSkillReference(
  skills: readonly SkillKey[],
  nameOrId: string,
  unlockLevel?: number,
): Reference | null {
  if (nameOrId === '突擊' || nameOrId === '運用') return null
  if (unlockLevel !== undefined && (!Number.isSafeInteger(unlockLevel) || unlockLevel < 1))
    return null
  const skill = findSkill(skills, nameOrId)
  if (!skill) return null
  const skillId = skill.id
  if (
    unlockLevel !== undefined &&
    unlockLevel !== 1 &&
    (skillId === 'skill_skill509998255' ||
      skill.categoryId === 'skill_category_innate_buff' ||
      skill.categoryId === 'skill_category_innate_debuff')
  )
    return null
  switch (skillId) {
    case 'skill_skill100010':
      return { skillId, sourceGroup: 'sk4' }
    case 'skill_skillT0097':
    case 'skill_skillT0032':
      return { skillId, sourceGroup: 'sk5' }
    case 'skill_skill509998255':
      return { skillId, sourceGroup: 'sk1' }
    case 'skill_skill400481':
      if (unlockLevel === 10) return { skillId, sourceGroup: 'sk0' }
      if (unlockLevel === 1 || unlockLevel === 50) return { skillId, sourceGroup: 'sk2' }
      return null
    default:
      return { skillId }
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/import/offline-skill-reference.ts')) {
  const [query, level, ...extra] = process.argv.slice(2)
  if (!query || extra.length || (level !== undefined && !/^[1-9]\d*$/.test(level))) {
    throw new Error('用法：npm run -s intake:skill -- 技能名稱或已確認的ID [解鎖等級]')
  }
  const skills: SkillKey[] = JSON.parse(readFileSync('data/master/skills.json', 'utf8'))
  const reference = offlineSkillReference(
    skills,
    query,
    level === undefined ? undefined : Number(level),
  )
  if (reference) console.log(JSON.stringify(reference))
  else {
    console.error('無法判定，請核對名稱、效果描述、參考航海士及解鎖等級。')
    process.exitCode = 1
  }
}
