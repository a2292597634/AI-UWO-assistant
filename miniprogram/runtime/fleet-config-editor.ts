import type { FleetState } from '../contracts/battle-fleet'
import {
  type ClassifiedConfigScope,
  type FleetConfigRecord,
  type FleetConfigSummary,
  serializeFleetState,
} from '../contracts/fleet-config'
import { cloneFleetState } from '../domain/fleet-proposal'
import type { FleetConfigConflict } from '../domain/fleet-config-conflict'
import {
  deriveConfigStatus,
  type PendingFleetAction,
} from '../presenters/config-management-presenter'
import { FleetConfigError, type FleetConfigService } from './fleet-config-service'
import { foreground, inVisit } from './foreground'

export function mostRecentFirst(list: readonly FleetConfigSummary[]) {
  return [...list].sort((a, b) => Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt))
}

export type ConfigBusy = '' | 'loading' | 'saving' | 'deleting' | 'renaming'

interface Page {
  data: {
    configBusy: ConfigBusy
    accountCheck: string
    showNameModal: boolean
    showUnsavedGuard: boolean
    pendingAction: PendingFleetAction | null
  }
  setData(data: Record<string, unknown>): void
}

export interface ConfigEditor {
  activeConfigId: string | null
  configName: string
  configVersion: number
  configOperationVersion: number
  configService: FleetConfigService
  fleet: FleetState
  savedFleetState: string | null
  retryLoadConfigId: string | null
  isDirty: boolean
  conflictContext: FleetConfigConflict | null
  pendingAction: PendingFleetAction | null
  hidden: boolean
  unloaded: boolean
  denied?: boolean
  prompt?: ConfigTarget
  request?: ConfigTarget
  saveUnconfirmed?: boolean
}

// 確認對象只留在頁面實例，不透過 setData 傳遞前台身分或操作權限。
export function configTarget(state: ConfigEditor) {
  return {
    configId: state.activeConfigId,
    name: state.configName,
    version: state.configVersion,
    operation: state.configOperationVersion,
    visit: foreground(),
  }
}
type ConfigTarget = ReturnType<typeof configTarget>

export function editorStatus(state: ConfigEditor) {
  if (state.activeConfigId && state.saveUnconfirmed && !state.isDirty) return 'unconfirmed'
  return deriveConfigStatus(state.isDirty, state.activeConfigId ?? '')
}

export function canStartConfig(page: Page, state: ConfigEditor, load = false) {
  return (
    !state.unloaded &&
    !state.hidden &&
    !state.denied &&
    !page.data.accountCheck &&
    (!state.request || (load && page.data.configBusy === 'loading'))
  )
}

// 改選後再詢問未保存修改，避免舊讀取鎖住新提示，或回覆晚到時清掉草稿。
export function shouldLoadSelection(page: Page, state: ConfigEditor, id: string) {
  if (!canStartConfig(page, state, true)) return false
  if (state.request) invalidateAfterEdit(page, state)
  if (id !== state.activeConfigId) return true
  if (!state.saveUnconfirmed) {
    state.retryLoadConfigId = null
    page.setData({ configLoadError: null })
  }
  page.setData({ expanded: false })
  return false
}

export function canAcceptDraft(
  page: Page,
  state: ConfigEditor & {
    authStatus: 'guest' | 'loading' | 'authenticated'
    verifiedOwner?: string
  },
  owner: string | undefined,
) {
  return (
    canStartConfig(page, state) &&
    state.configOperationVersion === 0 &&
    !state.isDirty &&
    state.authStatus !== 'loading' &&
    (state.verifiedOwner ? state.verifiedOwner === owner : state.authStatus === 'guest')
  )
}

export function sameConfig(state: ConfigEditor, target: ConfigTarget) {
  return (
    !state.unloaded &&
    !state.denied &&
    inVisit(target.visit) &&
    target.configId === state.activeConfigId &&
    target.version === state.configVersion &&
    target.name === state.configName
  )
}

export function matchesTarget(page: Page, state: ConfigEditor, target = state.prompt) {
  return (
    !!target &&
    canStartConfig(page, state) &&
    sameConfig(state, target) &&
    target.operation === state.configOperationVersion
  )
}

export function dismissPrompt(page: Page, state: ConfigEditor) {
  state.prompt = undefined
  state.pendingAction = null
  if (page.data.showNameModal || page.data.showUnsavedGuard || page.data.pendingAction)
    page.setData({ showNameModal: false, showUnsavedGuard: false, pendingAction: null })
}

export function beginConfigOperation(state: ConfigEditor) {
  state.conflictContext = null
  return ++state.configOperationVersion
}

export function invalidateAfterEdit(page: Page, state: ConfigEditor) {
  state.configOperationVersion++
  dismissPrompt(page, state)
  // 舊讀取已不會套用，立即讓使用者改選。仍在等待的寫入必須保留互斥。
  if (page.data.configBusy === 'loading') {
    state.request = undefined
    page.setData({ configBusy: '' })
  }
}

// 連續選取只由最後一次載入解除忙碌。超時只結束本機等待，不能自動重送寫入。
export async function requestConfig<T>(
  page: Page,
  state: ConfigEditor,
  kind: Exclude<ConfigBusy, ''>,
  start: () => Promise<T>,
) {
  const request = configTarget(state)
  state.request = request
  page.setData({ configBusy: kind })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      start(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new FleetConfigError('network', '配置操作逾時，請重新核對雲端狀態')),
          15000,
        )
      }),
    ])
  } catch (error) {
    // 雲端可能已改名或刪除。保留原目標供重新核對，不沿用舊名稱及版本再次刪改。
    if (
      (kind === 'renaming' || kind === 'deleting') &&
      error instanceof FleetConfigError &&
      error.code === 'network' &&
      !state.unloaded &&
      !state.denied &&
      state.request === request &&
      request.configId === state.activeConfigId
    ) {
      state.saveUnconfirmed = true
      state.retryLoadConfigId = request.configId
      page.setData({
        configLoadError: '未確認操作結果，請重新載入核對',
        configStatus: editorStatus(state),
      })
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (state.request === request) {
      state.request = undefined
      if (!state.unloaded) page.setData({ configBusy: '' })
    }
  }
}

export async function readOverwriteTarget(
  page: Page,
  state: ConfigEditor,
  scope: ClassifiedConfigScope,
  conflict: FleetConfigConflict,
) {
  const list = await requestConfig(page, state, 'loading', () =>
    state.configService.listMyConfigs(scope, true),
  )
  const latest = list.find((item) => item.configId === conflict.configId)
  if (!latest || latest.version < conflict.expectedVersion)
    throw new FleetConfigError('not-found', '目前無法確認原配置，請重新載入')
  return latest
}

export type SaveAction =
  { type: 'update'; confirmedVersion?: number } | { type: 'saveAs'; name: string }

/** 編輯可讓後續動作失效，但同一配置的成功回執仍須推進雲端基線。 */
export async function saveFleet<P extends Page, S extends ConfigEditor>(
  page: P,
  state: S,
  scope: ClassifiedConfigScope,
  action: SaveAction,
  apply: (page: P, state: S, record: FleetConfigRecord) => void,
  sync: (page: P, state: S, record: FleetConfigRecord) => void,
  updateDirty: (page: P, state: S) => void,
) {
  if (!canStartConfig(page, state)) return
  const configId = state.activeConfigId
  if (action.type === 'update' && !configId) return
  const operation = beginConfigOperation(state)
  const source = configTarget(state)
  const fleetState = cloneFleetState(state.fleet)
  const previous = state.saveUnconfirmed
  state.saveUnconfirmed = true
  let record: FleetConfigRecord
  try {
    record = await requestConfig(page, state, 'saving', () =>
      action.type === 'saveAs'
        ? state.configService.saveAsConfig(scope, action.name, fleetState)
        : state.configService.updateConfig({
            scope,
            configId: configId!,
            // 即使用戶選擇覆蓋，也只能寫入第二次確認時看到的版本。
            expectedVersion: action.confirmedVersion ?? source.version,
            fleetState,
            force: false,
          }),
    )
  } catch (error) {
    if (state.unloaded || state.denied || !inVisit(source.visit)) return
    // 衝突、消失或結果不明時，舊基線已不足以證明目前內容曾保存。
    if (
      error instanceof FleetConfigError &&
      !['network', 'not-found', 'conflict'].includes(error.code)
    )
      state.saveUnconfirmed = previous
    if (state.configOperationVersion !== operation) {
      updateDirty(page, state)
      wx.showToast({ title: '保存結果需核對，已保留目前編輯', icon: 'none' })
      return
    }
    throw error
  }
  if (!sameConfig(state, source)) return
  if (record.scope !== scope || (action.type === 'update' && record.configId !== configId))
    throw new FleetConfigError('network', '保存回應與配置不符，請重新核對')
  state.saveUnconfirmed = false
  if (configId && state.retryLoadConfigId === configId) {
    state.retryLoadConfigId = null
    page.setData({ configLoadError: null })
  }
  if (state.configOperationVersion !== operation) {
    state.configVersion = record.version
    state.configName = record.name
    state.activeConfigId = record.configId
    state.savedFleetState = serializeFleetState(record.fleetState)
    page.setData({ activeConfigId: record.configId, configName: record.name })
    sync(page, state, record)
    updateDirty(page, state)
    return
  }
  apply(page, state, record)
  page.setData({ activeConfigId: record.configId, configName: record.name })
  return operation
}
