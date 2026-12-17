import { describe, expect, it } from 'vitest'
import { skillPosition } from '../../tools/import/offline-skill-position'

describe('圖鑑拼圖的離線錄入定位', () => {
  it.each([
    ['普通被動', 'sk0', 'passive', [10, 10, 50, 50, 30, 30, 70, 70]],
    ['海戰技術', 'sk2', 'active', [1, 50]],
    ['決鬥技術', 'sk3', 'active', [1]],
    ['提督技術', 'sk4', 'active', [1, 20, 40, 60]],
  ] as const)('%s 按畫面順序給出解鎖門檻，不假設技能等級', (block, sourceGroup, kind, levels) => {
    levels.forEach((unlockLevel, slot) => {
      expect(skillPosition(block, slot)).toEqual({
        sourceGroup,
        expectedKind: kind,
        slot,
        unlockLevel,
      })
    })
    expect(() => skillPosition(block, levels.length)).toThrow(/槽位/)
  })

  it('天生效果固定兩個等級，超越效果等待關係核對', () => {
    expect(skillPosition('天生效果', 0)).toEqual({
      sourceGroup: 'sk1',
      expectedKind: 'passive',
      slot: 0,
      level: 1,
      unlockLevel: 1,
    })
    for (const slot of [0, 1]) {
      expect(skillPosition('超越效果', slot)).toEqual({
        sourceGroup: 'sk5',
        expectedKind: 'passive',
        slot,
        unlockLevel: null,
      })
    }
    expect(() => skillPosition('天生效果', 1)).toThrow(/槽位/)
    expect(() => skillPosition('超越效果', 2)).toThrow(/槽位/)
  })

  it.each([-1, 1.5, NaN, Infinity])('拒絕錯誤槽位 %s', (slot) => {
    expect(() => skillPosition('普通被動', slot)).toThrow(/槽位/)
  })
})
