import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import * as battle from '../../miniprogram/domain/battle-fleet-solver'
import * as adventure from '../../miniprogram/domain/adventure-fleet-solver'
import type { AdventureFleetOfficer } from '../../miniprogram/domain/adventure-fleet'
import {
  deriveAdventureOfficers,
  getAdventureSkillIdSet,
} from '../../miniprogram/domain/adventure-fleet'
import type {
  RuntimeCatalogEntry,
  RuntimeFleetOfficer,
  RuntimeSkill,
} from '../../miniprogram/contracts/runtime-data'

const require = createRequire(import.meta.url)
const catalog = require('../../miniprogram/generated/catalog.js') as RuntimeCatalogEntry[]
const skills = require('../../miniprogram/generated/skills.js') as Record<string, RuntimeSkill>
const fleetOfficers =
  require('../../miniprogram/subpkg-fleet/generated/fleet-officers.js') as RuntimeFleetOfficer[]

const makeOfficer = (id: string, levels: number[]): AdventureFleetOfficer => ({
  id,
  name: id,
  jobName: '',
  rarityName: 'S',
  portraitPath: '',
  visualGradeId: '',
  typeId: '',
  typeName: '',
  genderId: '',
  zone: null,
  adventureSkills: levels.flatMap((level, i) =>
    level ? [{ skillId: `s${i}`, level, unlockLevel: 1 }] : [],
  ),
})
const input = (officers: AdventureFleetOfficer[], levels = [10], capacity = 77) => ({
  officers,
  targets: levels.map((targetLevel, i) => ({ skillId: `s${i}`, targetLevel })),
  capacity,
  lockedOfficerIds: [],
  excludedOfficerIds: [],
  currentOfficerIds: [],
})

describe('共用分批配隊搜索', () => {
  it.each([
    {
      name: '負數鎖定貢獻',
      data: {
        ...input(
          [makeOfficer('locked', [-1]), makeOfficer('a', [1]), makeOfficer('b', [1])],
          [1],
          3,
        ),
        lockedOfficerIds: ['locked'],
      },
      officerIds: ['a', 'b', 'locked'],
      beforeTargetLevels: { s0: 0 },
      targetProgress: [
        { skillId: 's0', targetLevel: 1, currentLevel: 1, difference: 0, reached: true },
      ],
    },
    {
      name: '負數候選貢獻',
      data: input(
        [makeOfficer('a', [-1, 1]), makeOfficer('b', [1, 0]), makeOfficer('c', [1, 0])],
        [1, 1],
        3,
      ),
      officerIds: ['a', 'b', 'c'],
      beforeTargetLevels: { s0: 0, s1: 0 },
      targetProgress: [
        { skillId: 's0', targetLevel: 1, currentLevel: 1, difference: 0, reached: true },
        { skillId: 's1', targetLevel: 1, currentLevel: 1, difference: 0, reached: true },
      ],
    },
  ])(
    '$name 回退前保留全部正向同類候選及舊版完整 Proposal',
    ({ data, officerIds, beforeTargetLevels, targetProgress }) => {
      // 以下完整結果已逐項對照修正 import 的原始舊版 Solver，測試不依賴診斷目錄。
      const expected = {
        source: 'adventure',
        shipId: null,
        baseStateFingerprint: null,
        officerIds,
        beforeTargetLevels,
        achievedTargetCount: targetProgress.length,
        allTargetsComplete: true,
        targetProgress,
        overageTotal: 0,
        constraints: [],
        canApply: true,
      }
      expect(adventure.solveAdventureTargets(data)).toEqual(expected)
      const calculation = adventure.createAdventureTargetCalculation(data)
      let step = calculation.next()
      while (!step.done) step = calculation.next()
      expect(step.value).toEqual(expected)
    },
  )

  it('戰鬥與冒險均提供可中斷的增量入口', () => {
    expect(battle.createBattleTargetCalculation).toBeTypeOf('function')
    expect(adventure.createAdventureTargetCalculation).toBeTypeOf('function')
  })

  it('保留足量相同貢獻者、真實溢出和 ID 次序，完整結果與同步入口相同', () => {
    const data = input(
      Array.from({ length: 40 }, (_, i) => makeOfficer(`p${String(i).padStart(2, '0')}`, [3])),
    )
    const calculation = adventure.createAdventureTargetCalculation(data)
    const progress = []
    let step = calculation.next()
    while (!step.done) {
      progress.push(step.value)
      step = calculation.next()
    }
    expect(step.value).toEqual(adventure.solveAdventureTargets(data))
    expect(step.value.officerIds).toEqual(['p00', 'p01', 'p02', 'p03'])
    expect(step.value.overageTotal).toBe(2)
    expect(step.value.targetProgress[0].currentLevel).toBe(12)
    expect(progress[0].phase).toBe('preparing')
    expect(progress[progress.length - 1]?.phase).toBe('finalizing')
    expect(progress.some((p) => p.phase === 'searching' && p.processedCandidates > 0)).toBe(true)
    for (const p of progress) {
      expect(p.processedCandidates).toBeLessThanOrEqual(p.totalCandidates)
      expect(p.candidateFraction).toBeGreaterThanOrEqual(0)
      expect(p.candidateFraction).toBeLessThanOrEqual(1)
    }
  })

  it('單一候選內的大狀態快照可分批中斷，並保持候選處理計數單調', () => {
    const data = input(
      Array.from({ length: 50 }, (_, i) =>
        makeOfficer(
          `p${String(i).padStart(2, '0')}`,
          Array.from({ length: 5 }, (_, j) => (i % 5 === j ? 1 : 0)),
        ),
      ),
      [10, 10, 10, 10, 10],
    )
    const calculation = adventure.createAdventureTargetCalculation(data)
    let previous = -1
    let partial = false
    for (const progress of calculation) {
      expect(progress.processedCandidates).toBeGreaterThanOrEqual(previous)
      if (
        progress.phase === 'searching' &&
        progress.candidateFraction > 0 &&
        progress.candidateFraction < 1
      )
        partial = true
      previous = progress.processedCandidates
      if (partial) break
    }
    expect(partial).toBe(true)
  })

  it('特殊前綴和標點維持舊版排序，鎖定者不被同類壓縮移除', () => {
    const data = {
      ...input([makeOfficer('a', [1]), makeOfficer('a!', [1]), makeOfficer('z', [0])], [1]),
      lockedOfficerIds: ['z'],
    }
    expect(adventure.solveAdventureTargets(data).officerIds).toEqual(['a!', 'z'])
  })

  it('真實五目標冒險在預算內完成，完整 Proposal 與分批計算一致', () => {
    const data = {
      ...input(deriveAdventureOfficers(catalog, getAdventureSkillIdSet(skills))),
      targets: [
        'skill_skill201981',
        'skill_skill202001',
        'skill_skillT0091',
        'skill_skillT0096',
        'skill_skill200921',
      ].map((skillId) => ({ skillId, targetLevel: 10 })),
    }
    const start = performance.now()
    const result = adventure.solveAdventureTargets(data)
    // 正式獨立基準目標為兩秒；測試並行環境保留額外負載容忍，仍能攔截原版約四十秒回歸。
    expect(performance.now() - start).toBeLessThan(5000)
    const calculation = adventure.createAdventureTargetCalculation(data)
    let step = calculation.next()
    let batches = 0
    while (!step.done) {
      if (step.value.phase === 'checking') batches++
      step = calculation.next()
    }
    expect(step.value).toEqual(result)
    // 此組五項均有足夠人選與船位，無須在後續維度反覆搜尋已無可能的分支。
    expect(batches).toBeLessThan(2000)
    // 奇里亞科同時提供海盜狩獵、誠實的探險家和 Lv.2 探索基礎。
    expect(result.officerIds).toHaveLength(31)
    // 同一組五目標可由 31 位冒險航海士達成，有限搜尋也不能保留可直接替換的戰鬥人員。
    const selected = data.officers.filter((o) => result.officerIds.includes(o.id))
    expect(selected.filter((o) => o.zone === 'adventure')).toHaveLength(31)
    expect(result.limited).toBe(true)
    expect(result.officerIds).toContain('officer_wo_offline_cyriacus_ancona')
    const previous = adventure.solveAdventureTargets({
      ...data,
      excludedOfficerIds: [
        'officer_wo_offline_cyriacus_ancona',
        'officer_wo_offline_marietta',
        'officer_wo_offline_vivian',
      ],
    })
    expect(previous.officerIds).toHaveLength(33)
    expect(previous.overageTotal).toBe(0)
    expect(previous.targetProgress.map((p) => p.currentLevel)).toEqual([10, 10, 10, 10, 10])
    expect(result.targetProgress.map((p) => p.currentLevel)).toEqual([10, 10, 10, 10, 10])
    expect(result.overageTotal).toBe(0)
    expect(result.constraints).toEqual([])
  }, 15000)

  it('真實五目標戰鬥完整 Proposal 與分批計算一致並保持容量', () => {
    const data = {
      officers: fleetOfficers,
      targets: [
        'skill_skill210346',
        'skill_skill500886',
        'skill_skill500936',
        'skill_skill501046',
        'skill_skill501066',
      ].map((skillId) => ({ skillId, targetLevel: 10 })),
      lockedOfficerIds: [],
      excludedOfficerIds: [],
      occupiedByOtherShips: [],
      currentOfficerIds: [],
      capacity: 11,
    }
    const start = performance.now()
    const result = battle.solveBattleTargets(data)
    expect(performance.now() - start).toBeLessThan(3000)
    const calculation = battle.createBattleTargetCalculation(data)
    let step = calculation.next()
    while (!step.done) step = calculation.next()
    expect(step.value).toEqual(result)
    expect(result.officerIds).toHaveLength(11)
    expect(result.targetProgress.map((p) => p.currentLevel)).toEqual([10, 10, 0, 0, 10])
    expect(result.overageTotal).toBe(0)
  }, 10000)

  it('真實名冊在未全部達標時保留溢出較少的雙人方案', () => {
    const allowed = new Set(['officer_chast089', 'officer_chast099', 'officer_chasab001'])
    const result = battle.solveBattleTargets({
      officers: fleetOfficers,
      targets: ['skill_skill400581', 'skill_skill500436', 'skill_skillT0208'].map((skillId) => ({
        skillId,
        targetLevel: 1,
      })),
      lockedOfficerIds: [],
      occupiedByOtherShips: [],
      currentOfficerIds: [],
      capacity: 11,
      excludedOfficerIds: fleetOfficers
        .filter((officer) => !allowed.has(officer.id))
        .map((o) => o.id),
    })
    expect(result.officerIds).toEqual(['officer_chasab001', 'officer_chast099'])
    expect(result.targetProgress.map((p) => p.currentLevel)).toEqual([1, 1, 0])
    expect(result.overageTotal).toBe(0)
  })

  it.each(['a', 'a.'])('未達標或未來可達標的同一向量與全子集枚舉一致（%s）', (first) => {
    const officers = [
      makeOfficer(first, [2, 1, 0]),
      makeOfficer('b', [1, 0, 0]),
      makeOfficer('c', [0, 1, 0]),
      makeOfficer('d', [0, 0, 1]),
    ]
    for (const levels of [
      [1, 1, 2],
      [1, 1, 1],
      [2, 1, 2],
      [1, 2, 2],
    ]) {
      for (const capacity of [1, 2, 3, 4]) {
        const choices = Array.from({ length: 2 ** officers.length }, (_, mask) => {
          const members = officers.filter((_, i) => mask & (1 << i))
          const totals = levels.map((_, i) =>
            members.reduce(
              (sum, o) => sum + (o.adventureSkills.find((s) => s.skillId === 's' + i)?.level ?? 0),
              0,
            ),
          )
          const achieved = levels.filter((level, i) => totals[i] >= level).length
          const ids = members.map((o) => o.id).sort()
          return {
            ids,
            rank: [
              -achieved,
              levels.reduce((n, v, i) => n + Math.max(v - totals[i], 0), 0),
              ids.length,
              -totals.reduce((sum, n) => sum + Math.min(10, n), 0),
              totals.reduce((sum, n) => sum + Math.max(n - 10, 0), 0),
            ],
          }
        }).filter((choice) => choice.ids.length <= capacity)
        choices.sort((a, b) => {
          for (let i = 0; i < a.rank.length; i++)
            if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i]
          return a.ids.join(',') < b.ids.join(',') ? -1 : 1
        })
        expect(
          adventure.solveAdventureTargets(input(officers, levels, capacity)).officerIds,
        ).toEqual(choices[0].ids)
      }
    }
  })

  it('少量獨立全子集枚舉確認達標後人數、有效等級與 ID 的順序', () => {
    const officers = [
      makeOfficer('a', [2, 0]),
      makeOfficer('b', [0, 2]),
      makeOfficer('c', [1, 1]),
      makeOfficer('d', [3, 3]),
      makeOfficer('e', [2, 2]),
    ]
    for (const levels of [
      [2, 2],
      [3, 3],
      [4, 4],
    ]) {
      const selections = []
      for (let mask = 0; mask < 2 ** officers.length; mask++) {
        const selected = officers.filter((_, i) => (mask & (1 << i)) !== 0)
        if (selected.length > 3) continue
        const totals = [0, 0]
        for (const o of selected)
          for (const s of o.adventureSkills) totals[Number(s.skillId.slice(1))] += s.level
        if (totals.some((v, i) => v < levels[i])) continue
        selections.push({
          ids: selected.map((o) => o.id),
          overage: totals.reduce((n, v, i) => n + v - levels[i], 0),
          totals,
        })
      }
      selections.sort(
        (a, b) =>
          a.ids.length - b.ids.length ||
          b.totals.reduce((s, n) => s + Math.min(10, n), 0) -
            a.totals.reduce((s, n) => s + Math.min(10, n), 0) ||
          (a.ids.join(',') < b.ids.join(',') ? -1 : 1),
      )
      const result = adventure.solveAdventureTargets(input(officers, levels, 3))
      expect(result.officerIds).toEqual(selections[0].ids)
      expect(result.overageTotal).toBe(selections[0].overage)
      expect(result.targetProgress.map((p) => p.currentLevel)).toEqual(selections[0].totals)
    }
  })
})

describe('冒險合法原隊保底及精簡', () => {
  const fixture = require('./adventure-ranking-cases.json') as {
    targets: string[]
    full: string[]
    compact: string[]
  }
  const roster = deriveAdventureOfficers(catalog, getAdventureSkillIdSet(skills))
  const scenario = (ids: string[], n: number, lv: number) => ({
    ...input(roster),
    currentOfficerIds: ids,
    targets: fixture.targets.slice(0, n).map((skillId) => ({ skillId, targetLevel: lv })),
  })
  it('28 項 Lv.8 原陣容的 17 項達標不可退步', () => {
    const data = scenario(fixture.full, 28, 8)
    const p = adventure.solveAdventureTargets(data)
    expect(Object.values(p.beforeTargetLevels).filter((v) => v >= 8)).toHaveLength(17)
    expect(p.achievedTargetCount).toBeGreaterThanOrEqual(17)
    if (p.achievedTargetCount === 17)
      expect(p.targetProgress.reduce((n, t) => n + t.difference, 0)).toBeLessThanOrEqual(52)
  })
  it('20 項全達標不再增加第 49 人，且無可直接移除的冗員', () => {
    const p = adventure.solveAdventureTargets(scenario(fixture.compact, 20, 5))
    expect(p.achievedTargetCount).toBe(20)
    expect(p.officerIds.length).toBeLessThanOrEqual(48)
    for (const id of p.officerIds) {
      const o = roster.find((x) => x.id === id)!
      expect(
        p.targetProgress.some(
          (t) =>
            t.currentLevel - (o.adventureSkills.find((s) => s.skillId === t.skillId)?.level ?? 0) <
            5,
        ),
      ).toBe(true)
    }
  })
  it('候選比較與換人必須在整理之前完成', () => {
    const task = adventure.createAdventureTargetCalculation(scenario(fixture.compact, 20, 5))
    const phases = Array.from(task, (p) => String(p.phase))
    expect(phases).toContain('optimizing')
    expect(phases.indexOf('finalizing')).toBe(phases.length - 1)
  })
})
