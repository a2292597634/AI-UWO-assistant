import {
  SHIP_OFFICER_CAPACITY,
  type FleetState,
  type FleetTransitionResult,
} from '../../contracts/battle-fleet'
import type { RuntimeFleetOfficer } from '../../contracts/runtime-data'
import type { FleetProposal, FleetProposalConstraint } from '../../contracts/fleet-proposal'
import {
  getBattleOptimizationTargets,
  isBattleFleetSkill,
  updateShipTargets,
} from '../../domain/battle-fleet'
import {
  cloneFleetState,
  createFleetProposal,
  fleetStateFingerprint,
} from '../../domain/fleet-proposal'
import type { FleetCalculation } from '../../domain/fleet-solver-core'

export interface BattleBatchInput {
  fleet: FleetState
  officers: readonly RuntimeFleetOfficer[]
  omittedShipIds: readonly string[]
  unownedOfficerIds: readonly string[]
}

export interface BattleBatchProposal {
  readonly ships: readonly FleetProposal[]
  readonly fingerprint: string
  readonly canApply: boolean
  readonly limited: boolean
}

const participating = ({ fleet, omittedShipIds }: BattleBatchInput) =>
  fleet.ships.filter(
    (ship) =>
      !omittedShipIds.includes(ship.id) && getBattleOptimizationTargets(ship.targets).length > 0,
  )

const fingerprint = (input: BattleBatchInput) =>
  JSON.stringify([
    fleetStateFingerprint(input.fleet),
    input.omittedShipIds,
    input.unownedOfficerIds,
  ])

export const copyBattleTargets = (
  fleet: FleetState,
  from: string,
  to: readonly string[],
): FleetTransitionResult => {
  const source = fleet.ships.find((ship) => ship.id === from)
  if (!source || !to.length || to.includes(from)) return { state: fleet, error: 'unknown-ship' }
  const targets = source.targets.filter((t) => t.skillId !== null)
  if (!targets.length) return { state: fleet, error: 'target-not-found' }
  let state = fleet
  for (const id of to) {
    const result = updateShipTargets(
      state,
      id,
      targets.map((target, i) => ({ ...target, id: id + '-target-' + (i + 1) })),
    )
    if (result.error) return { state: fleet, error: result.error }
    state = result.state
  }
  return { state }
}

/** 先驗證完整結果，再一次換入所有參算船，允許互換而不經過重複上陣的中間狀態。 */
export const applyBattleBatch = (
  input: BattleBatchInput,
  proposal: BattleBatchProposal,
): FleetTransitionResult => {
  const { fleet } = input
  const invalid: FleetTransitionResult = { state: fleet, error: 'invalid-recommendation' }
  const ships = participating(input)
  if (
    !proposal.canApply ||
    !ships.length ||
    proposal.fingerprint !== fingerprint(input) ||
    proposal.ships.length !== ships.length
  )
    return invalid
  const available = new Set(input.officers.map((o) => o.id))
  const blocked = new Set([
    ...fleet.bannedOfficerIds,
    ...input.unownedOfficerIds,
    ...fleet.ships.filter((ship) => !ships.includes(ship)).flatMap((ship) => ship.officerIds),
  ])
  const next = cloneFleetState(fleet)
  for (const [index, ship] of ships.entries()) {
    const plan = proposal.ships[index]
    if (
      plan.source !== 'battle' ||
      plan.shipId !== ship.id ||
      !plan.canApply ||
      plan.officerIds.length > SHIP_OFFICER_CAPACITY ||
      ship.lockedOfficerIds.some((id) => !plan.officerIds.includes(id))
    )
      return invalid
    for (const id of plan.officerIds) {
      if (!available.has(id) || blocked.has(id) || ship.removedOfficerIds.includes(id))
        return invalid
      blocked.add(id)
    }
    const changed = next.ships.find((s) => s.id === ship.id)!
    changed.officerIds = [...plan.officerIds]
    changed.needsReview = false
  }
  return { state: next }
}

interface Placement {
  ship: number
  contributions: [number, number][]
  retained: boolean
}
interface Candidate {
  id: string
  placements: Placement[]
  strength: number
  potential: number
}
interface Team {
  ids: string[]
  gaps: number[]
  key: string
}
interface Assignment {
  teams: Team[]
  achieved: number
  deficit: number
  changes: number
}

const compare = (a: Assignment, b: Assignment) =>
  b.achieved - a.achieved || a.deficit - b.deficit || a.changes - b.changes

// 每艘船的目標數在一輪內固定，每個欄位只需表示 0–11；鍵由各船的人數、各項剩餘缺口組成。
const teamFor = (ids: string[], gaps: number[]): Team => ({
  ids,
  gaps,
  key: String.fromCharCode(ids.length, ...gaps),
})
const keyFor = (assignment: Assignment) => assignment.teams.map((team) => team.key).join('')

const assign = (state: Assignment, id: string, option: Placement): Assignment | null => {
  const current = state.teams[option.ship]
  if (current.ids.length >= SHIP_OFFICER_CAPACITY) return null
  const gaps = current.gaps.slice()
  let { achieved, deficit } = state
  for (const [i, level] of option.contributions) {
    const gain = Math.min(gaps[i], level)
    if (gain > 0) {
      gaps[i] -= gain
      deficit -= gain
      if (gaps[i] === 0) achieved++
    }
  }
  if (deficit === state.deficit && !option.retained) return null
  const teams = state.teams.slice()
  teams[option.ship] = teamFor([...current.ids, id], gaps)
  // 以全部非鎖定成員離船為共同基線，留任少一次移除，登船多一次新增。
  return { teams, achieved, deficit, changes: state.changes + (option.retained ? -1 : 1) }
}

interface Contributor {
  id: string
  option: Placement
  level: number
}

/** 裁剪可能讓尚缺一級的目標佔滿船位。另從鎖定名單出發，每輪跨船比較
 * 補齊一項所需的整組人選，以每個船位能達成的項數優先，同時計入其他技能。 */
function* searchByTarget(seed: Assignment, candidates: Candidate[]): FleetCalculation<Assignment> {
  const progress = {
    phase: 'finalizing' as const,
    processedCandidates: candidates.length,
    totalCandidates: candidates.length,
    candidateFraction: 0,
  }
  const groups = seed.teams.map((team) => team.gaps.map(() => [] as Contributor[]))
  for (const [index, candidate] of candidates.entries()) {
    for (const option of candidate.placements) {
      for (const [target, level] of option.contributions) {
        groups[option.ship][target].push({ id: candidate.id, option, level })
      }
    }
    if (index % 32 === 0) yield progress
  }
  for (const group of groups.flat()) {
    group.sort((a, b) => b.level - a.level || Number(b.option.retained) - Number(a.option.retained))
    yield progress
  }
  const used = new Set<string>()
  let current = seed
  while (current.deficit) {
    let best = current
    let bestTeam: string[] = []
    for (const [ship, team] of current.teams.entries()) {
      if (team.ids.length === SHIP_OFFICER_CAPACITY) continue
      for (const [target, gap] of team.gaps.entries()) {
        if (!gap) continue
        let trial = current
        const picked: string[] = []
        for (const member of groups[ship][target]) {
          if (used.has(member.id)) continue
          const next = assign(trial, member.id, member.option)
          if (!next) break
          trial = next
          picked.push(member.id)
          if (trial.teams[ship].gaps[target] === 0) {
            const gain = (trial.achieved - current.achieved) * bestTeam.length
            const previous = (best.achieved - current.achieved) * picked.length
            if (gain > previous || (gain === previous && compare(trial, best) < 0)) {
              best = trial
              bestTeam = picked
            }
            break
          }
        }
      }
      yield progress
    }
    if (!bestTeam.length) break
    for (const id of bestTeam) used.add(id)
    current = best
  }

  // 其餘船位仍可補缺口或保留原班成員，依每人的全局增益選擇去處。
  for (const [index, candidate] of candidates.entries()) {
    if (index % 32 === 0) yield progress
    if (used.has(candidate.id)) continue
    let best = current
    for (const option of candidate.placements) {
      const trial = assign(current, candidate.id, option)
      if (trial && compare(trial, best) < 0) best = trial
    }
    current = best
  }
  return current
}

/** 每位候選只能出現在一艘船。同鍵保留變動較少者；大組合限制每層寬度並標明非窮舉。 */
function* search(
  seed: Assignment,
  candidates: Candidate[],
): FleetCalculation<{ best: Assignment; limited: boolean }> {
  const totalCandidates = candidates.length
  const branches = candidates.reduce((n, c) => n + c.placements.length, 0)
  const width = Math.max(40, Math.min(1024, Math.floor(160000 / Math.max(1, branches))))
  let frontier = [seed],
    baseline = seed
  let limited = false
  for (const [index, candidate] of candidates.entries()) {
    const progress = {
      phase: 'searching' as const,
      processedCandidates: index,
      totalCandidates,
      candidateFraction: 0,
    }
    yield progress
    const next = new Map<string, Assignment>()
    const home = candidate.placements.find((p) => p.retained)
    if (home) baseline = assign(baseline, candidate.id, home) ?? baseline
    const keep = (state: Assignment) => {
      const key = keyFor(state)
      const other = next.get(key)
      if (!other || state.changes < other.changes) next.set(key, state)
    }
    for (let i = 0; i < frontier.length; i++) {
      const previous = frontier[i]
      keep(previous)
      for (const option of candidate.placements) {
        const assigned = assign(previous, candidate.id, option)
        if (assigned) keep(assigned)
      }
      if ((i + 1) % 64 === 0) yield { ...progress, candidateFraction: (i + 1) / frontier.length }
    }
    frontier = Array.from(next.values())
    if (frontier.length > width) {
      limited = true
      frontier.sort(compare)
      frontier.length = width
    }
  }
  yield {
    phase: 'finalizing',
    processedCandidates: totalCandidates,
    totalCandidates,
    candidateFraction: 0,
  }
  // 即使裁剪，也不會選到劣於保留原船全部合資格成員的方案。
  let best = frontier.reduce((a, b) => (compare(a, b) <= 0 ? a : b), baseline)
  if (limited && best.deficit > 0) {
    const alternative = yield* searchByTarget(seed, candidates)
    if (compare(alternative, best) < 0) best = alternative
  }
  return { best, limited }
}

export function* createBattleBatchCalculation(
  input: BattleBatchInput,
): FleetCalculation<BattleBatchProposal> {
  const preparing = {
    phase: 'preparing' as const,
    processedCandidates: 0,
    totalCandidates: 0,
    candidateFraction: 0,
  }
  yield preparing
  const { fleet, officers, unownedOfficerIds } = input
  const ships = participating(input)
  const targets = ships.map((s) => getBattleOptimizationTargets(s.targets))
  const blocked = new Set([
    ...fleet.bannedOfficerIds,
    ...unownedOfficerIds,
    ...fleet.ships.filter((s) => !ships.includes(s)).flatMap((s) => s.officerIds),
  ])
  const locked = new Set(ships.flatMap((s) => s.lockedOfficerIds))
  const skills = new Set(targets.flatMap((list) => list.map((t) => t.skillId)))
  const levels = new Map<string, Map<string, number>>()
  const candidates: Candidate[] = []
  const supply = targets.map((list) => list.map(() => 0))
  for (const [index, officer] of officers.entries()) {
    if (index % 64 === 0) yield preparing
    const { id } = officer
    if (levels.has(id)) continue
    const values = new Map<string, number>()
    for (const relation of officer.skills) {
      if (skills.has(relation.skillId) && isBattleFleetSkill(relation))
        values.set(relation.skillId, (values.get(relation.skillId) ?? 0) + relation.level)
    }
    levels.set(id, values)
    if (blocked.has(id) || locked.has(id)) continue
    const placements: Placement[] = []
    let strength = 0
    for (const [ship, current] of ships.entries()) {
      if (
        current.removedOfficerIds.includes(id) ||
        current.lockedOfficerIds.length >= SHIP_OFFICER_CAPACITY
      )
        continue
      const retained = current.officerIds.includes(id)
      if (!retained && !values.size) continue
      const contributions: [number, number][] = []
      let gain = 0
      targets[ship].forEach((t, i) => {
        const level = values.get(t.skillId) ?? 0
        if (level > 0) {
          contributions.push([i, level])
          supply[ship][i] += level
          gain += Math.min(level, t.targetLevel)
        }
      })
      if (retained || gain > 0) placements.push({ ship, contributions, retained })
      strength = Math.max(strength, gain)
    }
    if (placements.length) candidates.push({ id, placements, strength, potential: 0 })
  }
  const total = (ids: readonly string[], skill: string) =>
    ids.reduce((n, id) => n + (levels.get(id)?.get(skill) ?? 0), 0)
  const conflicts = ships.map((s) =>
    s.lockedOfficerIds.some(
      (id) =>
        !s.officerIds.includes(id) ||
        !levels.has(id) ||
        blocked.has(id) ||
        s.removedOfficerIds.includes(id),
    ),
  )
  const teams = ships.map((s, i) =>
    teamFor(
      [...s.lockedOfficerIds],
      targets[i].map((t) => Math.max(0, t.targetLevel - total(s.lockedOfficerIds, t.skillId))),
    ),
  )
  // 剪枝前優先探索有機會達標的選擇。若只依等級排序，無法達標的高等級人員
  // 可能先佔滿所有船位。此處只決定處理順序，方案仍按達標項、缺口、變動比較。
  for (const candidate of candidates) {
    for (const { ship, contributions } of candidate.placements) {
      let potential = 0
      for (const [i, level] of contributions) {
        const gap = teams[ship].gaps[i]
        if (gap > 0 && supply[ship][i] >= gap) potential += Math.min(1, level / gap)
      }
      candidate.potential = Math.max(candidate.potential, potential)
    }
  }
  candidates.sort(
    (a, b) =>
      b.potential - a.potential ||
      b.strength - a.strength ||
      a.placements.length - b.placements.length ||
      (a.id < b.id ? -1 : 1),
  )
  const gaps = teams.flatMap((t) => t.gaps)
  const initialDeficit = gaps.reduce((a, b) => a + b, 0)
  const { best, limited } = yield* search(
    {
      teams,
      achieved: gaps.filter((g) => !g).length,
      deficit: initialDeficit,
      changes: 0,
    },
    candidates,
  )
  const canApply =
    ships.length > 0 &&
    !conflicts.some(Boolean) &&
    (best.achieved > 0 || best.deficit < initialDeficit)
  const plans = ships.map((s, i) => {
    const selected = best.teams[i].ids
    const officerIds = [
      ...s.officerIds.filter((id) => selected.includes(id)),
      ...selected.filter((id) => !s.officerIds.includes(id)),
    ]
    const beforeTargetLevels = Object.fromEntries(
      targets[i].map((t) => [t.skillId, total(s.officerIds, t.skillId)]),
    )
    const targetProgress = targets[i].map((t) => {
      const currentLevel = total(officerIds, t.skillId)
      return {
        ...t,
        currentLevel,
        difference: Math.max(0, t.targetLevel - currentLevel),
        reached: currentLevel >= t.targetLevel,
      }
    })
    const achievedTargetCount = targetProgress.filter((t) => t.reached).length
    const allTargetsComplete = achievedTargetCount === targets[i].length
    const constraints: FleetProposalConstraint[] = []
    if (conflicts[i])
      constraints.push({
        code: 'locked-conflict',
        severity: 'error',
        message: '鎖定成員與可用名單衝突，請先檢查。',
      })
    if (!allTargetsComplete) {
      constraints.push({
        code: 'unmet-target',
        severity: 'warning',
        message: '部分目標未達成，請檢查可用人選與目標等級。',
      })
      if (officerIds.length === SHIP_OFFICER_CAPACITY)
        constraints.push({
          code: 'capacity-limit',
          severity: 'warning',
          message: '已達本船人數上限。',
        })
    }
    return createFleetProposal({
      source: 'battle',
      shipId: s.id,
      baseStateFingerprint: null,
      officerIds,
      beforeTargetLevels,
      targetProgress,
      achievedTargetCount,
      allTargetsComplete,
      overageTotal: targetProgress.reduce(
        (n, t) => n + Math.max(0, t.currentLevel - t.targetLevel),
        0,
      ),
      constraints,
      canApply,
    })
  })
  return Object.freeze({
    ships: Object.freeze(plans),
    fingerprint: fingerprint(input),
    canApply,
    limited,
  })
}
