import { preloadFleetAd, releaseFleetAd } from '../../../runtime/action-ad'
import { beginCreditUse, credits, watchForCredits } from '../../../runtime/fleet-credits'
import {
  beginConfigOperation,
  canAcceptDraft,
  mostRecentFirst,
  shouldLoadSelection,
  canStartConfig,
  configTarget,
  dismissPrompt,
  editorStatus,
  invalidateAfterEdit,
  matchesTarget,
  requestConfig,
  readOverwriteTarget,
  saveFleet,
  sameConfig,
  type ConfigBusy,
  type ConfigEditor,
  type SaveAction,
} from '../../../runtime/fleet-config-editor'
import { foreground, inVisit, type Visit } from '../../../runtime/foreground'
import { onFleetAccessDenied } from '../../../runtime/fleet-config-service'
import { ownership } from '../../../runtime/ownership-service'
import { lockedConflicts } from '../../../domain/ownership'
import { paidFrames } from '../../../runtime/paid-store'
import { fleetCode } from '../../../runtime/game-announcements-service'
import { shareImage, saveImage } from '../../../runtime/share-image'
import { fleetShareRoutes } from '../../../contracts/fleet-share'
import { createFleetExitGuard } from '../../../runtime/fleet-exit-guard'
import {
  FleetCalculationRunner,
  buildFleetCalculationKey,
  createFleetCalculationView,
  type FleetCalculationView,
} from '../../../runtime/fleet-calculation'
import {
  canForceOverwrite,
  type FleetConfigConflict,
  type FleetConflictAction,
} from '../../../domain/fleet-config-conflict'
import {
  addOfficerToShip,
  assignSkillToFirstOpenTarget,
  createFleetState,
  excludeOfficerFromShip,
  lockOfficer,
  moveOfficerToShip,
  removeOfficerFromShip,
  setShipMode,
  unbanOfficer,
  unlockOfficer,
  updateShipTargets,
} from '../../../domain/battle-fleet'
import {
  applyBattleBatch,
  copyBattleTargets,
  createBattleBatchCalculation,
  type BattleBatchInput,
  type BattleBatchProposal,
} from '../../domain/battle-joint'
import { cloneFleetState, fleetStateFingerprint } from '../../../domain/fleet-proposal'
import { getDictionaries, getSkills } from '../../../runtime/main-data-store'
import { getFleetOfficers } from '../../runtime/fleet-data-store'
import { buildBattleFleetPageData } from '../../../presenters/battle-fleet-presenter'
import { buildFleetProposalPreview } from '../../../presenters/fleet-proposal-presenter'
import { buildSkillSheet } from '../../../presenters/skill-sheet'
import {
  buildConfigModalData,
  DEFAULT_CONFIG_NAME,
  resolveConfigAction,
  validateConfigName,
} from '../../../presenters/config-management-presenter'
import type {
  ConfigListState,
  ConfigModalAction,
  PendingFleetAction,
} from '../../../presenters/config-management-presenter'
import {
  MAX_CONFIGS_PER_SCOPE,
  MAX_TARGETS_PER_SHIP,
  parseFleetState,
  serializeFleetState,
  type FleetConfigRecord,
} from '../../../contracts/fleet-config'
import { getFleetConfigService, FleetConfigError } from '../../../runtime/fleet-config-service'
import type { FleetConfigSummary } from '../../../contracts/fleet-config'
import type { BattleSkillFilter, FleetState } from '../../../contracts/battle-fleet'
import type { BattleFleetPageData } from '../../../presenters/battle-fleet-presenter'
import type { SkillSheetView } from '../../../presenters/skill-sheet'
import { buildBattleFleetShareViewModel } from '../../../presenters/fleet-share-presenter'
import {
  drawFleetShareImage,
  getShareCanvasDimensions,
} from '../../../runtime/fleet-share-renderer'
import { measureBattleFleetShare, type FleetShareLayout } from '../../../runtime/fleet-share-layout'
import type {
  RuntimeDictionaries,
  RuntimeFleetOfficer,
  RuntimeSkill,
} from '../../../contracts/runtime-data'

// ── Page data ──

interface FleetPageData extends BattleFleetPageData {
  ownershipIssues: ReturnType<typeof lockedConflicts>
  ownershipUnknown: boolean
  ownershipLabel: string
  showOwnershipIssues: boolean
  showTargetPicker: boolean
  resumeTargetPickerAfterSkillSheet: boolean
  assetLoading: boolean
  assetLoadError: string | null
  assetReady: boolean
  failedPortraitImages: Record<string, boolean>
  failedSkillImages: Record<string, boolean>
  manualSkillHasMore: boolean
  manualKind: BattleSkillFilter['kind']
  manualCategoryId: string | null
  skillSearchText: string
  sheetSkill: SkillSheetView | null
  // Config management
  accountCheck: string
  authStatus: 'guest' | 'authenticated' | 'loading'
  configName: string
  configStatus: 'saved' | 'unsaved' | 'new' | 'unconfirmed'
  activeConfigId: string | null
  configList: FleetConfigSummary[]
  unclassifiedConfigs: FleetConfigSummary[]
  configListState: ConfigListState
  configListError: string | null
  configLoadError: string | null
  configBusy: ConfigBusy
  configOpened: boolean
  expanded: boolean
  showNameModal: boolean
  showUnsavedGuard: boolean
  modalAction: ConfigModalAction
  modalInputValue: string
  modalTitle: string
  pendingAction: PendingFleetAction | null
  configLimitReached: boolean
  showConflictDialog: boolean
  conflictConfigName: string
  conflictCanForce: boolean
  calculation: FleetCalculationView | null
  remainingCalculations: number | null
  watchingAd: boolean
  isCalculating: boolean
  proposalPreview: ReturnType<typeof buildBattlePreview> | null
  copyOptions: { id: string; label: string; selected: boolean }[]
  copyCount: number
  canCopyTargets: boolean
  canUndoProposal: boolean
  shareStatus: FleetShareStatus
  shareHasCode: boolean
  shareImagePath: string
  shareError: string | null
  shareDegradedAssetCount: number
  shareCanvasWidth: number
  shareCanvasHeight: number
}

// ── Page state ──

interface FleetPageState extends ConfigEditor {
  officers: readonly RuntimeFleetOfficer[]
  skills: Readonly<Record<string, RuntimeSkill>>
  dictionaries: RuntimeDictionaries
  currentShipId: string
  manualSkillId: string | null
  manualFilters: BattleSkillFilter
  assetRetryCount: number
  manualSkillLimit: number
  // Config tracking
  authStatus: 'guest' | 'authenticated' | 'loading'
  configList: FleetConfigSummary[]
  unclassifiedConfigs: FleetConfigSummary[]
  exitGuard: ReturnType<typeof createFleetExitGuard>
  configListRequestVersion: number
  calculationRunner: FleetCalculationRunner<BattleBatchProposal>
  calculationTaskId: number
  calculationIsCurrent: (() => boolean) | null
  shareIsCurrent?: () => boolean
  ownershipRefreshing?: boolean
  ownershipStamp?: string
  verifiedOwner?: string
  configVisit?: Visit
  pendingOpen?: Visit
  stopAccessWatch?: () => void
  proposal: BattleBatchProposal | null
  omittedShipIds: string[]
  unownedOfficerIds: readonly string[]
  copyingFrom: { fleet: FleetState; shipId: string } | null
  undoFleetState: FleetState | null
}

interface FleetPageLike {
  data: FleetPageData
  setData(update: Record<string, unknown>, callback?: () => void): void
}

type FleetShareStatus = 'idle' | 'generating' | 'ready' | 'error'

const pageStateByInstance = new WeakMap<object, FleetPageState>()
const MANUAL_SKILL_WINDOW_SIZE = 40
const CONFIG_SCOPE = 'battle' as const
const SHARE_OPERATION_TIMEOUT_MS = 8000

type ShareAsyncOperation<T> = (
  resolve: (value: T | PromiseLike<T>) => void,
  reject: (reason?: unknown) => void,
) => void

/** 為不一定回調的微信畫布 API 提供逾時保護，避免生成按鈕永久卡在載入中。 */
const withShareTimeout = <T>(label: string, operation: ShareAsyncOperation<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    let settled = false
    const timeoutId = setTimeout(() => {
      settled = true
      reject(new Error(`${label}逾時`))
    }, SHARE_OPERATION_TIMEOUT_MS)
    const resolveOnce = (value: T | PromiseLike<T>): void => {
      if (settled) return
      settled = true
      clearTimeout(timeoutId)
      resolve(value)
    }
    const rejectOnce = (reason?: unknown): void => {
      if (settled) return
      settled = true
      clearTimeout(timeoutId)
      reject(reason)
    }
    try {
      operation(resolveOnce, rejectOnce)
    } catch (error) {
      rejectOnce(error)
    }
  })

const eventDataset = (event: WechatMiniprogram.BaseEvent): Record<string, unknown> => {
  const dataset = (event.currentTarget.dataset as unknown as Record<string, unknown>) ?? {}
  const rawDetail = (event as unknown as { detail?: unknown }).detail
  const detail =
    rawDetail && typeof rawDetail === 'object' ? (rawDetail as Record<string, unknown>) : {}
  const value = detail.value

  return {
    ...detail,
    ...dataset,
    mode: dataset.mode ?? detail.mode ?? value,
    kind: dataset.kind ?? detail.kind ?? value,
    id: dataset.id ?? detail.id ?? detail.skillId ?? detail.officerId ?? value,
    skillId: dataset.skillId ?? detail.skillId,
  }
}

const getState = (page: object): FleetPageState => {
  const state = pageStateByInstance.get(page)
  if (!state) throw new Error('fleet-page-not-loaded')
  return state
}

/** 僅卸載或替換實例使登入延續失效；onHide 仍允許返回後繼續。 */
const isCurrentPageState = (page: FleetPageLike, state: FleetPageState): boolean =>
  pageStateByInstance.get(page) === state && !state.unloaded

/** 先取消再改動條件，舊 Promise 以任務識別避免清除隨後啟動的新任務。 */
const cancelCalculation = (
  page: FleetPageLike,
  state: FleetPageState,
  notice = '目前編隊未變更，可重新計算',
): void => {
  if (!state.calculationRunner.isRunning && !page.data.isCalculating) return
  state.calculationTaskId += 1
  state.calculationRunner.cancel()
  state.calculationIsCurrent = null
  if (!state.unloaded)
    page.setData({
      isCalculating: false,
      calculation: createFleetCalculationView('cancelled', notice),
    })
}

const isCurrentConfigOperation = (state: FleetPageState, version: number): boolean =>
  state.configOperationVersion === version

const invalidateConfigOperation = (state: FleetPageState): void => {
  state.configOperationVersion += 1
}

const createDefaultBattleFleetState = (): FleetState => {
  let state = createFleetState()
  for (const ship of state.ships) {
    state = setShipMode(state, ship.id, 'auto').state
  }
  return state
}

const emptyPageData: FleetPageData = {
  ownershipIssues: [],
  ownershipUnknown: false,
  ownershipLabel: '讀取中',
  showOwnershipIssues: false,
  occupiedCount: 0,
  fleetCapacity: 77,
  needsReview: false,
  shipTabs: [],
  fleetOverview: [],
  currentShip: {
    id: 'ship-1',
    label: '1號船',
    count: 0,
    status: 'empty',
    statusLabel: '未配置',
    isCurrent: true,
    mode: 'auto',
    needsReview: false,
    slots: [],
    targets: [],
  },
  currentShipId: 'ship-1',
  mode: 'auto',
  manualSkillId: null,
  manualSkills: [],
  manualCandidates: [],
  skillKinds: [
    { id: 'all', name: '全部技能' },
    { id: 'active', name: '主動技能' },
    { id: 'passive', name: '戰鬥被動' },
  ],
  skillCategories: [],
  targets: [],
  remainingCalculations: 0,
  watchingAd: false,
  canRecalculate: false,
  battleShipCount: 0,
  battleShipOptions: [],
  copyOptions: [],
  copyCount: 0,
  canCopyTargets: false,
  recalculateDisabledReason: '請先設定至少一個 Lv.1 以上的戰鬥技能目標',
  bannedOfficers: [],
  skillSummary: [],
  manualKind: 'all',
  manualCategoryId: null,
  skillSearchText: '',
  assetLoading: false,
  assetLoadError: null,
  assetReady: false,
  failedPortraitImages: {},
  failedSkillImages: {},
  manualSkillHasMore: false,
  sheetSkill: null,
  showTargetPicker: false,
  resumeTargetPickerAfterSkillSheet: false,
  // Config management defaults
  authStatus: 'guest',
  configName: DEFAULT_CONFIG_NAME,
  configStatus: 'new',
  activeConfigId: null,
  configList: [],
  unclassifiedConfigs: [],
  accountCheck: '',
  configListState: 'idle',
  configListError: null,
  configLoadError: null,
  configBusy: '',
  configOpened: false,
  expanded: false,
  showNameModal: false,
  showUnsavedGuard: false,
  modalAction: 'none',
  modalInputValue: '',
  modalTitle: '',
  pendingAction: null,
  configLimitReached: false,
  showConflictDialog: false,
  conflictConfigName: '',
  conflictCanForce: false,
  calculation: null,
  isCalculating: false,
  proposalPreview: null,
  canUndoProposal: false,
  shareStatus: 'idle',
  shareHasCode: false,
  shareImagePath: '',
  shareError: null,
  shareDegradedAssetCount: 0,
  shareCanvasWidth: 0,
  shareCanvasHeight: 0,
}

const showError = (message: string): void => {
  wx.showToast({ title: message, icon: 'none' })
}

const resultMessage: Record<string, string> = {
  'ship-full': '船位已滿',
  'officer-occupied': '航海士已在其他船',
  'officer-banned': '航海士已排除',
  'officer-locked': '航海士已鎖定',
  'invalid-target-level': '目標等級必須是 Lv.1 至 Lv.10',
  'duplicate-target': '同一技能不可重複添加',
  'target-limit': `每艘船最多設定 ${MAX_TARGETS_PER_SHIP} 個目標`,
  'invalid-recommendation': '自動配隊結果無效',
}

// ── Dirty tracking ──

const computeDirty = (state: FleetPageState): boolean => {
  if (state.savedFleetState === null) {
    // No baseline — check if fleet is non-empty
    const empty = createDefaultBattleFleetState()
    return serializeFleetState(state.fleet) !== serializeFleetState(empty)
  }
  return serializeFleetState(state.fleet) !== state.savedFleetState
}

const updateDirty = (page: FleetPageLike, state: FleetPageState): void => {
  if (state.calculationIsCurrent && !state.calculationIsCurrent()) {
    cancelCalculation(page, state, '條件已變更，請重新計算')
  }
  invalidateAfterEdit(page, state)
  const isDirty =
    state.saveUnconfirmed || page.data.configBusy === 'deleting' || computeDirty(state)
  state.isDirty = isDirty
  state.exitGuard.update(isDirty ? state.fleet : null, state.currentShipId)
  page.setData({ configStatus: editorStatus(state) })
}

const markClean = (page: FleetPageLike, state: FleetPageState): void => {
  state.savedFleetState = serializeFleetState(state.fleet)
  state.saveUnconfirmed = false
  state.isDirty = false
  state.exitGuard.update(null)
  page.setData({ configStatus: 'saved' })
}

const applyResult = (page: FleetPageLike, next: { state: FleetState; error?: string }): void => {
  if (next.error) {
    showError(resultMessage[next.error] ?? '操作未完成')
    return
  }
  const state = getState(page)
  cancelCalculation(page, state, '條件已變更，請重新計算')
  state.fleet = next.state
  state.proposal = null
  state.undoFleetState = null
  page.setData({ proposalPreview: null, canUndoProposal: false })
  updateDirty(page, state)
}

const batchInput = ({
  fleet,
  officers,
  omittedShipIds,
  unownedOfficerIds,
}: FleetPageState): BattleBatchInput => ({ fleet, officers, omittedShipIds, unownedOfficerIds })

const buildBattlePreview = (state: FleetPageState, proposal: BattleBatchProposal) => {
  const ships = proposal.ships.map((plan) => ({
    ...buildFleetProposalPreview(state.fleet, plan, state.officers, state.skills),
    scopeLabel: state.fleet.ships.find((ship) => ship.id === plan.shipId)!.label,
    id: plan.shipId,
  }))
  const summary = { ...proposal.summary, shipCount: ships.length }
  if (ships.length === 1) return { ...ships[0], summary, limited: proposal.limited }
  return {
    ships,
    summary,
    scopeLabel: '聯合配隊 · ' + ships.length + ' 艘',
    achievedTargetCount: ships.reduce((sum, s) => sum + s.achievedTargetCount, 0),
    targetCount: ships.reduce((sum, s) => sum + s.targetCount, 0),
    canApply: proposal.canApply,
    limited: proposal.limited,
  }
}

const render = (page: FleetPageLike, startAssetLoading = true): Promise<void> => {
  const state = getState(page)
  if (state.shareIsCurrent && !state.shareIsCurrent()) clearSharePreview(page, state)
  if (state.calculationIsCurrent && !state.calculationIsCurrent()) {
    cancelCalculation(page, state, '條件已變更，請重新計算')
  }
  const view = buildBattleFleetPageData(
    state.fleet,
    state.officers,
    state.skills,
    state.dictionaries,
    state.currentShipId,
    state.manualFilters,
    state.manualSkillId,
    state.omittedShipIds,
  )
  if (state.copyingFrom?.fleet !== state.fleet || state.copyingFrom.shipId !== state.currentShipId)
    state.copyingFrom = null
  page.setData({
    ...view,
    ownershipIssues: lockedConflicts(
      state.fleet.ships,
      state.unownedOfficerIds,
      view.battleShipOptions.filter((o) => o.selected).map((o) => o.id),
    ),
    canCopyTargets: view.targets.some((t) => t.configured),
    ...(!state.copyingFrom ? { copyOptions: [], copyCount: 0 } : {}),
    manualSkills: view.manualSkills.slice(0, state.manualSkillLimit),
    manualSkillHasMore: view.manualSkills.length > state.manualSkillLimit,
    manualKind: state.manualFilters.kind,
    manualCategoryId: state.manualFilters.categoryId,
    skillSearchText: state.manualFilters.searchText,
    sheetSkill: view.sheetSkill,
    assetLoading: false,
    assetLoadError: null,
    assetReady: true,
    failedPortraitImages: page.data.failedPortraitImages ?? {},
    failedSkillImages: page.data.failedSkillImages ?? {},
    proposalPreview: state.proposal ? buildBattlePreview(state, state.proposal) : null,
    canUndoProposal: state.undoFleetState !== null,
    configStatus: editorStatus(state),
    conflictCanForce:
      state.conflictContext !== null &&
      canForceOverwrite(state.conflictContext, {
        configId: state.activeConfigId,
        fleetSnapshot: serializeFleetState(state.fleet),
      }),
  })
  if (!state.hidden && !state.unloaded && state.ownershipStamp !== undefined) preloadFleetAd(page)
  void startAssetLoading
  return Promise.resolve()
}

const applySavedConfig = (
  page: FleetPageLike,
  state: FleetPageState,
  record: FleetConfigRecord,
): void => {
  cancelCalculation(page, state, '配置已變更，請重新計算')
  state.fleet = record.fleetState
  state.omittedShipIds = []
  state.proposal = null
  state.undoFleetState = null
  state.activeConfigId = record.configId
  state.configName = record.name
  state.configVersion = record.version
  markClean(page, state)
  syncConfigRecordToList(page, state, record)
  page.setData({ proposalPreview: null, canUndoProposal: false })
  void render(page)
}

const syncConfigRecordToList = (
  page: FleetPageLike,
  state: FleetPageState,
  record: FleetConfigRecord,
): void => {
  if (state.shareIsCurrent && !state.shareIsCurrent()) clearSharePreview(page, state)
  state.configListRequestVersion += 1
  const summary: FleetConfigSummary = {
    configId: record.configId,
    name: record.name,
    scope: record.scope,
    version: record.version,
    updatedAt: record.updatedAt,
    lastUsedAt: record.lastUsedAt,
  }
  const existingIndex = state.configList.findIndex((item) => item.configId === summary.configId)
  const nextList = [...state.configList]
  if (existingIndex >= 0) nextList[existingIndex] = summary
  else nextList.unshift(summary)
  state.configList = mostRecentFirst(nextList)
  page.setData({
    configList: [...state.configList],
    configListState: nextList.length === 0 ? 'empty' : 'ready',
    configListError: null,
  })
}

const saveChanges = (page: FleetPageLike, state: FleetPageState, action: SaveAction) =>
  saveFleet(
    page,
    state,
    CONFIG_SCOPE,
    action,
    applySavedConfig,
    syncConfigRecordToList,
    updateDirty,
  )

const restoreSavedFleetState = (page: FleetPageLike, state: FleetPageState): boolean => {
  if (!state.activeConfigId && state.savedFleetState === null) {
    doNewConfig(page)
    return true
  }
  const restored = state.savedFleetState
    ? parseFleetState(state.savedFleetState, CONFIG_SCOPE)
    : null
  if (!restored) {
    showError('無法還原保存基線，請保存目前修改或取消操作')
    return false
  }
  clearConflict(page, state)
  invalidateConfigOperation(state)
  cancelCalculation(page, state, '配置已變更，請重新計算')
  state.fleet = restored
  state.omittedShipIds = []
  state.proposal = null
  state.undoFleetState = null
  state.isDirty = false
  state.exitGuard.update(null)
  void render(page)
  return true
}

const updateTargets = (
  page: FleetPageLike,
  targets: FleetState['ships'][number]['targets'],
): void => {
  const state = getState(page)
  const next = updateShipTargets(state.fleet, state.currentShipId, targets)
  applyResult(page, next)
  render(page)
}

const selectShareCanvas = (): Promise<WechatMiniprogram.Canvas> =>
  withShareTimeout('分享圖畫布初始化', (resolve, reject) => {
    const query = wx.createSelectorQuery()
    query
      .select('#fleet-share-canvas')
      .node()
      .exec((result) => {
        const canvas = (result?.[0] as { node?: WechatMiniprogram.Canvas } | undefined)?.node
        if (!canvas) reject(new Error('分享圖畫布初始化失敗'))
        else resolve(canvas)
      })
  })

/** 等待分享畫布尺寸完成視圖層更新，避免節點仍是初始尺寸時就開始繪製。 */
const setDataAndWait = (page: FleetPageLike, update: Record<string, unknown>): Promise<void> =>
  withShareTimeout('分享圖畫布尺寸更新', (resolve) => {
    page.setData(update, () => resolve())
  })

/** 等待 Canvas 2D 下一次重繪完成；舊版基礎庫缺少 RAF 時使用短延遲兜底。 */
const waitForCanvasPaint = (canvas: WechatMiniprogram.Canvas): Promise<void> =>
  new Promise((resolve) => {
    let settled = false
    function finish(): void {
      if (settled) return
      settled = true
      clearTimeout(safetyTimer)
      resolve()
    }
    const safetyTimer: ReturnType<typeof setTimeout> = setTimeout(finish, 500)
    try {
      if (typeof canvas.requestAnimationFrame === 'function') canvas.requestAnimationFrame(finish)
      else setTimeout(finish, 0)
    } catch {
      setTimeout(finish, 0)
    }
  })

const exportShareCanvas = (
  page: FleetPageLike,
  canvas: WechatMiniprogram.Canvas,
  layout: FleetShareLayout,
): Promise<string> =>
  withShareTimeout('分享圖導出', (resolve, reject) => {
    const dimensions = getShareCanvasDimensions(layout)
    wx.canvasToTempFilePath(
      {
        canvas,
        x: 0,
        y: 0,
        // type="2d" 的裁剪區使用邏輯坐標，輸出尺寸才使用實際 bitmap 像素。
        width: layout.width,
        height: layout.height,
        destWidth: dimensions.width,
        destHeight: dimensions.height,
        fileType: 'png',
        success: (result) => {
          if (!result?.tempFilePath) {
            reject(new Error('分享圖導出失敗'))
            return
          }
          resolve(result.tempFilePath)
        },
        fail: reject,
      },
      page as never,
    )
  })

const resolveShareError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('逾時')) return '分享图生成超时，请重试'
  if (message.includes('畫布')) return '分享画布初始化失败，请重试'
  return '分享图生成失败，请重试'
}

const clearSharePreview = (page: FleetPageLike, state: FleetPageState): void => {
  state.shareIsCurrent = undefined
  page.setData({
    shareImagePath: '',
    shareHasCode: false,
    shareStatus: 'idle',
    shareDegradedAssetCount: 0,
    shareError: null,
  })
}

const generateShareImage = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  if (state.hidden || state.denied || page.data.accountCheck) return
  const { activeConfigId, configName } = state
  const snapshot = serializeFleetState(state.fleet)
  // 同一配置也能重新匯出，舊任務不得寫回新預覽或共用畫布。
  const isCurrent = (): boolean =>
    state.shareIsCurrent === isCurrent &&
    isCurrentPageState(page, state) &&
    state.activeConfigId === activeConfigId &&
    state.configName === configName &&
    serializeFleetState(state.fleet) === snapshot
  state.shareIsCurrent = isCurrent
  page.setData({
    shareStatus: 'generating' satisfies FleetShareStatus,
    shareImagePath: '',
    shareHasCode: false,
    shareDegradedAssetCount: 0,
    shareError: null,
  })
  try {
    const view = buildBattleFleetShareViewModel(
      state.fleet,
      state.officers,
      state.skills,
      state.configName,
      '',
    )
    const code = fleetCode('battle')
    const layout = measureBattleFleetShare(view)
    await setDataAndWait(page, {
      shareCanvasWidth: layout.width,
      shareCanvasHeight: layout.height,
    })
    if (!isCurrent()) return
    const canvas = await selectShareCanvas()
    const candidate = await code
    if (!isCurrent()) return
    view.qrPath = candidate.src
    const report = await drawFleetShareImage(canvas, view, layout, isCurrent)
    if (!isCurrent()) return
    // 繪圖器在碼無法解碼時已畫好無碼頁腳，仍可分享這次的艦隊圖。
    candidate.drawn(!report.fatalAssetMissing)
    if (report.fatalAssetMissing) view.qrPath = ''
    await waitForCanvasPaint(canvas)
    if (!isCurrent()) return
    const imagePath = await exportShareCanvas(page, canvas, layout)
    if (!isCurrent()) return
    page.setData({
      shareStatus: 'ready',
      shareHasCode: Boolean(view.qrPath),
      shareImagePath: imagePath,
      shareDegradedAssetCount: report.degradedAssetCount,
      shareError: null,
    })
  } catch (error) {
    if (!isCurrent()) return
    page.setData({ shareStatus: 'error', shareError: resolveShareError(error) })
  }
}

// ── Unsaved changes guard ──

const resolvePendingAction = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  const pending = state.pendingAction
  if (!pending) return
  state.pendingAction = null
  if (pending.type !== 'load') {
    state.proposal = null
    state.undoFleetState = null
  }
  page.setData({ pendingAction: null, showUnsavedGuard: false })

  switch (pending.type) {
    case 'load':
      await doLoadConfig(page, pending.targetConfigId!)
      break
    case 'new':
      doNewConfig(page)
      page.setData({ expanded: false })
      break
    case 'rename':
      openNameModal(page, 'rename')
      break
    case 'delete':
      doDeleteConfig(page)
      break
    case 'share':
      void generateShareImage(page)
      break
  }
}

const checkUnsavedAndProceed = (page: FleetPageLike, action: PendingFleetAction): Promise<void> => {
  const state = getState(page)
  if (!canStartConfig(page, state, action.type === 'load')) return Promise.resolve()
  dismissPrompt(page, state)
  const decision = resolveConfigAction(action, state.isDirty)
  if (decision.showUnsavedGuard) state.prompt = configTarget(state)
  state.pendingAction = decision.pendingAction
  page.setData({
    pendingAction: decision.pendingAction,
    showUnsavedGuard: decision.showUnsavedGuard,
  })
  if (!decision.showUnsavedGuard) {
    if (action.type === 'share') {
      state.pendingAction = null
      page.setData({ pendingAction: null })
      return generateShareImage(page)
    }
    return resolvePendingAction(page)
  }
  return Promise.resolve()
}

// ── Config operations ──

const clearConflict = (page: FleetPageLike, state: FleetPageState): void => {
  state.conflictContext = null
  page.setData({ showConflictDialog: false, conflictConfigName: '', conflictCanForce: false })
}

const captureConflict = (
  state: FleetPageState,
  action: FleetConflictAction,
  config = {
    configId: state.activeConfigId!,
    name: state.configName,
    version: state.configVersion,
  },
): FleetConfigConflict => ({
  action,
  configId: config.configId,
  configName: config.name,
  expectedVersion: config.version,
  fleetSnapshot: serializeFleetState(state.fleet),
})

const handleConfigError = (
  page: FleetPageLike,
  error: unknown,
  conflict?: FleetConfigConflict,
): void => {
  console.error('fleet-config error:', error)
  if (error instanceof FleetConfigError) {
    if (error.code === 'conflict' && conflict) {
      const state = getState(page)
      state.conflictContext = conflict
      page.setData({
        showConflictDialog: true,
        conflictConfigName: conflict.configName,
        conflictCanForce: canForceOverwrite(conflict, {
          configId: state.activeConfigId,
          fleetSnapshot: serializeFleetState(state.fleet),
        }),
      })
      return
    }
    showError(error.message)
  } else if (error instanceof Error) {
    showError(`操作失敗：${error.message}`)
  } else {
    showError(`操作失敗：${String(error)}`)
  }
}

const doLoadConfig = async (
  page: FleetPageLike,
  configId: string,
  reloading = false,
): Promise<void> => {
  const state = getState(page)
  if (!canStartConfig(page, state, true)) return
  clearConflict(page, state)
  dismissPrompt(page, state)
  const operationVersion = beginConfigOperation(state)
  page.setData({ configLoadError: null })
  try {
    const record = await requestConfig(page, state, 'loading', () =>
      state.configService.loadConfig(CONFIG_SCOPE, configId),
    )
    if (!isCurrentConfigOperation(state, operationVersion)) return
    const fleetState = record.fleetState
    cancelCalculation(page, state, '配置已變更，請重新計算')
    state.fleet = fleetState
    state.omittedShipIds = []
    state.proposal = null
    state.undoFleetState = null
    state.activeConfigId = record.configId
    state.configName = record.name
    state.configVersion = record.version
    state.currentShipId = fleetState.ships.some((ship) => ship.id === state.currentShipId)
      ? state.currentShipId
      : (fleetState.ships[0]?.id ?? 'ship-1')
    markClean(page, state)
    if (reloading) showError('已重新載入雲端版本（本地修改已放棄）')
    syncConfigRecordToList(page, state, record)
    state.retryLoadConfigId = null
    page.setData({
      activeConfigId: record.configId,
      configName: record.name,
      configStatus: 'saved',
      configLoadError: null,
      expanded: false,
    })
    render(page)
  } catch (e) {
    if (!isCurrentConfigOperation(state, operationVersion)) return
    state.retryLoadConfigId = configId
    const message =
      e instanceof FleetConfigError && (e.code === 'conflict' || e.code === 'invalid-state')
        ? '配置已變更或無法讀取，請重試或選擇其他配置'
        : '載入配置失敗'
    page.setData({ configLoadError: message })
    handleConfigError(page, e)
  }
}

const doNewConfig = (page: FleetPageLike): void => {
  const state = getState(page)
  clearConflict(page, state)
  invalidateConfigOperation(state)
  cancelCalculation(page, state, '配置已變更，請重新計算')
  state.fleet = createDefaultBattleFleetState()
  state.omittedShipIds = []
  state.proposal = null
  state.undoFleetState = null
  state.activeConfigId = null
  state.configName = DEFAULT_CONFIG_NAME
  state.configVersion = 0
  state.retryLoadConfigId = null
  state.savedFleetState = serializeFleetState(state.fleet)
  state.saveUnconfirmed = false
  state.isDirty = false
  state.exitGuard.update(null)
  state.currentShipId = 'ship-1'
  state.manualSkillId = null
  state.manualFilters = { kind: 'all', categoryId: null, searchText: '' }
  state.manualSkillLimit = MANUAL_SKILL_WINDOW_SIZE
  page.setData({
    activeConfigId: null,
    configName: DEFAULT_CONFIG_NAME,
    configStatus: 'new',
    configLoadError: null,
  })
  render(page)
}

const doDeleteConfig = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  const configId = state.activeConfigId
  if (!configId) return
  const target = configTarget(state)
  const conflict = captureConflict(state, 'delete')
  const operationVersion = beginConfigOperation(state)
  try {
    await requestConfig(page, state, 'deleting', () =>
      state.configService.deleteConfig(CONFIG_SCOPE, configId, conflict.expectedVersion),
    )
    if (!isCurrentPageState(page, state) || !sameConfig(state, target)) return
    if (isCurrentConfigOperation(state, operationVersion)) {
      showError('配置已刪除')
      doNewConfig(page)
    } else {
      // 刪除已生效。等待期間的新編輯保留為未命名草稿，不能再覆寫原 ID。
      state.activeConfigId = null
      state.configName = DEFAULT_CONFIG_NAME
      state.configVersion = 0
      state.savedFleetState = null
      state.saveUnconfirmed = false
      state.isDirty = true
      page.setData({ activeConfigId: null, configName: state.configName, configStatus: 'unsaved' })
      void render(page)
      showError('原配置已刪除，新修改請另存')
    }
    await refreshConfigList(state, page)
  } catch (e) {
    if (!isCurrentConfigOperation(state, operationVersion)) return
    handleConfigError(page, e, conflict)
  }
}

const refreshConfigList = async (
  state: FleetPageState,
  page: FleetPageLike,
  force = false,
): Promise<boolean> => {
  const requestVersion = state.configListRequestVersion + 1
  state.configListRequestVersion = requestVersion
  page.setData({ configListState: 'loading', configListError: null })
  try {
    const [list, unclassifiedConfigs] = await Promise.all([
      state.configService.listMyConfigs(CONFIG_SCOPE, force),
      state.configService.listUnclassifiedConfigs(force),
    ])
    if (state.configListRequestVersion !== requestVersion) return false
    state.configList = mostRecentFirst(list)
    state.unclassifiedConfigs = [...unclassifiedConfigs]
    page.setData({
      configList: [...state.configList],
      unclassifiedConfigs: [...unclassifiedConfigs],
      configListState: list.length === 0 ? 'empty' : 'ready',
      configListError: null,
    })
    return true
  } catch (e) {
    if (state.configListRequestVersion !== requestVersion) return false
    console.error('listMyConfigs failed:', e)
    showError('載入配置列表失敗')
    page.setData({ configListState: 'error', configListError: '載入配置列表失敗' })
    return false
  }
}

const openNameModal = (
  page: FleetPageLike,
  action: Exclude<ConfigModalAction, 'none'>,
  prefillName?: string,
): void => {
  const state = getState(page)
  if (!canStartConfig(page, state)) return
  state.prompt = configTarget(state)
  page.setData({ ...buildConfigModalData(action, prefillName ?? page.data.configName) })
}

// ── Auth ──

const performLogin = async (page: FleetPageLike): Promise<boolean> => {
  const state = getState(page)
  const visit = foreground()
  state.authStatus = 'loading'
  page.setData({ authStatus: 'loading' })
  try {
    await state.configService.authenticate()
    if (!isCurrentPageState(page, state)) return false
    state.authStatus = 'authenticated'
    state.configVisit = visit
    page.setData({ authStatus: 'authenticated' })
    return true
  } catch (e) {
    if (!isCurrentPageState(page, state)) return false
    state.authStatus = 'guest'
    page.setData({ authStatus: 'guest' })
    if (e instanceof FleetConfigError) {
      showError(`登入失敗 [${e.code}]：${e.message}`)
    } else {
      showError('登入失敗，請重試')
    }
    return false
  }
}

// 返回前台只恢復摘要與權限，不重開最近隊伍，避免覆蓋使用者的編輯。
const refreshExpandedConfigs = async (page: FleetPageLike, state: FleetPageState) => {
  if (state.authStatus !== 'authenticated' || !page.data.expanded || state.hidden || state.unloaded)
    return
  if (state.configVisit && !inVisit(state.configVisit)) {
    if (!state.verifiedOwner || state.verifiedOwner !== ownership.snapshot().key) return
    if (!(await performLogin(page)) || !page.data.expanded || state.hidden || state.unloaded) return
  }
  await refreshConfigList(state, page)
}

// 持有名單可以先驗證身分，但只有玩家點登入才展開摘要，不自動選隊。
const onAfterLogin = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  if (!state.configVisit || !inVisit(state.configVisit) || state.denied) return
  if (state.hidden) {
    state.pendingOpen = state.configVisit
    return
  }
  if (!canStartConfig(page, state)) return
  page.setData({ configOpened: true, expanded: true })
  await refreshConfigList(state, page)
}

const handleConflictReload = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  const conflict = state.conflictContext
  if (!conflict) return
  const configId = conflict.configId
  const canReloadCurrent =
    conflict.action !== 'classify' &&
    configId === state.activeConfigId &&
    conflict.fleetSnapshot === serializeFleetState(state.fleet)
  clearConflict(page, state)
  if (!canReloadCurrent) {
    await refreshConfigList(state, page, true)
    return
  }
  await doLoadConfig(page, configId, true)
}

const handleConflictForceOverwrite = async (page: FleetPageLike): Promise<void> => {
  const state = getState(page)
  const conflict = state.conflictContext
  if (!canStartConfig(page, state)) return
  const target = configTarget(state)
  const isAuthorized = (): boolean =>
    state.conflictContext === conflict &&
    conflict !== null &&
    canForceOverwrite(conflict, {
      configId: state.activeConfigId,
      fleetSnapshot: serializeFleetState(state.fleet),
    })
  if (!conflict || !isAuthorized()) {
    clearConflict(page, state)
    return
  }
  state.prompt = target
  page.setData({ showConflictDialog: false })
  let latest: FleetConfigSummary
  try {
    latest = await readOverwriteTarget(page, state, CONFIG_SCOPE, conflict)
  } catch (e) {
    if (
      isCurrentPageState(page, state) &&
      state.prompt === target &&
      matchesTarget(page, state, target)
    ) {
      state.prompt = undefined
      clearConflict(page, state)
      handleConfigError(page, e)
    }
    return
  }
  if (
    !isCurrentPageState(page, state) ||
    state.prompt !== target ||
    !matchesTarget(page, state, target) ||
    !isAuthorized()
  )
    return
  wx.showModal({
    title: '確認強制覆蓋',
    content: `將以本地配置覆蓋「${latest.name}」雲端版本 ${latest.version}，無法復原。確定要繼續？`,
    confirmText: '強制覆蓋',
    success: async (res) => {
      if (
        !isCurrentPageState(page, state) ||
        state.prompt !== target ||
        !matchesTarget(page, state, target)
      )
        return
      state.prompt = undefined
      if (!res.confirm || !isAuthorized()) {
        clearConflict(page, state)
        return
      }
      clearConflict(page, state)
      try {
        if (await saveChanges(page, state, { type: 'update', confirmedVersion: latest.version })) {
          page.setData({ expanded: false })
          showError('已強制覆蓋保存')
        }
      } catch (e) {
        handleConfigError(page, e, conflict)
      }
    },
  })
}

// ── Page definition ──

Page({
  data: {
    paidFrames,
    ...emptyPageData,
    manualKind: 'all',
    manualCategoryId: null,
    skillSearchText: '',
  } as FleetPageData,

  onLoad() {
    const state: FleetPageState = {
      fleet: createDefaultBattleFleetState(),
      officers: getFleetOfficers(),
      skills: getSkills(),
      dictionaries: getDictionaries(),
      currentShipId: 'ship-1',
      manualSkillId: null,
      manualFilters: { kind: 'all', categoryId: null, searchText: '' },
      assetRetryCount: 0,
      manualSkillLimit: MANUAL_SKILL_WINDOW_SIZE,
      // Config
      authStatus: 'guest',
      activeConfigId: null,
      configName: DEFAULT_CONFIG_NAME,
      configVersion: 0,
      configList: [],
      unclassifiedConfigs: [],
      savedFleetState: serializeFleetState(createDefaultBattleFleetState()),
      isDirty: false,
      exitGuard: createFleetExitGuard(CONFIG_SCOPE),
      configService: getFleetConfigService(),
      pendingAction: null,
      configOperationVersion: 0,
      configListRequestVersion: 0,
      conflictContext: null,
      retryLoadConfigId: null,
      omittedShipIds: [],
      unownedOfficerIds: [],
      copyingFrom: null,
      calculationRunner: new FleetCalculationRunner<BattleBatchProposal>(),
      calculationTaskId: 0,
      calculationIsCurrent: null,
      hidden: false,
      unloaded: false,
      proposal: null,
      undoFleetState: null,
    }
    pageStateByInstance.set(this, state)
    state.stopAccessWatch = onFleetAccessDenied(() => {
      if (state.unloaded || (!state.configVisit && state.authStatus !== 'authenticated')) return
      state.shareIsCurrent = undefined
      state.denied = true
      state.prompt = undefined
      state.authStatus = 'guest'
      state.ownershipRefreshing = false
      state.configListRequestVersion++
      state.configOperationVersion++
      state.configList = []
      state.unclassifiedConfigs = []
      state.pendingAction = null
      state.retryLoadConfigId = null
      state.proposal = null
      state.conflictContext = null
      cancelCalculation(this, state, '請重新確認帳號')
      // 記憶體中的編輯和原草稿仍屬於已驗明的原帳戶。解除遮蔽前不可操作。
      this.setData({
        accountCheck: '雲端無法確認配置存取權，請重新登入',
        authStatus: 'guest',
        configOpened: false,
        expanded: false,
        activeConfigId: null,
        configName: '',
        configList: [],
        unclassifiedConfigs: [],
        configListState: 'idle',
        configListError: null,
        showConflictDialog: false,
        showNameModal: false,
        showUnsavedGuard: false,
        shareImagePath: '',
        shareStatus: 'idle',
        proposalPreview: null,
      })
    })
    state.exitGuard.offer(
      () =>
        isCurrentPageState(this, state) && canAcceptDraft(this, state, ownership.snapshot().key),
      (fleet, selectedShipId) => {
        state.fleet = fleet
        state.omittedShipIds = []
        if (fleet.ships.some((ship) => ship.id === selectedShipId))
          state.currentShipId = selectedShipId
        state.isDirty = true
        state.exitGuard.update(fleet, state.currentShipId)
        void render(this)
      },
    )
    wx.setNavigationBarTitle({ title: '戰鬥模擬艦隊' })
    return render(this, false)
  },

  onReady() {
    return render(this)
  },

  onShareFleet() {
    if (!canStartConfig(this, getState(this))) return Promise.resolve()
    this.collapseConfig()
    if (this.data.shareStatus === 'generating') return Promise.resolve()
    return checkUnsavedAndProceed(this, { type: 'share' })
  },

  onSharePreviewClose() {
    const state = pageStateByInstance.get(this)
    if (state) clearSharePreview(this, state)
  },

  onShareImage() {
    if (!pageStateByInstance.get(this)?.shareIsCurrent?.()) return
    return shareImage(this.data.shareImagePath, fleetShareRoutes.battle)
  },

  onSaveShareImage() {
    if (!pageStateByInstance.get(this)?.shareIsCurrent?.()) return
    return saveImage(this.data.shareImagePath)
  },

  onShareRetry() {
    return this.onShareFleet()
  },

  // ── Config: Login ──

  async onConfigLogin() {
    const state = getState(this)
    if (state.authStatus === 'loading') return

    if (!canStartConfig(this, state)) return
    const verified =
      state.authStatus === 'authenticated' && state.configVisit && inVisit(state.configVisit)
    if ((verified || (await performLogin(this))) && isCurrentPageState(this, state)) {
      await onAfterLogin(this)
    }
  },

  // ── 配置：折疊模組 ──

  collapseConfig() {
    if (this.data.expanded) this.setData({ expanded: false })
  },

  onConfigToggle() {
    this.setData({ expanded: !this.data.expanded })
    if (this.data.expanded && !this.data.accountCheck)
      void refreshExpandedConfigs(this, getState(this))
  },

  onConfigReload() {
    const id = getState(this).activeConfigId
    if (id) return checkUnsavedAndProceed(this, { type: 'load', targetConfigId: id })
  },

  onConfigLoad(event: WechatMiniprogram.BaseEvent) {
    const configId = eventDataset(event).id
    if (typeof configId !== 'string') return
    const state = getState(this)
    if (!shouldLoadSelection(this, state, configId)) return
    return checkUnsavedAndProceed(this, { type: 'load', targetConfigId: configId })
  },

  async onConfigClassify(event: WechatMiniprogram.BaseEvent) {
    if (!canStartConfig(this, getState(this))) return
    const dataset = eventDataset(event)
    const configId = dataset.id
    const targetScope = dataset.scope
    if (typeof configId !== 'string' || (targetScope !== 'battle' && targetScope !== 'adventure')) {
      return
    }

    const state = getState(this)
    if (state.isDirty) {
      showError('請先保存或放棄目前修改，再分類舊配置')
      return
    }
    const config = state.unclassifiedConfigs.find((item) => item.configId === configId)
    if (!config) {
      showError('舊配置不存在或已完成分類')
      return
    }

    const conflict = captureConflict(state, 'classify', config)
    const operationVersion = beginConfigOperation(state)
    try {
      await state.configService.classifyConfig(config.configId, config.version, targetScope)
      if (!isCurrentConfigOperation(state, operationVersion)) return
      clearConflict(this, state)
      const refreshed = await refreshConfigList(state, this)
      if (refreshed) showError('配置已分類')
    } catch (e) {
      if (!isCurrentConfigOperation(state, operationVersion)) return
      handleConfigError(this, e, conflict)
    }
  },

  async onConfigRetry() {
    const state = getState(this)
    if (state.authStatus !== 'authenticated') return
    if (!canStartConfig(this, state)) return
    if (state.retryLoadConfigId && this.data.configListState !== 'error') {
      await checkUnsavedAndProceed(this, { type: 'load', targetConfigId: state.retryLoadConfigId })
      return
    }
    await refreshConfigList(state, this, true)
  },

  // ── Config: New ──

  onConfigNew() {
    checkUnsavedAndProceed(this, { type: 'new' })
  },

  // ── Config: Save ──

  async onConfigSave() {
    const state = getState(this)
    if (!canStartConfig(this, state)) return

    // If guest, login first
    if (state.authStatus === 'guest') {
      const ok = await performLogin(this)
      if (!ok || !isCurrentPageState(this, state)) return
      // After login with dirty state, save-as flow
      if (state.isDirty) {
        openNameModal(this, 'saveAs')
        return
      }
      await onAfterLogin(this)
      return
    }

    // If new config, go to save-as
    if (!state.activeConfigId) {
      openNameModal(this, 'saveAs')
      return
    }

    // Overwrite existing
    const conflict = captureConflict(state, 'update')
    try {
      if (await saveChanges(this, state, { type: 'update' })) {
        clearConflict(this, state)
        this.collapseConfig()
        showError('已保存')
      }
    } catch (e) {
      handleConfigError(this, e, conflict)
    }
  },

  // ── Config: Save As ──

  async onConfigSaveAs() {
    const state = getState(this)
    if (!canStartConfig(this, state) || state.authStatus === 'loading') return
    if (
      state.authStatus === 'guest' &&
      (!(await performLogin(this)) || !isCurrentPageState(this, state))
    )
      return
    // 另存直接複製目前編輯，不先覆寫或還原原件。
    dismissPrompt(this, state)
    openNameModal(this, 'saveAs')
  },

  onConfigRename() {
    const state = getState(this)
    if (this.data.configStatus === 'unconfirmed' || !canStartConfig(this, state)) return
    if (!state.activeConfigId) {
      showError('請先保存配置')
      return
    }
    checkUnsavedAndProceed(this, { type: 'rename' })
  },

  // ── Config: Delete ──

  onConfigDelete() {
    const state = getState(this)
    if (this.data.configStatus === 'unconfirmed' || !canStartConfig(this, state)) return
    if (!state.activeConfigId) {
      showError('沒有可刪除的配置')
      return
    }
    const target = configTarget(state)
    state.prompt = target
    wx.showModal({
      title: '確認刪除',
      content: `確定要刪除「${state.configName}」嗎？此操作無法復原。`,
      confirmText: '刪除',
      confirmColor: '#e74c3c',
      success: (res) => {
        if (
          !isCurrentPageState(this, state) ||
          state.prompt !== target ||
          !matchesTarget(this, state, target)
        )
          return
        state.prompt = undefined
        if (res.confirm) void checkUnsavedAndProceed(this, { type: 'delete' })
      },
    })
  },

  // ── Name modal ──

  onConfigNameInput(event: WechatMiniprogram.Input) {
    this.setData({ modalInputValue: event.detail.value ?? '' })
  },

  async onConfigModalConfirm(event?: WechatMiniprogram.BaseEvent) {
    const state = pageStateByInstance.get(this)
    if (!state) return
    const action = this.data.modalAction
    if (!this.data.showNameModal || !matchesTarget(this, state)) return
    const target = state.prompt!
    const inputValue = event ? eventDataset(event).value : this.data.modalInputValue
    const nameResult = validateConfigName(typeof inputValue === 'string' ? inputValue : '')
    if (!nameResult.ok || !nameResult.name) {
      showError(nameResult.message ?? '請輸入配置名稱')
      return
    }
    const name = nameResult.name

    this.setData({ showNameModal: false })
    state.prompt = undefined
    if (action === 'saveAs') {
      if (state.configList.length >= MAX_CONFIGS_PER_SCOPE) {
        showError(`此類型已達 ${MAX_CONFIGS_PER_SCOPE} 套配置上限`)
        return
      }
      try {
        const operationVersion = await saveChanges(this, state, { type: 'saveAs', name })
        if (!operationVersion) return
        if (!state.pendingAction) this.collapseConfig()
        clearConflict(this, state)
        const refreshed = await refreshConfigList(state, this)
        if (!refreshed || !isCurrentConfigOperation(state, operationVersion)) return
        await resolvePendingAction(this)
        showError('已保存為新配置')
      } catch (e) {
        handleConfigError(this, e)
      }
      return
    }
    if (action !== 'rename' || !target.configId) return
    const configId = target.configId
    const conflict = captureConflict(state, 'rename')
    const operationVersion = beginConfigOperation(state)
    try {
      const record = await requestConfig(this, state, 'renaming', () =>
        state.configService.renameConfig(CONFIG_SCOPE, configId, target.version, name),
      )
      if (!isCurrentPageState(this, state) || !sameConfig(state, target)) return
      if (record.configId !== configId || record.scope !== CONFIG_SCOPE)
        throw new FleetConfigError('network', '改名回應與配置不符，請重新核對')
      clearConflict(this, state)
      state.configName = record.name
      state.configVersion = record.version
      syncConfigRecordToList(this, state, record)
      this.setData({ configName: record.name })
      if (await refreshConfigList(state, this)) showError('已重命名')
    } catch (e) {
      if (isCurrentConfigOperation(state, operationVersion)) handleConfigError(this, e, conflict)
    }
  },

  onConfigModalCancel() {
    dismissPrompt(this, getState(this))
  },

  async onUnsavedGuardSave() {
    const state = getState(this)
    if (!state.pendingAction || !this.data.showUnsavedGuard || !matchesTarget(this, state)) return
    if (!state.activeConfigId) {
      this.setData({ pendingAction: state.pendingAction, showUnsavedGuard: false })
      openNameModal(this, 'saveAs')
      return
    }
    const conflict = captureConflict(state, 'update')
    const pending = state.pendingAction
    try {
      const version = await saveChanges(this, state, { type: 'update' })
      if (!version || state.pendingAction !== pending || !isCurrentConfigOperation(state, version))
        return
      clearConflict(this, state)
      state.prompt = undefined
      showError('已保存')
      await resolvePendingAction(this)
    } catch (e) {
      dismissPrompt(this, state)
      handleConfigError(this, e, conflict)
    }
  },

  onUnsavedGuardDiscard() {
    const state = getState(this)
    const pending = state.pendingAction
    if (!pending || !this.data.showUnsavedGuard || !matchesTarget(this, state)) return
    // 切換隊伍時保留草稿，直到目標配置載入成功。
    if (state.saveUnconfirmed && (pending.type === 'delete' || pending.type === 'rename')) {
      showError('請先重新載入原配置，核對版本後再操作')
      return
    }
    const waitForLoad = pending.type === 'load'
    if (pending.type !== 'share' && !waitForLoad && !restoreSavedFleetState(this, state)) return
    state.prompt = undefined
    void resolvePendingAction(this)
  },

  onUnsavedGuardCancel() {
    dismissPrompt(this, getState(this))
  },

  onConflictReload() {
    handleConflictReload(this).catch(() => {})
  },

  onConflictForceOverwrite() {
    return handleConflictForceOverwrite(this)
  },

  updateOwnership() {
    const state = pageStateByInstance.get(this)
    if (!state || state.hidden || state.unloaded) return
    const { excluded, owned, ready, fresh, status, key, version, syncState } = ownership.snapshot()
    if (state.denied) {
      state.ownershipRefreshing = false
      this.setData({ accountCheck: '雲端無法確認配置存取權，請重新登入' })
      return
    }
    const needsAuth = !!state.configVisit && !inVisit(state.configVisit)
    if (
      (state.verifiedOwner && state.verifiedOwner !== key) ||
      (needsAuth && !state.verifiedOwner)
    ) {
      state.ownershipRefreshing = false
      this.setData({
        accountCheck: key ? '微信帳號已切換，請返回後重新進入' : '暫時無法確認身分，請重試',
        ownershipUnknown: true,
        proposalPreview: null,
      })
      state.proposal = null
      return
    }
    if (key) {
      state.verifiedOwner = key
      state.exitGuard.bindOwner(key)
    }
    const signIn = state.authStatus === 'guest' || needsAuth
    if (signIn && key && ownership.verified() && state.configService.useVerifiedOwner(key)) {
      state.authStatus = 'authenticated'
      state.configVisit = foreground()
      this.setData({ authStatus: 'authenticated' })
      void refreshExpandedConfigs(this, state)
    } else if (needsAuth) void refreshExpandedConfigs(this, state)
    const stamp = JSON.stringify([key, version, syncState === 'conflict'])
    const changed = state.ownershipStamp !== undefined && state.ownershipStamp !== stamp
    state.ownershipStamp = stamp
    state.ownershipRefreshing = false
    this.setData({
      accountCheck: '',
      ownershipUnknown: !ready || syncState === 'conflict',
      ownershipLabel:
        syncState === 'conflict'
          ? '名單需核對，點此處理'
          : ready
            ? owned.length +
              ' / ' +
              (excluded.length + owned.length) +
              (fresh.length ? ' · NEW' : '') +
              (status.includes('重試') ? ' · 本機' : '')
            : '名單讀取失敗，點此重試',
    })
    if (!changed && state.unownedOfficerIds.join() === excluded.join()) {
      preloadFleetAd(this)
      return
    }
    state.unownedOfficerIds = excluded
    cancelCalculation(this, state, '持有名單已變更，請重新計算')
    state.proposal = null
    void render(this)
  },
  resolveOwnership(event: WechatMiniprogram.BaseEvent) {
    const state = getState(this)
    if (state.ownershipRefreshing) return
    const { id, action } = event.currentTarget.dataset
    const item = this.data.ownershipIssues.find((i) => i.id === id)
    if (!item || action === 'keep') {
      this.setData({ showOwnershipIssues: false })
      return
    }
    if (action === 'unlock') {
      applyResult(this, unlockOfficer(state.fleet, item.shipId, id))
      void render(this)
    } else if (!item.blocked) {
      if (!ownership.snapshot().ready) {
        showError('名單讀取失敗，請先重試')
        return
      }
      state.ownershipRefreshing = true
      void ownership.edit([item.id], true).then(() => {
        this.updateOwnership()
        if (!state.unloaded && !this.data.ownershipIssues.length)
          this.setData({ showOwnershipIssues: false })
      })
    }
    if (!this.data.ownershipIssues.length) this.setData({ showOwnershipIssues: false })
  },
  retryAccount() {
    const state = getState(this)
    if (state.ownershipRefreshing || state.hidden || !this.data.accountCheck) return
    state.ownershipRefreshing = true
    this.setData({ accountCheck: '正在確認身分…' })
    void ownership.refresh(true).then(async () => {
      if (state.hidden || state.unloaded) return
      if (
        state.denied &&
        state.verifiedOwner &&
        state.verifiedOwner === ownership.snapshot().key &&
        ownership.verified()
      ) {
        if (await performLogin(this)) {
          state.denied = false
          this.setData({ configName: state.configName, activeConfigId: state.activeConfigId })
        }
      }
      this.updateOwnership()
    })
  },

  onShow() {
    this.setData({ remainingCalculations: credits() })
    const state = pageStateByInstance.get(this)
    if (state) {
      state.hidden = false
      const pendingOpen = state.pendingOpen
      state.pendingOpen = undefined
      state.exitGuard.setVisible(true)
      const canReuse = ownership.reusable()
      if (state.configVisit && !inVisit(state.configVisit)) {
        state.configList = []
        state.unclassifiedConfigs = []
        this.setData({
          configList: [],
          unclassifiedConfigs: [],
          configListState: 'idle',
          configListError: null,
        })
      }
      if (
        (state.verifiedOwner && state.verifiedOwner !== ownership.snapshot().key) ||
        (state.configVisit && !inVisit(state.configVisit))
      ) {
        state.configListRequestVersion++
        state.configOperationVersion++
        this.setData({ accountCheck: '正在確認身分…' })
      }
      if (
        pendingOpen &&
        inVisit(pendingOpen) &&
        state.authStatus === 'authenticated' &&
        !this.data.accountCheck
      ) {
        void onAfterLogin(this)
      }
      if (canReuse) {
        this.updateOwnership()
        return
      }
      state.ownershipRefreshing = true
      this.setData({ ownershipLabel: '同步中', ownershipIssues: [], showOwnershipIssues: false })
      void ownership.refresh().then(() => this.updateOwnership())
    }
  },

  onHide() {
    const state = getState(this)
    state.hidden = true
    releaseFleetAd(this)
    // 離頁只中止讀取，已送出的寫入仍要核對回執。
    if (this.data.configBusy === 'loading') invalidateAfterEdit(this, state)
    else dismissPrompt(this, state)
    if (state.shareIsCurrent) clearSharePreview(this, state)
    state.exitGuard.setVisible(false)
    cancelCalculation(this, state, '已離開頁面，目前編隊未變更')
  },

  onUnload() {
    const state = getState(this)
    state.unloaded = true
    releaseFleetAd(this, true)
    state.stopAccessWatch?.()
    state.exitGuard.unload(state.isDirty ? state.fleet : null, state.currentShipId)
    state.calculationTaskId += 1
    state.calculationRunner.dispose()
    state.calculationIsCurrent = null
    state.configListRequestVersion += 1
    state.conflictContext = null
    invalidateConfigOperation(state)
    pageStateByInstance.delete(this)
  },

  onConflictCancel() {
    clearConflict(this, getState(this))
  },

  // ── Prevent tap-through for native input inside modals ──

  onNoop() {
    // Intentionally empty — stops event bubbling for catchtap
  },

  // ── Existing fleet operations ──

  retryAssetLoading() {
    const state = getState(this)
    if (state.assetRetryCount >= 1) return Promise.resolve()
    state.assetRetryCount += 1
    this.setData({ failedPortraitImages: {}, failedSkillImages: {} })
    return render(this)
  },

  onImageError(event: WechatMiniprogram.BaseEvent) {
    const dataset = eventDataset(event)
    const kind = dataset.kind
    const id = dataset.id
    if ((kind !== 'portrait' && kind !== 'skill') || typeof id !== 'string' || !id) return

    if (kind === 'portrait') {
      this.setData({
        assetReady: true,
        assetLoadError: null,
        failedPortraitImages: { ...this.data.failedPortraitImages, [id]: true },
      })
      return
    }

    this.setData({
      assetReady: true,
      assetLoadError: null,
      failedSkillImages: { ...this.data.failedSkillImages, [id]: true },
    })
  },

  onShipTabTap(event: WechatMiniprogram.BaseEvent) {
    const shipId = eventDataset(event).id
    if (typeof shipId !== 'string') return
    const state = getState(this)
    if (!state.fleet.ships.some((ship) => ship.id === shipId)) return
    cancelCalculation(this, state, '目標船已變更，請重新計算')
    state.currentShipId = shipId
    if (state.isDirty) state.exitGuard.update(state.fleet, shipId)
    state.manualSkillId = null
    this.setData({ showTargetPicker: false, resumeTargetPickerAfterSkillSheet: false })
    render(this)
  },

  onModeTap(event: WechatMiniprogram.BaseEvent) {
    const mode = eventDataset(event).mode
    if (mode !== 'manual' && mode !== 'auto') return
    const state = getState(this)
    applyResult(this, setShipMode(state.fleet, state.currentShipId, mode))
    this.setData({ showTargetPicker: false, resumeTargetPickerAfterSkillSheet: false })
    render(this)
  },

  onSkillKindTap(event: WechatMiniprogram.BaseEvent) {
    const kind = eventDataset(event).kind
    if (kind !== 'all' && kind !== 'active' && kind !== 'passive') return
    const state = getState(this)
    state.manualFilters = { ...state.manualFilters, kind, categoryId: null }
    state.manualSkillLimit = MANUAL_SKILL_WINDOW_SIZE
    render(this)
  },

  onSkillCategoryTap(event: WechatMiniprogram.BaseEvent) {
    const categoryId = eventDataset(event).id
    if (typeof categoryId !== 'string') return
    const state = getState(this)
    state.manualFilters = { ...state.manualFilters, categoryId: categoryId || null }
    state.manualSkillLimit = MANUAL_SKILL_WINDOW_SIZE
    render(this)
  },

  onSkillSearchInput(event: WechatMiniprogram.Input) {
    const state = getState(this)
    state.manualFilters = { ...state.manualFilters, searchText: event.detail.value ?? '' }
    state.manualSkillLimit = MANUAL_SKILL_WINDOW_SIZE
    render(this)
  },

  onSkillListReachEnd() {
    const state = getState(this)
    if (!this.data.manualSkillHasMore) return
    state.manualSkillLimit += MANUAL_SKILL_WINDOW_SIZE
    render(this)
  },

  onSkillTap(event: WechatMiniprogram.BaseEvent) {
    const skillId = eventDataset(event).id
    if (typeof skillId !== 'string') return
    const state = getState(this)
    const skill = state.skills[skillId]
    if (!skill) return
    const fleetSkill = state.officers.flatMap((o) => o.skills).find((r) => r.skillId === skillId)
    const kind: 'active' | 'passive' = fleetSkill?.kind === 'active' ? 'active' : 'passive'
    const sheet = buildSkillSheet(skill, kind)
    this.setData({
      sheetSkill: sheet,
      showTargetPicker: false,
      resumeTargetPickerAfterSkillSheet: this.data.showTargetPicker,
    })
  },

  onSheetDismiss() {
    if (!pageStateByInstance.has(this)) return
    this.setData({
      sheetSkill: null,
      showTargetPicker: this.data.resumeTargetPickerAfterSkillSheet,
      resumeTargetPickerAfterSkillSheet: false,
    })
  },

  onReverseLookup() {
    const skillId = this.data.sheetSkill?.id
    if (!skillId) return
    this.setData({
      sheetSkill: null,
      showTargetPicker: false,
      resumeTargetPickerAfterSkillSheet: false,
    })
    wx.navigateTo({ url: `/pages/catalog/index?skillId=${skillId}` })
  },

  onSkillSelect(event: WechatMiniprogram.BaseEvent) {
    const skillId = eventDataset(event).id
    if (typeof skillId !== 'string') return
    const state = getState(this)
    const current = state.fleet.ships.find((ship) => ship.id === state.currentShipId)!
    if (current.mode === 'manual') {
      state.manualSkillId = skillId
      render(this)
      return
    }
    const result = assignSkillToFirstOpenTarget(state.fleet, current.id, skillId)
    applyResult(this, result)
    if (!result.error) {
      this.setData({ showTargetPicker: false, resumeTargetPickerAfterSkillSheet: false })
    }
    render(this)
  },

  onTargetLevelBlur(event: WechatMiniprogram.Input) {
    const targetId = eventDataset(event).id
    if (typeof targetId !== 'string') return
    const level = Number(event.detail.value?.trim())
    if (!Number.isInteger(level) || level < 1 || level > 10) {
      showError(resultMessage['invalid-target-level'])
      render(this)
      return
    }
    const state = getState(this)
    const current = state.fleet.ships.find((ship) => ship.id === state.currentShipId)!
    const targets = current.targets.map((target) =>
      target.id === targetId ? { ...target, targetLevel: level } : target,
    )
    updateTargets(this, targets)
  },

  onAddTarget() {
    const state = getState(this)
    const current = state.fleet.ships.find((ship) => ship.id === state.currentShipId)!
    const hasEmptyTarget = current.targets.some((target) => target.skillId === null)
    if (current.targets.length >= MAX_TARGETS_PER_SHIP && !hasEmptyTarget) {
      showError(resultMessage['target-limit'])
      return
    }
    this.setData({ expanded: false, showTargetPicker: true })
  },

  onTargetPickerClose() {
    this.setData({ showTargetPicker: false, resumeTargetPickerAfterSkillSheet: false })
  },

  onRemoveTarget(event: WechatMiniprogram.BaseEvent) {
    const targetId = eventDataset(event).id
    if (typeof targetId !== 'string') return
    const state = getState(this)
    const current = state.fleet.ships.find((ship) => ship.id === state.currentShipId)!
    updateTargets(
      this,
      current.targets.filter((target) => target.id !== targetId),
    )
  },

  onToggleBattleShip(event: WechatMiniprogram.BaseEvent) {
    const id = eventDataset(event).id
    const state = getState(this)
    if (typeof id !== 'string' || !this.data.battleShipOptions.some((s) => s.id === id)) return
    cancelCalculation(this, state, '計算範圍已變更，請重新計算')
    state.proposal = null
    state.omittedShipIds = state.omittedShipIds.includes(id)
      ? state.omittedShipIds.filter((item) => item !== id)
      : [...state.omittedShipIds, id]
    render(this)
  },

  onCopyTargetsOpen() {
    const state = getState(this)
    if (!this.data.canCopyTargets || this.data.isCalculating) return
    state.copyingFrom = { fleet: state.fleet, shipId: state.currentShipId }
    this.setData({
      copyOptions: state.fleet.ships
        .filter((s) => s.id !== state.currentShipId)
        .map(({ id, label }) => ({ id, label, selected: false })),
      copyCount: 0,
    })
  },

  onCopyTargetsCancel() {
    getState(this).copyingFrom = null
    this.setData({ copyOptions: [], copyCount: 0 })
  },

  onCopyTargetToggle(event: WechatMiniprogram.BaseEvent) {
    const id = eventDataset(event).id
    const copyOptions = this.data.copyOptions.map((o) =>
      o.id === id ? { ...o, selected: !o.selected } : o,
    )
    this.setData({ copyOptions, copyCount: copyOptions.filter((o) => o.selected).length })
  },

  onCopyTargetsConfirm() {
    const state = getState(this)
    const source = state.copyingFrom
    if (
      !source ||
      source.fleet !== state.fleet ||
      source.shipId !== state.currentShipId ||
      this.data.isCalculating
    )
      return
    const destinations = this.data.copyOptions.filter((o) => o.selected).map((o) => o.id)
    if (!destinations.length) return
    const next = copyBattleTargets(state.fleet, source.shipId, destinations)
    applyResult(this, next)
    if (!next.error) {
      state.copyingFrom = null
      state.omittedShipIds = state.omittedShipIds.filter((id) => !destinations.includes(id))
      wx.showToast({ title: '已複製至 ' + destinations.length + ' 艘船', icon: 'none' })
    }
    render(this)
  },

  async onRecalculate(): Promise<void> {
    const state = getState(this)
    if (this.data.accountCheck) return
    if (state.ownershipRefreshing) {
      showError('正在同步持有名單，請稍候')
      return
    }
    if (state.hidden || state.unloaded || this.data.isCalculating || this.data.watchingAd) return
    if (this.data.remainingCalculations === null) {
      const remainingCalculations = credits()
      this.setData({ remainingCalculations })
      if (remainingCalculations === null) showError('無法讀取次數，請檢查本機儲存空間')
      return
    }
    if (state.ownershipStamp !== undefined && ownership.verified()) {
      this.updateOwnership()
      if (this.data.accountCheck) return
    } else if (state.ownershipStamp !== undefined) {
      const baseline = fleetStateFingerprint(state.fleet)
      state.ownershipRefreshing = true
      await ownership.refresh()
      if (state.hidden || state.unloaded || pageStateByInstance.get(this) !== state) return
      this.updateOwnership()
      if (this.data.accountCheck || baseline !== fleetStateFingerprint(state.fleet)) return
    }
    const current = state.fleet.ships.find((ship) => ship.id === state.currentShipId)!
    if (!this.data.canRecalculate) {
      showError(this.data.recalculateDisabledReason)
      return
    }
    if (this.data.ownershipUnknown) {
      showError('請點「我的航海士」重試，確認持有名單後再自動配隊')
      return
    }
    if (this.data.ownershipIssues.length) {
      this.setData({ showOwnershipIssues: true })
      return
    }
    const credit = beginCreditUse()
    if (credit === null) {
      this.setData({ remainingCalculations: null })
      showError('無法讀取次數，請檢查本機儲存空間')
      return
    }
    if (credit === 0) {
      const before = fleetStateFingerprint(state.fleet)
      this.setData({ watchingAd: true, remainingCalculations: 0 })
      const reward = await watchForCredits(
        () =>
          isCurrentPageState(this, state) &&
          !state.hidden &&
          !state.denied &&
          !this.data.accountCheck &&
          state.verifiedOwner === ownership.snapshot().key,
        this,
      )
      if (!isCurrentPageState(this, state)) return
      this.setData({ watchingAd: false })
      if (reward === 'storage-error') showError('無法保存次數，請檢查本機儲存空間')
      if (reward !== 'granted') return
      this.setData({ remainingCalculations: 10 })
      if (
        state.hidden ||
        before !== fleetStateFingerprint(state.fleet) ||
        state.ownershipRefreshing
      )
        return
      return this.onRecalculate()
    }
    const input = batchInput(state)
    const taskId = ++state.calculationTaskId
    const baseline = fleetStateFingerprint(state.fleet)
    const officers = state.officers
    const mode = current.mode
    const isCurrent = (): boolean =>
      pageStateByInstance.get(this) === state &&
      !state.hidden &&
      !state.unloaded &&
      state.calculationTaskId === taskId &&
      state.officers === officers &&
      state.omittedShipIds === input.omittedShipIds &&
      state.unownedOfficerIds === input.unownedOfficerIds &&
      state.currentShipId === current.id &&
      state.fleet.ships.find((s) => s.id === current.id)?.mode === mode &&
      fleetStateFingerprint(state.fleet) === baseline
    state.calculationIsCurrent = isCurrent
    state.proposal = null
    this.setData({
      isCalculating: true,
      calculation: createFleetCalculationView(),
      proposalPreview: null,
    })
    try {
      const outcome = await state.calculationRunner.start({
        // 整份有效輸入只在任務邊界序列化，包含實際貢獻、目標順序與基線。
        key: () => buildFleetCalculationKey('battle', input, mode),
        create: () => createBattleBatchCalculation(input),
        isCurrent,
        onProgress: (calculation) => {
          if (isCurrent()) this.setData({ calculation })
        },
      })
      if (!isCurrent()) {
        if (state.calculationTaskId === taskId && !state.unloaded) {
          cancelCalculation(this, state, '條件已變更，請重新計算')
        }
        return
      }
      if (outcome.status === 'completed') {
        const preview = buildBattlePreview(state, outcome.value)
        if (state.ownershipStamp !== undefined) this.updateOwnership()
        if (!isCurrent() || this.data.accountCheck) return
        const remainingCalculations = credit.spend()
        this.setData({ remainingCalculations })
        if (remainingCalculations === null) throw new Error('無法核對次數')
        state.proposal = outcome.value
        this.setData({ proposalPreview: preview, calculation: null })
      } else if (outcome.status === 'error') {
        this.setData({ calculation: createFleetCalculationView('error', '目前編隊未變更，請重試') })
      } else {
        this.setData({
          calculation: createFleetCalculationView('cancelled', '目前編隊未變更，可重新計算'),
        })
      }
    } catch {
      if (isCurrent())
        this.setData({ calculation: createFleetCalculationView('error', '目前編隊未變更，請重試') })
    } finally {
      credit.release()
      if (
        pageStateByInstance.get(this) === state &&
        !state.unloaded &&
        state.calculationTaskId === taskId
      ) {
        state.calculationIsCurrent = null
        this.setData({ isCalculating: false })
        if (!state.hidden) preloadFleetAd(this)
      }
    }
  },

  onCancelCalculation() {
    cancelCalculation(this, getState(this))
  },

  onProposalCancel() {
    const state = getState(this)
    state.proposal = null
    this.setData({ proposalPreview: null })
  },

  onProposalApply() {
    const state = getState(this)
    if (this.data.accountCheck) return
    if (state.ownershipRefreshing) {
      showError('正在同步持有名單，請稍候')
      return
    }
    const proposal = state.proposal
    if (!proposal || state.hidden || state.unloaded) return
    if (state.ownershipStamp !== undefined && ownership.verified()) {
      this.updateOwnership()
      if (state.proposal !== proposal || this.data.accountCheck) return
    } else if (state.ownershipStamp !== undefined) {
      state.ownershipRefreshing = true
      void ownership.refresh().then(() => {
        if (state.hidden || state.unloaded || pageStateByInstance.get(this) !== state) return
        this.updateOwnership()
        if (!ownership.verified() || state.proposal !== proposal) {
          showError('名單已變更或尚未同步，請核對後重算')
          return
        }
        this.onProposalApply()
      })
      return
    }

    const snapshot = cloneFleetState(state.fleet)
    const result = applyBattleBatch(batchInput(state), proposal)
    if (result.error) {
      showError(
        result.error === 'invalid-recommendation'
          ? '目前編隊已變更或方案無法套用，請重新計算方案'
          : (resultMessage[result.error] ?? '方案套用失敗'),
      )
      return
    }

    cancelCalculation(this, state, '編隊已變更，請重新計算')
    state.fleet = result.state
    state.undoFleetState = snapshot
    state.proposal = null
    updateDirty(this, state)
    render(this)
  },

  onUndoProposal() {
    const state = getState(this)
    if (!state.undoFleetState) return
    cancelCalculation(this, state, '編隊已變更，請重新計算')
    state.fleet = cloneFleetState(state.undoFleetState)
    state.undoFleetState = null
    state.proposal = null
    updateDirty(this, state)
    render(this)
  },

  onUndoDismiss() {
    const state = getState(this)
    state.undoFleetState = null
    this.setData({ canUndoProposal: false })
  },

  onOfficerSelect(event: WechatMiniprogram.BaseEvent) {
    const officerId = eventDataset(event).id
    if (typeof officerId !== 'string') return
    const state = getState(this)
    const result = addOfficerToShip(state.fleet, state.currentShipId, officerId)
    if (result.error !== 'officer-occupied' || !result.fromShipId) {
      applyResult(this, result)
      render(this)
      return
    }
    wx.showModal({
      title: '確認移動航海士',
      content: `此航海士目前在${result.fromShipId.replace('ship-', '')}號船，移動後原船需要重新檢查。`,
      confirmText: '確認移動',
      success: (modalResult) => {
        if (!modalResult.confirm) return
        const next = moveOfficerToShip(
          getState(this).fleet,
          result.fromShipId!,
          getState(this).currentShipId,
          officerId,
        )
        applyResult(this, next)
        render(this)
      },
    })
  },

  onOfficerRemove(event: WechatMiniprogram.BaseEvent) {
    const officerId = eventDataset(event).id
    if (typeof officerId !== 'string') return
    const state = getState(this)
    applyResult(this, removeOfficerFromShip(state.fleet, state.currentShipId, officerId))
    render(this)
  },

  onOfficerLock(event: WechatMiniprogram.BaseEvent) {
    const officerId = eventDataset(event).id
    if (typeof officerId !== 'string') return
    const state = getState(this)
    const ship = state.fleet.ships.find((item) => item.id === state.currentShipId)!
    const result = ship.lockedOfficerIds.includes(officerId)
      ? unlockOfficer(state.fleet, state.currentShipId, officerId)
      : lockOfficer(state.fleet, state.currentShipId, officerId)
    applyResult(this, result)
    render(this)
  },

  onBanOfficer(event: WechatMiniprogram.BaseEvent) {
    const officerId = eventDataset(event).id
    if (typeof officerId !== 'string') return
    const state = getState(this)
    applyResult(this, excludeOfficerFromShip(state.fleet, state.currentShipId, officerId))
    render(this)
  },

  onUnbanOfficer(event: WechatMiniprogram.BaseEvent) {
    const officerId = eventDataset(event).id
    if (typeof officerId !== 'string') return
    const state = getState(this)
    applyResult(this, unbanOfficer(state.fleet, officerId))
    render(this)
  },
})
