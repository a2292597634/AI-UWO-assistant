import { describe, expect, it } from 'vitest'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import { finishFleetCalculation } from '../../miniprogram/domain/fleet-solver-core'
import { parseFleetState, serializeFleetState } from '../../miniprogram/contracts/fleet-config'
import type { RuntimeFleetOfficer } from '../../miniprogram/contracts/runtime-data'
import {
  applyBattleBatch,
  copyBattleTargets,
  createBattleBatchCalculation,
} from '../../miniprogram/subpkg-fleet/domain/battle-joint'

const officer = (id: string, levels: Record<string, number>): RuntimeFleetOfficer => ({
  id,
  name: id,
  portraitPath: '',
  rarityName: '',
  jobName: '',
  visualGradeId: '',
  typeId: '',
  genderId: '',
  skills: Object.entries(levels).map(([skillId, level]) => ({
    skillId,
    kind: 'active',
    categoryId: 'skill_category_naval_active_cannon',
    level,
    unlockLevel: 50,
  })),
})
const target = (skillId: string, targetLevel = 1) => ({ id: skillId, skillId, targetLevel })
const setup = () => {
  const fleet = createFleetState()
  fleet.ships[0].targets = [target('a'), target('z', 0)]
  fleet.ships[1].targets = [target('b')]
  fleet.ships[2].targets = [target('z', 0)]
  const officers = [
    officer('shared', { a: 1, b: 1 }),
    officer('second', { a: 1 }),
    officer('held', { b: 3 }),
    officer('spare', {}),
  ]
  return { fleet, officers, omittedShipIds: [] as string[], unownedOfficerIds: [] as string[] }
}
const solve = (input: ReturnType<typeof setup>) =>
  finishFleetCalculation(createBattleBatchCalculation(input))

describe('戰鬥聯合配隊', () => {
  it('有替代者的船讓出稀缺技能，未選和追蹤船不出借，套用整批後仍可序列化', () => {
    const input = setup()
    const { fleet } = input
    fleet.ships[0].officerIds = ['shared', 'spare']
    fleet.ships[1].officerIds = ['second']
    fleet.ships[2].officerIds = ['held']
    fleet.ships[3].targets = [target('a')]
    fleet.ships[3].officerIds = ['other']
    input.officers.push(officer('other', { b: 4 }))
    input.omittedShipIds = ['ship-4']
    const original = structuredClone(fleet)
    const proposal = solve(input)
    expect(proposal.ships.map((s) => s.shipId)).toEqual(['ship-1', 'ship-2'])
    expect(proposal.ships.map((s) => s.achievedTargetCount)).toEqual([1, 1])
    expect(proposal.ships[0].targetProgress).toHaveLength(1)
    expect(proposal.ships[1].beforeTargetLevels).toEqual({ b: 0 })
    expect(proposal.ships[1].targetProgress[0].currentLevel).toBe(1)
    const result = applyBattleBatch(input, proposal)
    expect(result.error).toBeUndefined()
    expect(result.state.ships[0].officerIds.sort()).toEqual(['second', 'spare'])
    expect(result.state.ships[1].officerIds).toEqual(['shared'])
    expect(result.state.ships.slice(2)).toEqual(original.ships.slice(2))
    expect(fleet).toEqual(original)
    expect(parseFleetState(serializeFleetState(result.state))).toEqual(result.state)
    expect(Object.isFrozen(proposal.ships[0].officerIds)).toBe(true)
  })
  it('相同技能分船計算，優先達標項數，再比較總缺口與原班成員留任', () => {
    const input = setup()
    input.fleet.ships[1].targets = [target('a', 3)]
    input.officers = [officer('one', { a: 2 })]
    expect(solve(input).ships.map((s) => s.officerIds)).toEqual([['one'], []])
    input.fleet.ships[0].targets = [target('a', 3)]
    input.officers.push(officer('two', { a: 1 }))
    expect(
      solve(input)
        .ships.map((s) => s.achievedTargetCount)
        .sort(),
    ).toEqual([0, 1])
    input.fleet.ships[1].officerIds = ['two', 'one']
    expect(solve(input).ships[1].officerIds).toEqual(['two', 'one'])
    input.fleet.ships[0].targets = [target('a'), target('b', 4)]
    input.fleet.ships[1].targets = [target('a')]
    input.fleet.ships[1].officerIds = ['one']
    input.officers = [officer('one', { a: 1, b: 2 })]
    expect(solve(input).ships[0].officerIds).toEqual(['one'])
  })
  it('鎖定留船，局部移除、全隊排除與未取得皆有效，鎖定衝突整批拒絕', () => {
    const input = setup()
    const [first, second] = input.fleet.ships
    first.officerIds = first.lockedOfficerIds = ['shared']
    second.removedOfficerIds = ['held']
    input.officers.push(officer('banned', { b: 1 }), officer('missing', { b: 1 }))
    input.fleet.bannedOfficerIds = ['banned']
    input.unownedOfficerIds = ['missing']
    const result = solve(input)
    expect(result.ships.map((s) => s.officerIds)).toEqual([['shared'], []])
    input.unownedOfficerIds.push('shared')
    const blocked = solve(input)
    expect(blocked.canApply).toBe(false)
    expect(applyBattleBatch(input, blocked).state).toBe(input.fleet)
    input.omittedShipIds = ['ship-1']
    expect(solve(input).ships.map((s) => s.shipId)).toEqual(['ship-2'])
  })
  it('改持有、範圍、目標或偽造重複及未知人員，均不能部分套用', () => {
    const input = setup()
    input.fleet.ships[2].officerIds = ['held']
    const proposal = solve(input)
    expect(proposal.canApply).toBe(true)
    for (const ids of [['shared'], ['held'], ['unknown'], Array(12).fill('x')]) {
      const tampered = {
        ...proposal,
        ships: [{ ...proposal.ships[0], officerIds: ids }, proposal.ships[1]],
      }
      expect(applyBattleBatch(input, tampered).state).toBe(input.fleet)
    }
    expect(applyBattleBatch({ ...input, unownedOfficerIds: ['unused'] }, proposal).state).toBe(
      input.fleet,
    )
    expect(applyBattleBatch({ ...input, omittedShipIds: ['ship-1'] }, proposal).state).toBe(
      input.fleet,
    )
    input.fleet.ships[1].targets = [target('a', 3)]
    expect(applyBattleBatch(input, proposal).state).toBe(input.fleet)
  })
  it('一次複製含追蹤的20項到多船，保留船員與鎖定，無效目的船不可部分覆寫', () => {
    const { fleet } = setup()
    const [first, second] = fleet.ships
    first.targets = Array.from({ length: 20 }, (_, i) => target('s' + i, i % 11))
    second.officerIds = second.lockedOfficerIds = ['held']
    const original = structuredClone(fleet)
    const result = copyBattleTargets(fleet, 'ship-1', ['ship-2', 'ship-4'])
    expect(result.error).toBeUndefined()
    for (const index of [1, 3]) {
      const copied = result.state.ships[index]
      expect(copied.targets.map((t) => [t.skillId, t.targetLevel])).toEqual(
        first.targets.map((t) => [t.skillId, t.targetLevel]),
      )
      expect(copied.targets[0].id).toBe(copied.id + '-target-1')
      expect({ ...copied, targets: fleet.ships[index].targets }).toEqual(fleet.ships[index])
    }
    expect(fleet).toEqual(original)
    expect(copyBattleTargets(fleet, 'ship-1', ['ship-2', 'bad']).state).toBe(fleet)
  })
  it('大組合保留能達標的候選，避免較高貢獻但無法達標的人員先佔滿船位', () => {
    const input = setup()
    input.omittedShipIds = ['ship-2']
    input.fleet.ships[0].targets = Array.from({ length: 20 }, (_, i) =>
      target('s' + i, i < 15 ? 10 : 1),
    )
    input.officers = Array.from({ length: 20 }, (_, i) =>
      officer('c' + i, { ['s' + i]: i < 15 ? 3 : 1 }),
    )
    const plan = solve(input)
    expect(plan.limited).toBe(true)
    expect(plan.ships[0].achievedTargetCount).toBe(5)
    expect(plan.ships[0].targetProgress.reduce((n, t) => n + t.difference, 0)).toBe(132)
  })

  it('小規模多船分配與獨立窮舉的達標數、缺口及變動一致', () => {
    for (let rotation = 0; rotation < 10; rotation++) {
      const input = setup()
      const [a, b] = input.fleet.ships
      a.targets = [target('a', 3), target('b', 4)]
      b.targets = [target('b', 3), target('a', 4)]
      input.officers = Array.from({ length: 6 }, (_, i) =>
        officer('o' + i, {
          a: 1 + ((i * i + rotation) % 3),
          b: 1 + ((rotation * i + 1) % 3),
        }),
      )
      a.officerIds = ['o2', 'o3']
      b.officerIds = ['o5']
      const plan = solve(input)
      expect(plan.limited).toBe(false)
      const score = (ids: string[][]) => {
        let missing = 0,
          deficit = 0,
          changes = 0
        for (const [ship, team] of [a, b].entries()) {
          changes += team.officerIds.filter((id) => !ids[ship].includes(id)).length
          changes += ids[ship].filter((id) => !team.officerIds.includes(id)).length
          for (const goal of team.targets) {
            const level = input.officers
              .filter((o) => ids[ship].includes(o.id))
              .reduce((n, o) => n + o.skills.find((s) => s.skillId === goal.skillId)!.level, 0)
            if (level < goal.targetLevel) {
              missing++
              deficit += goal.targetLevel - level
            }
          }
        }
        return missing * 10000 + deficit * 100 + changes
      }
      let optimum = Infinity
      for (let choice = 0; choice < 3 ** 6; choice++) {
        const ids: string[][] = [[], [], []]
        input.officers.forEach((o, i) => ids[Math.floor(choice / 3 ** i) % 3].push(o.id))
        optimum = Math.min(optimum, score(ids))
      }
      expect(score(plan.ships.map((s) => [...s.officerIds]))).toBe(optimum)
    }
  })
  it('先配齊 15 組各自的 +3 和 +1，避免剪枝後 11 個 +3 塞滿船卻零達標', () => {
    const input = setup()
    input.omittedShipIds = ['ship-2']
    input.fleet.ships[0].targets = Array.from({ length: 15 }, (_, i) => target('s' + i, 4))
    input.officers = input.fleet.ships[0].targets.flatMap(({ id }) => [
      officer('high' + id, { [id]: 3 }),
      officer('low' + id, { [id]: 1 }),
    ])
    const result = solve(input)
    expect(result.limited).toBe(true)
    expect(result.ships[0].achievedTargetCount).toBe(5)
    expect(result.ships[0].officerIds.length).toBe(11)
    expect(result.ships[0].targetProgress.reduce((sum, t) => sum + t.difference, 0)).toBe(37)
  })
  it('七艘船爭用分散的單級技能候選時，每艘可集中十人達標', () => {
    const input = setup()
    input.fleet.ships.forEach((ship) => {
      ship.targets = Array.from({ length: 20 }, (_, i) => target('s' + i, 10))
    })
    input.officers = Array.from({ length: 200 }, (_, i) =>
      officer('o' + String(i).padStart(3, '0'), { ['s' + (i % 20)]: 1 }),
    )
    const result = solve(input)
    expect(result.ships.map((s) => s.achievedTargetCount)).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(new Set(result.ships.flatMap((s) => s.officerIds)).size).toBe(77)
  })
  it('七船各20個目標與大量共用候選，分批進度可中斷，滿載77人仍唯一', () => {
    const input = setup()
    input.fleet.ships.forEach((ship) => {
      ship.targets = Array.from({ length: 20 }, (_, i) => target('s' + i, 10))
    })
    input.officers = Array.from({ length: 650 }, (_, i) =>
      officer('c' + i, { ['s' + (i % 20)]: 1, ['s' + ((i * 3 + 1) % 20)]: 2 }),
    )
    const task = createBattleBatchCalculation(input)
    let step = task.next()
    let last = 0,
      yields = 0
    while (!step.done) {
      expect(step.value.processedCandidates).toBeGreaterThanOrEqual(last)
      last = step.value.processedCandidates
      yields++
      step = task.next()
    }
    expect(yields).toBeGreaterThan(10)
    const ids = step.value.ships.flatMap((s) => s.officerIds)
    expect(new Set(ids).size).toBe(77)
    expect(step.value.ships.every((s) => s.officerIds.length === 11)).toBe(true)
  })
})
