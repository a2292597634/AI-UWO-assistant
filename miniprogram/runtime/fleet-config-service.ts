import { validRecord, type OwnershipRecord } from '../domain/ownership'
import { localReadOptions, foreground, inVisit, isRecent, type Visit } from './foreground'
import { callSharedCloudFunction } from './shared-cloud-client'
/**
 * Fleet Config Service Adapter
 *
 * The ONLY module in the miniprogram allowed to call wx.cloud.callFunction.
 * Pages receive only this typed service interface — never access CloudBase directly.
 * All ownerUid fields come from the server context; this adapter never sends them.
 */

import { FLEET_CONFIG_FUNCTION_NAME } from './cloudbase-config'
import type {
  ConfigScope,
  FleetConfigRecord,
  FleetConfigSummary,
  FleetConfigErrorCode,
  FleetConfigAction,
} from '../contracts/fleet-config'
import {
  getMaxTargetsPerShip,
  isValidFleetState,
  MAX_CONFIG_NAME_LENGTH,
  SCHEMA_VERSION,
} from '../contracts/fleet-config'
import type { FleetState } from '../contracts/battle-fleet'

// ── Error class ──

export class FleetConfigError extends Error {
  readonly code: FleetConfigErrorCode

  constructor(code: FleetConfigErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export type ClassifiedConfigScope = Exclude<ConfigScope, 'unclassified'>

// ── Result types ──

interface FleetConfigFunctionFailure {
  ok: false
  code: FleetConfigErrorCode
  message: string
}

// ── Service interface ──

export interface UpdateConfigInput {
  scope: ClassifiedConfigScope
  configId: string
  expectedVersion: number
  fleetState: FleetState
  force: boolean
}

export interface FleetConfigService {
  useVerifiedOwner(owner: string): boolean
  authenticate(): Promise<void>
  listMyConfigs(
    scope: ClassifiedConfigScope,
    force?: boolean,
  ): Promise<readonly FleetConfigSummary[]>
  listUnclassifiedConfigs(force?: boolean): Promise<readonly FleetConfigSummary[]>
  loadConfig(scope: ClassifiedConfigScope, configId: string): Promise<FleetConfigRecord>
  createConfig(
    scope: ClassifiedConfigScope,
    name: string,
    fleetState: FleetState,
  ): Promise<FleetConfigRecord>
  updateConfig(input: UpdateConfigInput): Promise<FleetConfigRecord>
  saveAsConfig(
    scope: ClassifiedConfigScope,
    name: string,
    fleetState: FleetState,
  ): Promise<FleetConfigRecord>
  renameConfig(
    scope: ClassifiedConfigScope,
    configId: string,
    version: number,
    name: string,
  ): Promise<FleetConfigRecord>
  deleteConfig(
    scope: ClassifiedConfigScope,
    configId: string,
    expectedVersion: number,
  ): Promise<void>
  setLastUsedConfig(scope: ClassifiedConfigScope, configId: string): Promise<void>
  classifyConfig(
    configId: string,
    expectedVersion: number,
    targetScope: ClassifiedConfigScope,
  ): Promise<FleetConfigRecord>
}

// ── Internal: call the cloud function ──

const SAFE_NETWORK_ERROR_MESSAGE = '伺服器暫時無法處理請求，請稍後再試'
const INVALID_RESPONSE_MESSAGE = '伺服器回應格式無效，請稍後再試'
const ERROR_CODES = new Set<FleetConfigErrorCode>([
  'unauthenticated',
  'not-found',
  'forbidden',
  'name-required',
  'duplicate-name',
  'limit-reached',
  'invalid-state',
  'conflict',
  'network',
  'unknown-action',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))

const isNonEmptyString = (value: unknown, maxLength = 100): value is string =>
  typeof value === 'string' && value.length > 0 && [...value].length <= maxLength

const isConfigScope = (value: unknown): value is ConfigScope =>
  value === 'battle' || value === 'adventure' || value === 'unclassified'

const isValidTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value))

const isValidVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1

const isValidFleetConfigSummary = (value: unknown): value is FleetConfigSummary => {
  if (!isRecord(value)) return false
  if (!hasOnlyKeys(value, ['configId', 'name', 'scope', 'version', 'updatedAt', 'lastUsedAt'])) {
    return false
  }
  return (
    isNonEmptyString(value.configId) &&
    isNonEmptyString(value.name, MAX_CONFIG_NAME_LENGTH) &&
    isConfigScope(value.scope) &&
    isValidVersion(value.version) &&
    isValidTimestamp(value.updatedAt) &&
    isValidTimestamp(value.lastUsedAt)
  )
}

const isValidFleetConfigRecord = (value: unknown): value is FleetConfigRecord => {
  if (!isRecord(value)) return false
  const name = value.name
  const normalizedName = value.normalizedName
  if (
    !hasOnlyKeys(value, [
      'configId',
      'name',
      'normalizedName',
      'scope',
      'fleetState',
      'schemaVersion',
      'version',
      'createdAt',
      'updatedAt',
      'lastUsedAt',
    ])
  ) {
    return false
  }
  if (
    normalizedName !== undefined &&
    (!isNonEmptyString(normalizedName, MAX_CONFIG_NAME_LENGTH) ||
      !isNonEmptyString(name, MAX_CONFIG_NAME_LENGTH) ||
      normalizedName !== name.trim())
  ) {
    return false
  }
  return (
    isNonEmptyString(value.configId) &&
    isNonEmptyString(name, MAX_CONFIG_NAME_LENGTH) &&
    isConfigScope(value.scope) &&
    isValidFleetState(value.fleetState, getMaxTargetsPerShip(value.scope)) &&
    value.schemaVersion === SCHEMA_VERSION &&
    isValidVersion(value.version) &&
    isValidTimestamp(value.createdAt) &&
    isValidTimestamp(value.updatedAt) &&
    isValidTimestamp(value.lastUsedAt)
  )
}

const isValidActionData = (action: FleetConfigAction | 'ownership', value: unknown): boolean => {
  switch (action) {
    case 'ownership':
      return validRecord(value)
    case 'authenticate':
      return (
        isRecord(value) &&
        hasOnlyKeys(value, ['authenticated']) &&
        typeof value.authenticated === 'boolean'
      )
    case 'listMyConfigs':
    case 'listUnclassifiedConfigs':
      return Array.isArray(value) && value.every(isValidFleetConfigSummary)
    case 'loadConfig':
    case 'createConfig':
    case 'updateConfig':
    case 'saveAsConfig':
    case 'renameConfig':
    case 'classifyConfig':
      return isValidFleetConfigRecord(value)
    case 'deleteConfig':
      return isRecord(value) && hasOnlyKeys(value, ['deleted']) && value.deleted === true
    case 'setLastUsedConfig':
      return isRecord(value) && hasOnlyKeys(value, ['updated']) && value.updated === true
  }
}

const isValidFailureResult = (
  value: Record<string, unknown>,
): value is Record<string, unknown> & FleetConfigFunctionFailure =>
  hasOnlyKeys(value, ['ok', 'code', 'message']) &&
  value.ok === false &&
  typeof value.code === 'string' &&
  ERROR_CODES.has(value.code as FleetConfigErrorCode) &&
  typeof value.message === 'string' &&
  value.message.length > 0 &&
  value.message.length <= 200

const createInvalidResponseError = (): FleetConfigError =>
  new FleetConfigError('network', INVALID_RESPONSE_MESSAGE)

async function callFunction<T>(
  action: FleetConfigAction | 'ownership',
  payload: Record<string, unknown> = {},
): Promise<T> {
  let rawResponse: unknown
  try {
    rawResponse = await callSharedCloudFunction({
      name: FLEET_CONFIG_FUNCTION_NAME,
      data: { action, ...payload },
    })
  } catch {
    throw new FleetConfigError('network', SAFE_NETWORK_ERROR_MESSAGE)
  }

  if (!isRecord(rawResponse) || !isRecord(rawResponse.result)) {
    throw createInvalidResponseError()
  }

  const result = rawResponse.result
  if (result.ok === false) {
    if (!isValidFailureResult(result)) throw createInvalidResponseError()
    throw new FleetConfigError(
      result.code,
      result.code === 'network' ? SAFE_NETWORK_ERROR_MESSAGE : result.message,
    )
  }

  if (result.ok !== true || !hasOnlyKeys(result, ['ok', 'data'])) {
    throw createInvalidResponseError()
  }
  if (
    action === 'ownership' &&
    typeof payload.resumeKey === 'string' &&
    isRecord(result.data) &&
    hasOnlyKeys(result.data, ['confirmedKey']) &&
    result.data.confirmedKey === payload.resumeKey
  )
    return result.data as T
  if (!isValidActionData(action, result.data)) {
    if (action === 'ownership')
      throw new FleetConfigError('invalid-state', '無法核對名單資料，請更新後重試')
    throw createInvalidResponseError()
  }

  return result.data as T
}

// 雲端明確拒絕時，同一小程序中打開的配隊頁都要遮蔽舊資料。卸載後移除監聽。
const accessListeners = new WeakMap<object, Set<() => void>>()
export function onFleetAccessDenied(listener: () => void) {
  const listeners = accessListeners.get(wx) ?? new Set<() => void>()
  accessListeners.set(wx, listeners)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// ── Adapter implementation ──

// 只共用同一前台、已認證的配置摘要。讀取完整配置會更新最近使用時間，不能進入這個快取。
type SummaryRows = readonly FleetConfigSummary[]
type ListRead = { force: boolean; promise: Promise<SummaryRows>; at?: number }
interface Lists {
  owner?: string
  authenticated: boolean
  denied: boolean
  generation: number
  pendingWrites: number
  reads: Map<ConfigScope, ListRead>
}

function createSummaries() {
  const sessions = new WeakMap<object, Lists>()
  function get(visit: Visit) {
    let state = sessions.get(visit.id)
    if (!state) {
      state = {
        authenticated: false,
        denied: false,
        generation: 0,
        pendingWrites: 0,
        reads: new Map(),
      }
      sessions.set(visit.id, state)
    }
    return state
  }
  function isActive(visit: Visit, state: Lists) {
    return inVisit(visit) && sessions.get(visit.id) === state
  }
  function reset(state: Lists) {
    state.owner = undefined
    state.authenticated = false
    state.generation++
    state.reads.clear()
  }
  function denied(state: Lists, visit: Visit, error: unknown) {
    if (
      !isActive(visit, state) ||
      !(error instanceof FleetConfigError) ||
      !['unauthenticated', 'forbidden'].includes(error.code)
    )
      return
    reset(state)
    state.denied = true
    if (typeof wx !== 'undefined') for (const hide of accessListeners.get(wx) ?? []) hide()
  }
  function authorize() {
    const visit = foreground(),
      state = get(visit)
    reset(state)
    return callFunction<{ authenticated: boolean }>('authenticate')
      .then((result) => {
        if (!isActive(visit, state) || !result.authenticated)
          throw new FleetConfigError(
            'unauthenticated',
            'CloudBase 微信認證未啟用，請在雲端控制台開啟',
          )
        state.authenticated = true
        state.denied = false
      })
      .catch((error) => {
        reset(state)
        denied(state, visit, error)
        throw error
      })
  }
  async function list(scope: ConfigScope, force = false): Promise<SummaryRows> {
    const visit = foreground(),
      state = get(visit)
    const current = state.reads.get(scope)
    const canReuse =
      localReadOptions.fleetSummaries &&
      state.authenticated &&
      isActive(visit, state) &&
      !state.pendingWrites
    if (
      canReuse &&
      current &&
      (current.at === undefined ? !force || current.force : !force && isRecent(current.at, 30_000))
    ) {
      const rows = await current.promise
      if (!isActive(visit, state) || state.reads.get(scope) !== current)
        throw new FleetConfigError('network', '配置已變更，請重新載入')
      return rows.map((row) => ({ ...row }))
    }
    const promise =
      scope === 'unclassified'
        ? callFunction<SummaryRows>('listUnclassifiedConfigs')
        : callFunction<SummaryRows>('listMyConfigs', { scope })
    const entry: ListRead = { force, promise }
    state.reads.set(scope, entry)
    try {
      const rows = await promise
      if (!isActive(visit, state) || state.reads.get(scope) !== entry)
        throw new FleetConfigError('network', '配置已變更，請重新載入')
      if (!rows.every((row) => row.scope === scope)) throw createInvalidResponseError()
      if (canReuse && state.authenticated) entry.at = Date.now()
      else state.reads.delete(scope)
      return rows.map((row) => ({ ...row }))
    } catch (error) {
      if (state.reads.get(scope) === entry) state.reads.delete(scope)
      denied(state, visit, error)
      throw error
    }
  }
  async function change<T>(action: FleetConfigAction, payload: Record<string, unknown>) {
    const visit = foreground(),
      state = get(visit)
    if (state.denied || !isActive(visit, state))
      throw new FleetConfigError('unauthenticated', '請重新登入')
    const scope = (payload.scope ?? payload.targetScope) as ConfigScope
    const current = state.reads.get(scope)
    const serial = ++state.generation
    let replacement: ListRead | undefined
    function invalidate() {
      state.reads.delete(scope)
      if (action === 'classifyConfig') state.reads.delete('unclassified')
    }
    state.pendingWrites++
    invalidate()
    try {
      const data = await callFunction<T>(action, payload)
      if (action === 'loadConfig') {
        const record = data as FleetConfigRecord
        if (record?.configId !== payload.configId || record?.scope !== scope)
          throw new FleetConfigError('invalid-state', '載入的配置與所選項目不符')
      }
      if (!isActive(visit, state) || state.denied)
        throw new FleetConfigError('network', '配置操作結果需重新確認')
      if (
        action === 'loadConfig' &&
        current?.at !== undefined &&
        isRecent(current.at, 30_000) &&
        state.authenticated &&
        serial === state.generation
      ) {
        // 保留原清單確認時間，只更新雲端真正開啟的那一筆，不把隊伍正文放進共用摘要。
        const record = data as FleetConfigRecord
        const rows = await current.promise
        if (
          record.scope === scope &&
          record.configId === payload.configId &&
          rows.some((r) => r.configId === record.configId)
        ) {
          const { name, configId, version, lastUsedAt, updatedAt } = record
          replacement = {
            ...current,
            promise: Promise.resolve(
              rows.map((row) =>
                row.configId === configId
                  ? { name, scope, configId, version, lastUsedAt, updatedAt }
                  : row,
              ),
            ),
          }
        }
      }
      return data
    } catch (error) {
      denied(state, visit, error)
      throw error
    } finally {
      state.pendingWrites--
      invalidate()
      if (
        replacement &&
        !state.pendingWrites &&
        state.generation === serial &&
        isActive(visit, state)
      )
        state.reads.set(scope, replacement)
    }
  }
  function useVerifiedOwner(owner: string) {
    const visit = foreground()
    let state = get(visit)
    if (!owner || !visit.visible || state.denied) return false
    if (state.owner !== owner) {
      sessions.delete(visit.id)
      state = get(visit)
      state.owner = owner
    }
    state.authenticated = true
    return true
  }
  return { authorize, list, change, useVerifiedOwner }
}

export function createFleetConfigService(): FleetConfigService {
  const { authorize, list, change, useVerifiedOwner } = createSummaries()
  return {
    useVerifiedOwner,
    authenticate: authorize,
    listMyConfigs: (scope, force) => list(scope, force),
    listUnclassifiedConfigs: (force) => list('unclassified', force),
    async loadConfig(scope: ClassifiedConfigScope, configId: string): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('loadConfig', { scope, configId })
    },

    async updateConfig(input: UpdateConfigInput): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('updateConfig', {
        scope: input.scope,
        configId: input.configId,
        expectedVersion: input.expectedVersion,
        fleetState: input.fleetState,
        force: input.force,
      })
    },

    async createConfig(
      scope: ClassifiedConfigScope,
      name: string,
      fleetState: FleetState,
    ): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('createConfig', { scope, name, fleetState })
    },

    async saveAsConfig(
      scope: ClassifiedConfigScope,
      name: string,
      fleetState: FleetState,
    ): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('saveAsConfig', { scope, name, fleetState })
    },

    async renameConfig(
      scope: ClassifiedConfigScope,
      configId: string,
      version: number,
      name: string,
    ): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('renameConfig', {
        scope,
        configId,
        expectedVersion: version,
        name,
      })
    },

    async deleteConfig(
      scope: ClassifiedConfigScope,
      configId: string,
      expectedVersion: number,
    ): Promise<void> {
      await change<{ deleted: boolean }>('deleteConfig', {
        scope,
        configId,
        expectedVersion,
      })
    },

    async setLastUsedConfig(scope: ClassifiedConfigScope, configId: string): Promise<void> {
      await change<{ updated: boolean }>('setLastUsedConfig', { scope, configId })
    },

    async classifyConfig(
      configId: string,
      expectedVersion: number,
      targetScope: ClassifiedConfigScope,
    ): Promise<FleetConfigRecord> {
      return change<FleetConfigRecord>('classifyConfig', {
        configId,
        expectedVersion,
        targetScope,
      })
    },
  }
}

// Singleton instance
let serviceInstance: FleetConfigService | null = null

export function getFleetConfigService(): FleetConfigService {
  if (!serviceInstance) {
    serviceInstance = createFleetConfigService()
  }
  return serviceInstance
}

export async function requestOwnership(record?: OwnershipRecord, resume?: OwnershipRecord) {
  if (resume && !record) {
    const result = await callFunction<OwnershipRecord | { confirmedKey: string }>('ownership', {
      manual: true,
      resumeKey: resume.key,
    })
    if ('confirmedKey' in result) return resume
    return result
  }
  return callFunction<OwnershipRecord>('ownership', { ...record, manual: true })
}
