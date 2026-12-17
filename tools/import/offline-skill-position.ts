import type { CanonicalSkillRelation } from './types'

type Layout = {
  sourceGroup: CanonicalSkillRelation['sourceGroup']
  kind: CanonicalSkillRelation['kind']
  unlock: readonly (number | null)[]
}

// 僅適用於已辨識的圖鑑拼圖。超越效果須另核對關係，不能當作已確認的 Lv.1。
const blocks = {
  海戰技術: { sourceGroup: 'sk2', kind: 'active', unlock: [1, 50] },
  決鬥技術: { sourceGroup: 'sk3', kind: 'active', unlock: [1] },
  普通被動: { sourceGroup: 'sk0', kind: 'passive', unlock: [10, 10, 50, 50, 30, 30, 70, 70] },
  超越效果: { sourceGroup: 'sk5', kind: 'passive', unlock: [null, null] },
  天生效果: { sourceGroup: 'sk1', kind: 'passive', unlock: [1] },
  提督技術: { sourceGroup: 'sk4', kind: 'active', unlock: [1, 20, 40, 60] },
} as const satisfies Record<string, Layout>

export function skillPosition(block: keyof typeof blocks, slot: number) {
  const { sourceGroup, kind, unlock } = blocks[block]
  if (!Number.isInteger(slot) || slot < 0 || slot >= unlock.length) {
    throw new RangeError(`${block} 槽位須為 0 至 ${unlock.length - 1} 的整數，請核對版型及缺卡。`)
  }
  return {
    sourceGroup,
    expectedKind: kind,
    slot,
    unlockLevel: unlock[slot],
    ...(block === '天生效果' ? { level: 1 } : {}),
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/import/offline-skill-position.ts')) {
  const names = Object.keys(blocks) as (keyof typeof blocks)[]
  console.table(
    names.flatMap((block) =>
      blocks[block].unlock.map((_, slot) => ({ block, ...skillPosition(block, slot) })),
    ),
  )
}
