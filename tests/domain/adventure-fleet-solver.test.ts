import { describe, expect, it } from 'vitest'
import type { AdventureFleetOfficer } from '../../miniprogram/domain/adventure-fleet'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import {
  applyAdventureProposal,
  fleetStateFingerprint,
} from '../../miniprogram/domain/fleet-proposal'
import { solveAdventureTargets } from '../../miniprogram/domain/adventure-fleet-solver'

const officer = (id: string, skillId: string): AdventureFleetOfficer => ({
  id,
  name: id,
  jobName: '冒險家',
  rarityName: '普通',
  portraitPath: '',
  visualGradeId: 'grade-1',
  typeId: 'type_class_1',
  typeName: '冒險',
  genderId: 'gender_m',
  adventureSkills: [{ skillId, level: 1, unlockLevel: 1 }],
  zone: 'adventure',
})

const multiSkillOfficer = (
  id: string,
  skills: Array<{ skillId: string; level: number; unlockLevel: number }>,
): AdventureFleetOfficer => ({
  ...officer(id, skills[0]!.skillId),
  adventureSkills: skills,
})

const baseInput = {
  lockedOfficerIds: [],
  excludedOfficerIds: [],
  currentOfficerIds: [],
  capacity: 77,
}

describe('adventure fleet solver target semantics', () => {
  it('returns an immutable adventure proposal without changing solver input', () => {
    const input = {
      ...baseInput,
      baseStateFingerprint: 'adventure-base',
      officers: [officer('officer-a', 'skill-goal')],
      targets: [{ skillId: 'skill-goal', targetLevel: 1 }],
    }
    const before = structuredClone(input)

    const result = solveAdventureTargets(input)

    expect(result.source).toBe('adventure')
    expect(result.baseStateFingerprint).toBe('adventure-base')
    expect(Object.isFrozen(result)).toBe(true)
    expect(input).toEqual(before)
  })

  it('does not select officers for Lv.0 tracking targets', () => {
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [officer('officer-a', 'skill-track')],
      targets: [{ skillId: 'skill-track', targetLevel: 0 }],
    })

    expect(result.officerIds).toEqual([])
    expect(result.targetProgress).toEqual([])
  })

  it('solves only positive-level targets when tracking and optimization are mixed', () => {
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [officer('officer-a', 'skill-track'), officer('officer-b', 'skill-goal')],
      targets: [
        { skillId: 'skill-track', targetLevel: 0 },
        { skillId: 'skill-goal', targetLevel: 1 },
      ],
    })

    expect(result.officerIds).toEqual(['officer-b'])
    expect(result.targetProgress.map((target) => target.skillId)).toEqual(['skill-goal'])
  })

  it('uses canonical skill level rather than the officer unlock threshold', () => {
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [
        multiSkillOfficer('officer-level-two', [
          { skillId: 'skill-goal', level: 2, unlockLevel: 50 },
        ]),
      ],
      targets: [{ skillId: 'skill-goal', targetLevel: 3 }],
    })

    expect(result.targetProgress).toEqual([
      { skillId: 'skill-goal', targetLevel: 3, currentLevel: 2, difference: 1, reached: false },
    ])
  })

  it('reports an explicit no-candidate constraint without an applicable empty proposal', () => {
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [],
      targets: [{ skillId: 'skill-goal', targetLevel: 2 }],
    })

    expect(result.officerIds).toEqual([])
    expect(result.allTargetsComplete).toBe(false)
    expect(result.canApply).toBe(false)
    expect(result.constraints).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'no-candidate' })]),
    )
  })

  it('按实际返回的航海士计算锁定超容量方案的目标进度', () => {
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [officer('officer-a', 'skill-a'), officer('officer-b', 'skill-b')],
      targets: [{ skillId: 'skill-b', targetLevel: 1 }],
      lockedOfficerIds: ['officer-a', 'officer-b'],
      capacity: 1,
    })

    expect(result.officerIds).toEqual(['officer-a'])
    expect(result.targetProgress).toEqual([
      {
        skillId: 'skill-b',
        targetLevel: 1,
        currentLevel: 0,
        difference: 1,
        reached: false,
      },
    ])
    expect(result.canApply).toBe(false)
  })

  it('大状态空间回退优先选择真正完成目标的候选', () => {
    const targets = Array.from({ length: 6 }, (_, index) => ({
      skillId: `skill-${index}`,
      targetLevel: 10,
    }))
    const result = solveAdventureTargets({
      ...baseInput,
      officers: [
        multiSkillOfficer('officer-complete', [{ skillId: 'skill-0', level: 10, unlockLevel: 10 }]),
        multiSkillOfficer('officer-broad', [
          { skillId: 'skill-0', level: 1, unlockLevel: 1 },
          { skillId: 'skill-1', level: 1, unlockLevel: 1 },
        ]),
      ],
      targets,
      capacity: 1,
    })

    expect(result.officerIds).toEqual(['officer-complete'])
    expect(result.achievedTargetCount).toBe(1)
    expect(result.targetProgress[0]).toMatchObject({ currentLevel: 10, reached: true })
  })
})

describe('冒險全艦隊優先級', () => {
  const member = (id: string, type: number, skills: Record<string, number>) => ({
    ...multiSkillOfficer(
      id,
      Object.entries(skills).map(([skillId, level]) => ({ skillId, level, unlockLevel: 50 })),
    ),
    typeId: 'type_class_' + type,
  })
  const goal = (skillId: string, targetLevel = 1) => ({ skillId, targetLevel })
  it('同等貢獻先冒險再戰鬥，原班與較高等級不能搶先，排除及鎖定優先', () => {
    const data = {
      ...baseInput,
      officers: [member('a', 2, { x: 1 }), member('b', 3, { x: 2 }), member('z', 1, { x: 3 })],
      currentOfficerIds: ['a'],
      targets: [goal('x')],
    }
    expect(solveAdventureTargets(data).officerIds).toEqual(['z'])
    expect(
      solveAdventureTargets({
        ...data,
        officers: [member('a', 2, { x: 3 }), member('b', 3, { x: 2 }), member('z', 1, { x: 1 })],
      }).officerIds,
    ).toEqual(['z'])
    expect(solveAdventureTargets({ ...data, excludedOfficerIds: ['z'] }).officerIds).toEqual(['b'])
    expect(solveAdventureTargets({ ...data, lockedOfficerIds: ['a'] }).officerIds).toEqual(['a'])
  })
  it('未完全達標也先縮小缺口、再省人，單一交易人員可勝過兩名冒險人員', () => {
    const data = {
      ...baseInput,
      officers: [
        member('a', 1, { x: 1 }),
        member('b', 1, { y: 1 }),
        member('c', 2, { x: 2, y: 1 }),
      ],
      targets: [goal('x'), goal('y'), goal('none')],
    }
    expect(solveAdventureTargets(data).officerIds).toEqual(['c'])
    expect(
      solveAdventureTargets({ ...data, targets: [goal('x', 3), goal('none')] }).officerIds,
    ).toEqual(['a', 'c'])
  })
  it('目標有效等級高於其他被動，逐技能全隊封頂，溢出少優先於原班', () => {
    const data = {
      ...baseInput,
      officers: [
        member('a', 1, { x: 1, y: 7 }),
        member('b', 1, { x: 2, y: 1 }),
        member('c', 1, { x: 2, y: 2 }),
      ],
      targets: [goal('x'), goal('y', 0)],
    }
    expect(solveAdventureTargets(data).officerIds).toEqual(['c'])
    const locked = {
      ...data,
      officers: [...data.officers, member('z', 3, { y: 9 })],
      lockedOfficerIds: ['z'],
      currentOfficerIds: ['c', 'z'],
    }
    expect(solveAdventureTargets(locked).officerIds).toEqual(['b', 'z'])
    expect(
      solveAdventureTargets({
        ...data,
        officers: [member('a', 1, { x: 2 }), member('b', 1, { x: 2 })],
        currentOfficerIds: ['b'],
      }).officerIds,
    ).toEqual(['b'])
  })
  it('先保留不同被動組合，後續補齊時 X 封頂後 Y 仍然有效', () => {
    const data = {
      ...baseInput,
      officers: [
        member('a', 1, { x: 1, p: 2 }),
        member('b', 1, { x: 1, q: 1 }),
        member('c', 1, { y: 1, p: 2 }),
        member('lock', 1, { p: 8 }),
      ],
      targets: [goal('x'), goal('y')],
      lockedOfficerIds: ['lock'],
    }
    expect(solveAdventureTargets(data).officerIds).toEqual(['b', 'c', 'lock'])
  })
})

describe('冒險精簡與名冊唯一性', () => {
  it('未達標但保留有效鎖定人員時，可以套用純減員，不可重複套用無變更方案', () => {
    const data = {
      ...baseInput,
      officers: [officer('a', 'x'), officer('b', 'y')],
      currentOfficerIds: ['a', 'b'],
      lockedOfficerIds: ['a'],
      targets: [{ skillId: 'x', targetLevel: 2 }],
    }
    const fleet = createFleetState()
    fleet.ships[0].targets = [{ id: 't', skillId: 'x', targetLevel: 2 }]
    fleet.ships[0].officerIds = ['b']
    fleet.ships[1].officerIds = ['a']
    fleet.ships[1].lockedOfficerIds = ['a']
    const result = solveAdventureTargets({
      ...data,
      baseStateFingerprint: fleetStateFingerprint(fleet),
    })
    expect(result.officerIds).toEqual(['a'])
    const applied = applyAdventureProposal(fleet, result)
    expect(applied.error).toBeUndefined()
    expect(applied.state.ships[0].officerIds).toEqual([])
    expect(applied.state.ships[1]).toMatchObject({ officerIds: ['a'], lockedOfficerIds: ['a'] })
    expect(applyAdventureProposal(applied.state, result).error).toBe('invalid-recommendation')
    expect(result.canApply).toBe(true)
    expect(result.constraints.map((c) => c.severity)).toEqual(['warning'])
    expect(solveAdventureTargets({ ...data, currentOfficerIds: ['a'] }).canApply).toBe(false)
    expect(solveAdventureTargets({ ...data, excludedOfficerIds: ['a'] }).canApply).toBe(false)
    expect(
      solveAdventureTargets({
        ...data,
        officers: [officer('a', 'x'), officer('b', 'x')],
        excludedOfficerIds: ['b'],
      }).canApply,
    ).toBe(false)
  })
  it('重複 ID 不能虛增人數及技能等級', () => {
    const a = officer('a', 'x')
    const p = solveAdventureTargets({
      ...baseInput,
      officers: [a, a],
      targets: [{ skillId: 'x', targetLevel: 2 }],
    })
    expect(p.officerIds).toEqual(['a'])
    expect(p.targetProgress[0]).toMatchObject({ currentLevel: 1, reached: false })
  })
})
