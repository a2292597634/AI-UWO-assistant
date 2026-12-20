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
import { reviewProgress, seatProgress, type FleetCalculation } from '../../domain/fleet-solver-core'
import { getOfficerZone } from '../../domain/adventure-fleet'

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
  readonly summary: Readonly<BattleScore>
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
  combat: boolean
  effects: { index: number; level: number; target: boolean; passive: boolean }[]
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
  levels: number[]
  key: string
}
interface BattleScore {
  complete: number
  achieved: number
  deficit: number
  count: number
  combat: number
  targetLevels: number
  passiveLevels: number
  overflow: number
  changes: number
}
interface Assignment extends BattleScore {
  teams: Team[]
}

// 嚴格逐級比較，船號不加權。完全同分時保留固定候選順序中先產生的方案。
const compare = (a: Assignment, b: Assignment) =>
  b.complete - a.complete ||
  b.achieved - a.achieved ||
  a.deficit - b.deficit ||
  a.count - b.count ||
  b.combat - a.combat ||
  b.targetLevels - a.targetLevels ||
  b.passiveLevels - a.passiveLevels ||
  a.overflow - b.overflow ||
  a.changes - b.changes

// 只合併各船人數及每項有效等級完全一致的狀態。只看缺口會丟失後續封頂的差異。
const teamFor = (ids: string[], gaps: number[], levels: number[]): Team => ({
  ids,
  gaps,
  levels,
  key: String.fromCharCode(ids.length, ...levels),
})
const keyFor = (assignment: Assignment) => assignment.teams.map((team) => team.key).join('')

const assign = (
  state: Assignment,
  id: string,
  option: Placement,
  replay = false,
): Assignment | null => {
  const current = state.teams[option.ship]
  if (current.ids.length >= SHIP_OFFICER_CAPACITY) return null
  const gaps = current.gaps.slice()
  let { achieved, deficit, complete, targetLevels, passiveLevels, overflow } = state
  for (const [i, level] of option.contributions) {
    const gain = Math.min(gaps[i], level)
    if (gain > 0) {
      gaps[i] -= gain
      deficit -= gain
      if (gaps[i] === 0) achieved++
    }
  }
  if (!replay && deficit === state.deficit && !option.retained) return null
  if (deficit < state.deficit && gaps.every((g) => g === 0)) complete++
  const levels = current.levels.slice()
  for (const effect of option.effects) {
    const gain = Math.min(10 - levels[effect.index], effect.level)
    levels[effect.index] += gain
    if (effect.target) targetLevels += gain
    if (effect.passive) passiveLevels += gain
    overflow += effect.level - gain
  }
  const teams = state.teams.slice()
  teams[option.ship] = teamFor([...current.ids, id], gaps, levels)
  return {
    teams,
    complete,
    achieved,
    deficit,
    count: state.count + 1,
    combat: state.combat + Number(option.combat),
    targetLevels,
    passiveLevels,
    overflow,
    changes: state.changes + (option.retained ? -1 : 1),
  }
}

// 保留舊版搜尋的截斷鍵與取捨，僅用於產生備選解，最終一律以新排序評估。
const legacyCompare = (a: Assignment, b: Assignment) =>
  b.achieved - a.achieved || a.deficit - b.deficit || a.changes - b.changes
const legacyKey = (a: Assignment) =>
  a.teams.map((t) => String.fromCharCode(t.ids.length, ...t.gaps)).join('')

interface Contributor {
  id: string
  option: Placement
  level: number
}

/** 裁剪可能讓尚缺一級的目標佔滿船位。另從鎖定名單出發，每輪跨船比較
 * 補齊一項所需的整組人選，以每個船位能達成的項數優先，同時計入其他技能。 */
function* searchByTarget(
  seed: Assignment,
  candidates: Candidate[],
  legacy: boolean,
): FleetCalculation<Assignment> {
  const rank = legacy ? legacyCompare : compare
  const progress = reviewProgress(
    candidates.length,
    legacy ? '複核原演算法的技能組合' : '複核可達標的技能組合',
  )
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
            if (
              (!legacy && trial.complete > best.complete) ||
              ((legacy || trial.complete === best.complete) &&
                (gain > previous || (gain === previous && rank(trial, best) < 0)))
            ) {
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
      if (trial && rank(trial, best) < 0) best = trial
    }
    current = best
  }
  return current
}

/** 每位候選只能出現在一艘船。同鍵按完整排序擇優；大組合限制每層寬度並標明非窮舉。 */
function* search(
  seed: Assignment,
  candidates: Candidate[],
  legacy = false,
): FleetCalculation<{ best: Assignment; limited: boolean }> {
  const rank = legacy ? legacyCompare : compare
  const totalCandidates = candidates.length
  const branches = candidates.reduce((n, c) => n + c.placements.length, 0)
  const width = Math.max(40, Math.min(1024, Math.floor(160000 / Math.max(1, branches))))
  let frontier = [seed],
    baseline = seed
  let limited = false
  for (const [index, candidate] of candidates.entries()) {
    const progress = legacy
      ? reviewProgress(
          totalCandidates,
          '複核原演算法 · ' + index + ' / ' + totalCandidates + ' 名候選',
        )
      : {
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
      const key = legacy ? legacyKey(state) : keyFor(state)
      const other = next.get(key)
      if (!other || rank(state, other) < 0) next.set(key, state)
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
      frontier.sort(rank)
      frontier.length = width
    }
  }
  yield reviewProgress(totalCandidates, '比較聯合方案及原班成員')
  // 即使裁剪，也不會選到劣於保留原船全部合資格成員的方案。
  let best = frontier.reduce((a, b) => (rank(a, b) <= 0 ? a : b), baseline)
  if (limited && (!legacy || best.deficit > 0)) {
    const alternative = yield* searchByTarget(seed, candidates, legacy)
    if (rank(alternative, best) < 0) best = alternative
  }
  return { best, limited }
}

// 只允許原候選表中的合法派位。每輪從鎖定種子重建扣除一席的實際貢獻，
// 避免直接從 Lv.10 的截斷值扣除而誤算。其餘船上的人不能重複加入。
function* improveBattle(
  seed: Assignment,
  candidates: Candidate[],
  initial: Assignment,
): FleetCalculation<Assignment> {
  const placements = seed.teams.map(() => new Map<string, Placement>())
  for (const candidate of candidates)
    for (const p of candidate.placements) placements[p.ship].set(candidate.id, p)
  let best = initial
  for (let round = 1; ; round++) {
    const before = best
    const seats = best.teams.flatMap((team, ship) => {
      const ids: (string | null)[] = team.ids.filter((id) => placements[ship].has(id))
      // 空位要另試補缺，否則原班較好時仍可能有可用船位。
      ids.push(null)
      return ids.map((id) => ({ ship, id }))
    })
    for (const [index, { ship, id }] of seats.entries()) {
      const progress = seatProgress(candidates.length, round, index, seats.length)
      yield progress
      if (id === null && best.teams[ship].ids.length >= SHIP_OFFICER_CAPACITY) continue
      let base = seed
      const occupied = new Set<string>()
      for (const [i, team] of best.teams.entries())
        for (const member of team.ids) {
          if (member === id) continue
          occupied.add(member)
          const option = placements[i].get(member)
          if (option) base = assign(base, member, option, true)!
        }
      if (compare(base, best) < 0) best = base
      let tried = 0
      for (const [candidate, option] of placements[ship]) {
        if (++tried % 64 === 0) yield progress
        if (candidate === id || occupied.has(candidate)) continue
        const trial = assign(base, candidate, option)
        if (trial && compare(trial, best) < 0) best = trial
      }
    }
    if (best === before) return best
  }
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
  const targetIndexes = targets.map((list) => new Map(list.map((t, i) => [t.skillId, i])))
  const indexes = targetIndexes.map((map) => new Map(map))
  const fixed: Candidate[] = []
  const levels = new Map<string, Map<string, number>>()
  const candidates: Candidate[] = []
  const supply = targets.map((list) => list.map(() => 0))
  for (const [index, officer] of officers.entries()) {
    if (index % 64 === 0) yield preparing
    const { id } = officer
    if (levels.has(id)) continue
    const values = new Map<string, number>()
    const passives = new Set<string>()
    for (const relation of officer.skills) {
      if (!isBattleFleetSkill(relation)) continue
      if (relation.kind === 'passive' && relation.skillId !== 'skill_skill210346')
        passives.add(relation.skillId)

      values.set(relation.skillId, (values.get(relation.skillId) ?? 0) + relation.level)
    }
    levels.set(id, values)
    if (blocked.has(id)) continue
    const placements: Placement[] = []
    let strength = 0
    for (const [ship, current] of ships.entries()) {
      const isLocked = current.lockedOfficerIds.includes(id)
      if (locked.has(id) && !isLocked) continue
      if (
        current.removedOfficerIds.includes(id) ||
        (!isLocked && current.lockedOfficerIds.length >= SHIP_OFFICER_CAPACITY)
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
          if (!isLocked) supply[ship][i] += level
          gain += Math.min(level, t.targetLevel)
        }
      })
      if (retained || gain > 0) {
        const effects: Placement['effects'] = []
        for (const [skill, level] of values) {
          const target = targetIndexes[ship].has(skill)
          const passive = passives.has(skill)
          if (!target && !passive) continue
          const map = indexes[ship]
          if (!map.has(skill)) map.set(skill, map.size)
          effects.push({ index: map.get(skill)!, level, target, passive })
        }
        placements.push({
          ship,
          contributions,
          retained,
          combat: getOfficerZone(officer.typeId) === 'combat',
          effects,
        })
      }
      strength = Math.max(strength, gain)
    }
    if (placements.length)
      (locked.has(id) ? fixed : candidates).push({ id, placements, strength, potential: 0 })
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
  const teams = targets.map((list, i) =>
    teamFor(
      [],
      list.map((t) => t.targetLevel),
      Array(indexes[i].size).fill(0),
    ),
  )
  let seed: Assignment = {
    teams,
    complete: 0,
    achieved: 0,
    deficit: teams.flatMap((t) => t.gaps).reduce((n, g) => n + g, 0),
    count: 0,
    combat: 0,
    targetLevels: 0,
    passiveLevels: 0,
    overflow: 0,
    changes: ships.reduce((n, s) => n + s.officerIds.length, 0),
  }
  for (const member of fixed) seed = assign(seed, member.id, member.placements[0]) ?? seed
  // 優先探索有機會達標的組合，只影響搜尋次序。
  for (const candidate of candidates) {
    for (const { ship, contributions } of candidate.placements) {
      let potential = 0
      for (const [i, level] of contributions) {
        const gap = seed.teams[ship].gaps[i]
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
  const primary = yield* search(seed, candidates)
  const { limited } = primary
  let best = primary.best
  // 未裁剪時，完整狀態搜尋已涵蓋全部可勝出的組合。
  if (limited) {
    const previous = yield* search(seed, candidates, true)
    if (compare(previous.best, best) < 0) best = previous.best
    best = yield* improveBattle(seed, candidates, best)
  }
  yield {
    ...preparing,
    phase: 'finalizing',
    processedCandidates: candidates.length,
    totalCandidates: candidates.length,
  }
  const canApply =
    ships.length > 0 &&
    !conflicts.some(Boolean) &&
    (best.achieved > 0 || best.deficit < seed.deficit || best.changes > 0)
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
  const {
    complete,
    achieved,
    deficit,
    count,
    combat,
    targetLevels,
    passiveLevels,
    overflow,
    changes,
  } = best
  return Object.freeze({
    summary: Object.freeze({
      complete,
      achieved,
      deficit,
      count,
      combat,
      targetLevels,
      passiveLevels,
      overflow,
      changes,
    }),
    ships: Object.freeze(plans),
    fingerprint: fingerprint(input),
    canApply,
    limited,
  })
}
