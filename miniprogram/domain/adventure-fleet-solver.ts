import {
  calculateFleetSelection,
  finishFleetCalculation,
  reviewProgress,
  seatProgress,
} from './fleet-solver-core'
import type { FleetCalculation } from './fleet-solver-core'
import { getOfficerZone, type AdventureFleetOfficer } from './adventure-fleet'
import type {
  FleetProposal,
  FleetProposalConstraint,
  FleetProposalTargetProgress,
} from '../contracts/fleet-proposal'
import { createFleetProposal } from './fleet-proposal'

// ── 类型 ──

export interface AdventureAutoTargetInput {
  skillId: string
  targetLevel: number
}

export interface AdventureAutoSolveInput {
  officers: readonly AdventureFleetOfficer[]
  targets: readonly AdventureAutoTargetInput[]
  lockedOfficerIds: readonly string[]
  excludedOfficerIds: readonly string[]
  currentOfficerIds: readonly string[]
  capacity: number
  shipId?: string | null
  baseStateFingerprint?: string | null
}

export type AdventureAutoTargetProgress = FleetProposalTargetProgress

export type AdventureAutoSolveResult = FleetProposal & {
  source: 'adventure'
  targetProgress: readonly AdventureAutoTargetProgress[]
}

// ── 内部类型 ──

interface ScoredSelection {
  limited?: boolean
  officerIds: string[]
  totals: Record<string, number>
  achievedTargetCount: number
  allTargetsComplete: boolean
  overageTotal: number
  remainingDeficitTotal: number
  completionScore: number
}

interface TargetScores {
  achievedTargetCount: number
  allTargetsComplete: boolean
  overageTotal: number
  remainingDeficitTotal: number
  completionScore: number
}

const sortedIds = (ids: readonly string[]): string[] => [...ids].sort()

const addContribution = (
  totals: Readonly<Record<string, number>>,
  contributions: Readonly<Record<string, number>>,
): Record<string, number> => {
  const next = { ...totals }
  for (const [skillId, level] of Object.entries(contributions)) {
    next[skillId] = (next[skillId] ?? 0) + level
  }
  return next
}

const candidateContributions = (
  officer: AdventureFleetOfficer,
  targetIds: ReadonlySet<string>,
): Record<string, number> => {
  const result: Record<string, number> = {}
  for (const relation of officer.adventureSkills) {
    if (!targetIds.has(relation.skillId)) continue
    result[relation.skillId] = (result[relation.skillId] ?? 0) + relation.level
  }
  return result
}

const scoreTotals = (
  totals: Readonly<Record<string, number>>,
  targets: readonly AdventureAutoTargetInput[],
): TargetScores => {
  const achievedTargetCount = targets.reduce(
    (count, target) => count + ((totals[target.skillId] ?? 0) >= target.targetLevel ? 1 : 0),
    0,
  )
  const allTargetsComplete = achievedTargetCount === targets.length
  const overageTotal = targets.reduce(
    (sum, target) => sum + Math.max((totals[target.skillId] ?? 0) - target.targetLevel, 0),
    0,
  )
  const remainingDeficitTotal = targets.reduce(
    (sum, target) => sum + Math.max(target.targetLevel - (totals[target.skillId] ?? 0), 0),
    0,
  )
  const completionScore = targets.reduce(
    (sum, target) =>
      sum + Math.min(totals[target.skillId] ?? 0, target.targetLevel) / target.targetLevel,
    0,
  )
  return {
    achievedTargetCount,
    allTargetsComplete,
    overageTotal,
    remainingDeficitTotal,
    completionScore,
  }
}

const scoreSelection = (
  officerIds: readonly string[],
  totals: Readonly<Record<string, number>>,
  targets: readonly AdventureAutoTargetInput[],
): ScoredSelection => ({
  officerIds: sortedIds(officerIds),
  totals: { ...totals },
  ...scoreTotals(totals, targets),
})

const buildProgress = (
  selection: ScoredSelection,
  targets: readonly AdventureAutoTargetInput[],
): AdventureAutoTargetProgress[] =>
  targets.map((target) => {
    const currentLevel = selection.totals[target.skillId] ?? 0
    return {
      skillId: target.skillId,
      targetLevel: target.targetLevel,
      currentLevel,
      difference: Math.max(target.targetLevel - currentLevel, 0),
      reached: currentLevel >= target.targetLevel,
    }
  })

const buildResult = (
  selection: ScoredSelection,
  targets: readonly AdventureAutoTargetInput[],
  input: AdventureAutoSolveInput,
  beforeTargetLevels: Readonly<Record<string, number>>,
  constraints: readonly FleetProposalConstraint[],
  canApply: boolean,
): AdventureAutoSolveResult =>
  createFleetProposal({
    source: 'adventure',
    shipId: input.shipId ?? null,
    baseStateFingerprint: input.baseStateFingerprint ?? null,
    officerIds: selection.officerIds,
    beforeTargetLevels,
    ...(selection.limited && { limited: true }),
    achievedTargetCount: selection.achievedTargetCount,
    allTargetsComplete: selection.allTargetsComplete,
    targetProgress: buildProgress(selection, targets),
    overageTotal: selection.overageTotal,
    constraints,
    canApply,
  }) as AdventureAutoSolveResult

// ── 状态空间 DP ──

const validateTargets = (
  targets: readonly AdventureAutoTargetInput[],
): AdventureAutoTargetInput[] => {
  const configured = targets.filter((target) => target.skillId.trim() !== '')
  if (configured.some((target) => target.targetLevel < 0 || target.targetLevel > 10)) {
    throw new Error('target-level')
  }
  if (new Set(configured.map((target) => target.skillId)).size !== configured.length) {
    throw new Error('duplicate-target')
  }
  return configured.filter((target) => target.targetLevel > 0).map((target) => ({ ...target }))
}

const beforeLevelsFor = (
  input: AdventureAutoSolveInput,
  targets: readonly AdventureAutoTargetInput[],
  byId: ReadonlyMap<string, AdventureFleetOfficer>,
): Record<string, number> => {
  const targetIds = new Set(targets.map((target) => target.skillId))
  const totals = input.currentOfficerIds.reduce<Record<string, number>>((result, officerId) => {
    const officer = byId.get(officerId)
    if (!officer) return result
    const contributions: Record<string, number> = {}
    for (const relation of officer.adventureSkills) {
      if (targetIds.has(relation.skillId)) {
        contributions[relation.skillId] = (contributions[relation.skillId] ?? 0) + relation.level
      }
    }
    for (const [skillId, level] of Object.entries(contributions)) {
      result[skillId] = (result[skillId] ?? 0) + level
    }
    return result
  }, {})
  return Object.fromEntries(targets.map((target) => [target.skillId, totals[target.skillId] ?? 0]))
}

const buildConstraints = (
  selection: ScoredSelection,
  candidateCount: number,
  lockedCount: number,
  capacity: number,
  hasLockedConflict: boolean,
  canTrim = false,
): { constraints: FleetProposalConstraint[]; canApply: boolean } => {
  const constraints: FleetProposalConstraint[] = []
  const hasUnmetTarget = !selection.allTargetsComplete

  if (hasLockedConflict) {
    constraints.push({
      code: 'locked-conflict',
      severity: 'error',
      message: '鎖定航海士資料與目前候選或排除約束衝突，無法安全套用。',
    })
  }
  if (lockedCount > capacity) {
    constraints.push({
      code: 'capacity-limit',
      severity: 'error',
      message: `鎖定航海士 ${lockedCount} 人超過全艦隊容量 ${capacity} 人。`,
    })
  }
  if (hasUnmetTarget) {
    constraints.push({
      code: candidateCount === 0 ? 'no-candidate' : 'unmet-target',
      severity: candidateCount === 0 && !canTrim ? 'error' : 'warning',
      message: canTrim
        ? '僅精簡未鎖定成員，部分目標仍未達成。'
        : candidateCount === 0
          ? '沒有符合目前目標的可用航海士。'
          : '部分目標仍未達成，請檢查目標差異與候選名單。',
    })
    if (selection.officerIds.length >= capacity && capacity >= 0) {
      constraints.push({
        code: 'capacity-limit',
        severity: 'warning',
        message: `方案已使用全艦隊容量上限 ${capacity} 人。`,
      })
    }
  }

  const cannotImprove = hasUnmetTarget && selection.officerIds.length === lockedCount && !canTrim
  const canApply = !hasLockedConflict && lockedCount <= capacity && !cannotImprove
  return { constraints, canApply }
}

interface Plan {
  order: string
  key: string
  ids: string[]
  levels: number[]
  achieved: number
  deficit: number
  adventurers: number
  combat: number
  targetLevels: number
  passiveLevels: number
  overflow: number
  retained: number
}

const comparePlans = (a: Plan, b: Plan) =>
  b.achieved - a.achieved ||
  a.deficit - b.deficit ||
  a.ids.length - b.ids.length ||
  b.adventurers - a.adventurers ||
  b.combat - a.combat ||
  b.targetLevels - a.targetLevels ||
  b.passiveLevels - a.passiveLevels ||
  a.overflow - b.overflow ||
  b.retained - a.retained ||
  (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)

type Candidate = { officer: AdventureFleetOfficer; contributions: Record<string, number> }

interface AdventureSearch {
  targets: AdventureAutoTargetInput[]
  current: ReadonlySet<string>
  lockedIds: string[]
  lockedTotals: Record<string, number>
  candidates: Candidate[]
  capacity: number
  byId: ReadonlyMap<string, AdventureFleetOfficer>
}

/** 各船共用技能上限。目標、類型或額外被動不同的候選，不能只按目標貢獻提前合併。 */
function* rankAdventure({
  targets,
  current,
  lockedIds,
  lockedTotals,
  candidates,
  capacity,
  byId,
}: AdventureSearch): FleetCalculation<ScoredSelection> {
  const indexes = new Map(targets.map((t, i) => [t.skillId, i]))
  const prepare = (officer: AdventureFleetOfficer) => ({
    officer,
    zone: getOfficerZone(officer.typeId),
    skills: officer.adventureSkills.map(({ skillId, level }) => {
      if (!indexes.has(skillId)) indexes.set(skillId, indexes.size)
      return { index: indexes.get(skillId)!, level }
    }),
  })
  const locked = lockedIds.flatMap((id) => {
    const o = byId.get(id)
    return o ? [prepare(o)] : []
  })
  const options = candidates.map((c) => prepare(c.officer))
  // 正常 ID 按固定候選順序追加，省去狀態排序時反覆拼接長字串。特殊標點沿用原 ID 比較。
  const standardIds = [...locked, ...options].every((o) => /^[a-zA-Z0-9_-]+$/.test(o.officer.id))
  const start: Plan = {
    order: '',
    key: String.fromCharCode(...Array(indexes.size).fill(0)),
    ids: [],
    levels: Array(indexes.size).fill(0),
    achieved: 0,
    deficit: targets.reduce((n, t) => n + t.targetLevel, 0),
    adventurers: 0,
    combat: 0,
    targetLevels: 0,
    passiveLevels: 0,
    overflow: 0,
    retained: 0,
  }
  const add = (state: Plan, { officer, skills, zone }: ReturnType<typeof prepare>): Plan => {
    const next = { ...state, levels: state.levels.slice(), ids: [...state.ids, officer.id] }
    next.adventurers += Number(zone === 'adventure')
    next.combat += Number(zone === 'combat')
    next.retained += Number(current.has(officer.id))
    for (const { index, level } of skills) {
      const before = next.levels[index]
      const gain = Math.min(10 - before, level)
      next.levels[index] += gain
      next.passiveLevels += gain
      next.overflow += level - gain
      if (index >= targets.length) continue
      next.targetLevels += gain
      const gap = targets[index].targetLevel - before
      if (gap > 0) {
        next.deficit -= Math.min(gap, gain)
        if (gain >= gap) next.achieved++
      }
    }
    next.order = standardIds ? state.order + officer.id + ',' : sortedIds(next.ids).join(',')
    next.key = String.fromCharCode(...next.levels)
    return next
  }
  const seed = locked.reduce(add, start)
  // 非標準的負數或小數資料沿用原有通用搜尋，避免截斷後失去負貢獻。
  if (
    [...locked, ...options].some((o) =>
      o.skills.some((s) => !Number.isInteger(s.level) || s.level < 0),
    ) ||
    targets.some((t) => !Number.isInteger(t.targetLevel))
  )
    return yield* calculateFleetSelection(lockedIds, lockedTotals, candidates, targets, capacity)

  const size = options.length
  const progress = (done: number, fraction = 0) => ({
    phase: 'searching' as const,
    processedCandidates: done,
    totalCandidates: size,
    candidateFraction: fraction,
  })
  yield progress(0)
  let states = [seed]
  let limited = false
  const width = Math.max(640, Math.min(8192, Math.floor(85000 / Math.max(1, size))))
  for (const [i, option] of options.entries()) {
    const next = new Map<string, Plan>()
    for (const state of states) next.set(state.key, state)
    for (let j = 0; j < states.length; j++) {
      const state = states[j]
      if (
        state.ids.length < capacity &&
        option.skills.some(
          (s) => s.index < targets.length && state.levels[s.index] < targets[s.index].targetLevel,
        )
      ) {
        const plan = add(state, option)
        const k = plan.key
        const other = next.get(k)
        if (!other || comparePlans(plan, other) < 0) next.set(k, plan)
      }
      if ((j + 1) % 128 === 0) yield progress(i, (j + 1) / states.length)
    }
    states = [...next.values()]
    if (states.length > width) {
      limited = true
      states.sort(comparePlans)
      states.length = width
    }
    yield progress(i + 1)
  }

  let best = states.reduce((a, b) => (comparePlans(a, b) <= 0 ? a : b), seed)
  // 與鎖定集合相加的只會是通過持有、排除及目標篩選的候選。
  // 沒有目標貢獻的非鎖定者移除後不影響達標或缺口，且必定更省人。
  const fromIds = (ids: ReadonlySet<string>) =>
    options.filter((o) => ids.has(o.officer.id)).reduce(add, seed)
  const incumbent = fromIds(current)
  if (incumbent.ids.length <= capacity && comparePlans(incumbent, best) < 0) best = incumbent
  if (limited) {
    // 未裁剪的完整搜尋已含所有可能勝出的組合。裁剪時另取舊版結果，以新排序重評。
    const baseline = calculateFleetSelection(lockedIds, lockedTotals, candidates, targets, capacity)
    let step = baseline.next()
    while (!step.done) {
      const p = step.value
      yield reviewProgress(
        size,
        p.phase === 'searching'
          ? '複核原演算法 · ' + p.processedCandidates + ' / ' + p.totalCandidates + ' 名候選'
          : '比較備選方案',
      )
      step = baseline.next()
    }
    const alternative = fromIds(new Set(step.value.officerIds))
    if (comparePlans(alternative, best) < 0) best = alternative
    // 每次只接受嚴格改善。替換可能令前一席變得多餘，須重掃直到整輪無改善。
    const fixed = new Set(lockedIds)
    const normalize = (plan: Plan) => {
      plan.order = sortedIds(plan.ids).join(',')
      return plan
    }
    normalize(best)
    for (let round = 1; ; round++) {
      const before = best
      const seats = best.ids.filter((id) => !fixed.has(id))
      // 空位亦須嘗試補缺；用同一分數比較可避免無效填員。
      const choices: (string | null)[] = [...seats, null]
      for (const [index, id] of choices.entries()) {
        const members = new Set(best.ids)
        if (id !== null) members.delete(id)
        const base = id === null ? best : normalize(fromIds(members))
        if (comparePlans(base, best) < 0) best = base
        const status = seatProgress(size, round, index, choices.length)
        yield status
        if (base.ids.length >= capacity) continue
        for (const [i, option] of options.entries()) {
          if (i && i % 64 === 0) yield status
          if (members.has(option.officer.id) || option.officer.id === id) continue
          const trial = normalize(add(base, option))
          if (comparePlans(trial, best) < 0) best = trial
        }
      }
      if (best === before) break
    }
  }
  yield { ...progress(size), phase: 'finalizing' }
  const totals = { ...lockedTotals }
  const selected = new Set(best.ids)
  for (const candidate of candidates) {
    if (!selected.has(candidate.officer.id)) continue
    for (const [id, level] of Object.entries(candidate.contributions))
      totals[id] = (totals[id] ?? 0) + level
  }
  return { ...scoreSelection(best.ids, totals, targets), limited }
}

// ── 主入口 ──

export function* createAdventureTargetCalculation(
  input: AdventureAutoSolveInput,
): FleetCalculation<AdventureAutoSolveResult> {
  yield { phase: 'preparing', processedCandidates: 0, totalCandidates: 0, candidateFraction: 0 }
  const targets = validateTargets(input.targets)
  if (targets.length === 0) {
    return buildResult(
      {
        officerIds: [],
        totals: {},
        achievedTargetCount: 0,
        allTargetsComplete: false,
        overageTotal: 0,
        remainingDeficitTotal: 0,
        completionScore: 0,
      },
      [],
      input,
      {},
      [{ code: 'no-target', severity: 'error', message: '沒有可計算的配隊目標。' }],
      false,
    )
  }

  const targetIds = new Set(targets.map((target) => target.skillId))
  const byId = new Map(input.officers.map((officer) => [officer.id, officer]))
  const excluded = new Set(input.excludedOfficerIds)
  const lockedIds = sortedIds([...new Set(input.lockedOfficerIds)])
  const lockedSet = new Set(lockedIds)
  const lockedConflictIds = lockedIds.filter((id) => !byId.has(id) || excluded.has(id))
  const lockedTotals = lockedIds.reduce<Record<string, number>>((totals, officerId) => {
    const officer = byId.get(officerId)
    if (!officer) return totals
    return addContribution(totals, candidateContributions(officer, targetIds))
  }, {})

  const candidates = [...byId.values()]
    .filter((officer) => !lockedSet.has(officer.id) && !excluded.has(officer.id))
    .map((officer) => ({ officer, contributions: candidateContributions(officer, targetIds) }))
    .filter((candidate) => Object.keys(candidate.contributions).length > 0)
    .sort((a, b) => (a.officer.id < b.officer.id ? -1 : a.officer.id > b.officer.id ? 1 : 0))

  const capacity = Math.max(0, input.capacity)
  const beforeTargetLevels = beforeLevelsFor(input, targets, byId)
  if (lockedIds.length > capacity) {
    const safeLockedIds = lockedIds.slice(0, capacity)
    const safeLockedTotals = safeLockedIds.reduce<Record<string, number>>((totals, officerId) => {
      const officer = byId.get(officerId)
      if (!officer) return totals
      return addContribution(totals, candidateContributions(officer, targetIds))
    }, {})
    const overflowSelection = scoreSelection(safeLockedIds, safeLockedTotals, targets)
    const constraintResult = buildConstraints(
      overflowSelection,
      candidates.length,
      lockedIds.length,
      capacity,
      lockedConflictIds.length > 0,
    )
    return buildResult(
      overflowSelection,
      targets,
      input,
      beforeTargetLevels,
      constraintResult.constraints,
      false,
    )
  }

  const current = new Set(input.currentOfficerIds)
  const selection = yield* rankAdventure({
    current,
    targets,
    lockedIds,
    lockedTotals,
    candidates,
    capacity,
    byId,
  })
  // 無人可補時仍可精簡無效席位。空方案、鎖定衝突、目標退步及無變化均不開放此例外。
  const canTrim =
    lockedIds.length > 0 &&
    selection.officerIds.length === lockedIds.length &&
    lockedConflictIds.length === 0 &&
    lockedIds.every((id) => current.has(id)) &&
    current.size > lockedIds.length &&
    targets.every(
      ({ skillId, targetLevel }) =>
        (selection.totals[skillId] ?? 0) >= Math.min(beforeTargetLevels[skillId] ?? 0, targetLevel),
    )
  const constraintResult = buildConstraints(
    selection,
    candidates.length,
    lockedIds.length,
    capacity,
    lockedConflictIds.length > 0,
    canTrim,
  )
  return buildResult(
    selection,
    targets,
    input,
    beforeTargetLevels,
    constraintResult.constraints,
    constraintResult.canApply,
  )
}

export const solveAdventureTargets = (input: AdventureAutoSolveInput): AdventureAutoSolveResult =>
  finishFleetCalculation(createAdventureTargetCalculation(input))
