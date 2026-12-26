import * as calculationSolver from '../../miniprogram/domain/adventure-fleet-solver'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as fleetConfigContracts from '../../miniprogram/contracts/fleet-config'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'

interface AdventureTargetView {
  id: string
  skillId: string | null
  targetLevel: number
}

interface AdventurePageData {
  targets: AdventureTargetView[]
  canRecalculate: boolean
  showTargetPicker: boolean
  typeZones: unknown[]
  configStatus: string
  proposalPreview: Record<string, unknown> | null
  canUndoProposal: boolean
  [key: string]: unknown
}

interface AdventurePageConfig {
  data: AdventurePageData
  onLoad(): void
  onSkillTap(event: WechatMiniprogram.BaseEvent): void
  onTargetSkillTap(event: WechatMiniprogram.BaseEvent): void
  onSheetDismiss(): void
  onReverseLookup(): void
  onSkillSearchInput(event: WechatMiniprogram.Input): void
  onSkillListReachEnd(): void
  onSkillSelect(event: WechatMiniprogram.BaseEvent): void
  onModeTap(event: WechatMiniprogram.BaseEvent): void
  onAddTarget(): void
  onTargetPickerClose(): void
  onRecalculate(): Promise<void>
  onCancelCalculation(): void
  onHide(): void
  onShow(): void
  onProposalCancel(): void
  onProposalApply(): void
  onUndoProposal(): void
  onUndoDismiss(): void
  onOfficerSelect(event: WechatMiniprogram.BaseEvent): void
  onConfigLogin(): Promise<void>
  onConfigSave(): Promise<void>
  onConfigSaveAs(): Promise<void>
  onTargetLevelBlur(event: WechatMiniprogram.Input): void
  onConfigToggle(): void
  onConfigNew(): void
  onConfigClassify(event: WechatMiniprogram.BaseEvent): Promise<void>
  onConflictForceOverwrite(): void
  onConflictReload(): void
  onConflictCancel(): void
  onConfigLoad(event: WechatMiniprogram.BaseEvent): void
  onConfigRename(): void
  onConfigDelete(): void
  onConfigNameInput(event: WechatMiniprogram.Input): void
  onConfigModalConfirm(): Promise<void>
  onUnload(): void
  onUnsavedGuardSave(): Promise<void>
  onUnsavedGuardCancel(): void
  onUnsavedGuardDiscard(): void
  onConfigRetry(): Promise<void>
  onShareFleet(): Promise<void>
  onSharePreviewClose(): void
  onShareImage(): Promise<void>
  onSaveShareImage(): Promise<void>
  onShareRetry(): Promise<void>
}

interface AdventurePageInstance extends AdventurePageConfig {
  data: AdventurePageData
  setData(update: Record<string, unknown>, callback?: () => void): void
}

let adventurePage: AdventurePageConfig
const adventureMockCallFunction = vi.fn()
vi.mock('../../miniprogram/runtime/fleet-credits', () => ({
  credits: () => 10,
  beginCreditUse: () => ({ spend: () => 9, release: vi.fn() }),
}))
const wxStub = {
  showToast: vi.fn(),
  showModal: vi.fn(),
  setNavigationBarTitle: vi.fn(),
  navigateTo: vi.fn(),
  navigateBack: vi.fn(),
  createSelectorQuery: vi.fn(),
  canvasToTempFilePath: vi.fn(),
  saveImageToPhotosAlbum: vi.fn(),
  showShareImageMenu: vi.fn(),
  cloud: {
    init: vi.fn(),
    callFunction: adventureMockCallFunction,
  },
}

const createPageInstance = (): AdventurePageInstance => {
  const instance = Object.create(adventurePage) as AdventurePageInstance
  instance.data = structuredClone(adventurePage.data)
  instance.setData = (update, callback) => {
    Object.assign(instance.data, update)
    callback?.()
  }
  return instance
}

beforeAll(async () => {
  vi.stubGlobal('Page', (config: AdventurePageConfig) => {
    adventurePage = config
  })
  vi.stubGlobal('wx', wxStub)

  await import('../../miniprogram/pages/adventure-fleet/index')
})

beforeEach(() => {
  vi.clearAllMocks()
  adventureMockCallFunction.mockReset()
})

describe('原生返回編隊保護', () => {
  it('系統返回前提示，側滑卸載後重開頁面恢復未保存副本', async () => {
    const storage = new Map<string, unknown>()
    const enableAlertBeforeUnload = vi.fn()
    const disableAlertBeforeUnload = vi.fn()
    const api = {
      ...wxStub,
      enableAlertBeforeUnload,
      disableAlertBeforeUnload,
      getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
      getStorageSync: (key: string) => storage.get(key),
      setStorageSync: (key: string, value: unknown) => storage.set(key, value),
      removeStorageSync: (key: string) => storage.delete(key),
    }
    vi.stubGlobal('wx', api)
    try {
      const first = createPageInstance()
      await first.onLoad()
      const tap = (id: string) => ({ currentTarget: { dataset: { id } } }) as never
      const target = first.data.targets[0]
      first.onTargetLevelBlur({
        currentTarget: { dataset: { id: target.id } },
        detail: { value: '4' },
      } as never)
      first.onOfficerSelect(tap('officer_chast089'))
      expect(first.data.targets[0]).toMatchObject({ targetLevel: 4 })
      expect(first.data.configStatus).toBe('unsaved')
      expect(enableAlertBeforeUnload).toHaveBeenCalled()
      first.onUnload()
      const next = createPageInstance()
      api.showModal.mockImplementationOnce(({ success }) => success({ confirm: true }))
      await next.onLoad()
      expect(next.data.configStatus).toBe('unsaved')
      expect(next.data.activeConfigId).toBeNull()
      expect(next.data.targets).toEqual(first.data.targets)
      expect(next.data.occupiedCount).toBe(1)
      expect(next.data.occupiedCount).toEqual(first.data.occupiedCount)
      expect(next.data.authStatus).toBe('guest')
      expect(adventureMockCallFunction).not.toHaveBeenCalled()
      next.onConfigNew()
      next.onUnsavedGuardDiscard()
      expect(disableAlertBeforeUnload).toHaveBeenCalled()
      expect(storage.size).toBe(0)
      next.onUnload()
      api.showModal.mockClear()
      await createPageInstance().onLoad()
      expect(api.showModal).not.toHaveBeenCalled()
    } finally {
      vi.stubGlobal('wx', wxStub)
    }
  })
})

describe('adventure fleet config lifecycle', () => {
  it('冒險頁只傳 adventure scope，載入成功後自動收起', async () => {
    const now = '2026-01-01T00:00:00.000Z'
    const fleetState = createFleetState()
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      switch (data.action) {
        case 'authenticate':
          return { result: { ok: true, data: { authenticated: true } } }
        case 'listMyConfigs':
          return {
            result: {
              ok: true,
              data: [
                {
                  configId: 'adventure-1',
                  name: '冒險配置',
                  scope: 'adventure',
                  version: 1,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              ],
            },
          }
        case 'listUnclassifiedConfigs':
          return { result: { ok: true, data: [] } }
        case 'loadConfig':
          return {
            result: {
              ok: true,
              data: {
                configId: 'adventure-1',
                name: '冒險配置',
                scope: 'adventure',
                fleetState,
                schemaVersion: 1,
                version: 1,
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        default:
          throw new Error(`unexpected action: ${data.action}`)
      }
    })

    const page = createPageInstance()
    page.onLoad()
    expect(page.data.expanded).toBe(false)
    await page.onConfigLogin()
    expect(page.data.expanded).toBe(true)
    expect(page.data.activeConfigId).toBeNull()
    await page.onConfigLoad({ currentTarget: { dataset: { id: 'adventure-1' } } } as never)

    expect(adventureMockCallFunction).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'listMyConfigs', scope: 'adventure' }),
      }),
    )
    expect(adventureMockCallFunction).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'loadConfig', scope: 'adventure' }),
      }),
    )
    expect(page.data.expanded).toBe(false)
  })

  it('保存後以服務端回應的 fleetState 作為新的頁面基準', async () => {
    const now = '2026-01-01T00:00:00.000Z'
    const serverFleetState = createFleetState()
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      switch (data.action) {
        case 'authenticate':
          return { result: { ok: true, data: { authenticated: true } } }
        case 'listMyConfigs':
          return {
            result: {
              ok: true,
              data: [
                {
                  configId: 'adventure-1',
                  name: '冒險配置',
                  scope: 'adventure',
                  version: 1,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              ],
            },
          }
        case 'listUnclassifiedConfigs':
          return { result: { ok: true, data: [] } }
        case 'loadConfig':
          return {
            result: {
              ok: true,
              data: {
                configId: 'adventure-1',
                name: '冒險配置',
                scope: 'adventure',
                fleetState: serverFleetState,
                schemaVersion: 1,
                version: 1,
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        case 'updateConfig':
          return {
            result: {
              ok: true,
              data: {
                configId: 'adventure-1',
                name: '冒險配置',
                scope: 'adventure',
                fleetState: serverFleetState,
                schemaVersion: 1,
                version: 2,
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        default:
          throw new Error(`unexpected action: ${data.action}`)
      }
    })

    const page = createPageInstance()
    page.onLoad()
    await page.onConfigLogin()
    await page.onConfigLoad({ currentTarget: { dataset: { id: 'adventure-1' } } } as never)
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    expect(page.data.configStatus).toBe('unsaved')

    await page.onConfigSave()

    expect(page.data.configStatus).toBe('saved')
    expect(page.data.occupiedCount).toBe(0)
  })

  it('列表載入錯誤時保持配置模組展開', async () => {
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate') {
        return { result: { ok: true, data: { authenticated: true } } }
      }
      if (data.action === 'listMyConfigs') {
        return {
          result: {
            ok: false,
            code: 'network',
            message: '暫時無法載入',
          },
        }
      }
      throw new Error(`unexpected action: ${data.action}`)
    })

    const page = createPageInstance()
    page.onLoad()
    page.onConfigToggle()
    await page.onConfigLogin()

    expect(page.data.expanded).toBe(true)
    expect(page.data.configListState).toBe('error')
    expect(page.data.configListError).toBe('載入配置列表失敗')
  })

  it('待分類 action 傳遞 targetScope 並保留版本', async () => {
    const now = '2026-01-01T00:00:00.000Z'
    const fleetState = createFleetState()
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      switch (data.action) {
        case 'authenticate':
          return { result: { ok: true, data: { authenticated: true } } }
        case 'listMyConfigs':
          return { result: { ok: true, data: [] } }
        case 'listUnclassifiedConfigs':
          return {
            result: {
              ok: true,
              data: [
                {
                  configId: 'legacy-1',
                  name: '舊配置',
                  scope: 'unclassified',
                  version: 4,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              ],
            },
          }
        case 'classifyConfig':
          return {
            result: {
              ok: true,
              data: {
                configId: 'legacy-1',
                name: '舊配置',
                scope: 'battle',
                fleetState,
                schemaVersion: 1,
                version: 5,
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        default:
          throw new Error(`unexpected action: ${data.action}`)
      }
    })

    const page = createPageInstance()
    page.onLoad()
    await page.onConfigLogin()
    await page.onConfigClassify({
      currentTarget: { dataset: { id: 'legacy-1', scope: 'battle' } },
    } as never)

    expect(adventureMockCallFunction).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'classifyConfig',
          configId: 'legacy-1',
          expectedVersion: 4,
          targetScope: 'battle',
        }),
      }),
    )
  })
})

describe('adventure fleet page safety guard', () => {
  it('keeps preconfigured Lv.0 targets without showing an empty target row', () => {
    const page = createPageInstance()
    page.onLoad()

    expect(page.data.targets.length).toBeGreaterThan(0)
    expect(page.data.targets.every((target) => target.skillId !== null)).toBe(true)
    expect(page.data.targets.every((target) => target.targetLevel === 0)).toBe(true)
    expect(page.data.canRecalculate).toBe(false)
  })

  it('新建冒險配置沿用初始的自動模式與預設追蹤目標', () => {
    const page = createPageInstance()
    page.onLoad()
    const defaultTargetIds = page.data.targets.map((target) => target.id)

    page.onConfigNew()

    expect(page.data.mode).toBe('auto')
    expect(page.data.targets.map((target) => target.id)).toEqual(defaultTargetIds)
    expect(page.data.targets.every((target) => target.skillId !== null)).toBe(true)
    expect(page.data.configStatus).toBe('new')
  })

  it.each(['', '   ', '-1', '11', '1.5', '0x', '1e1', '文字'])(
    '拒絕無效的目標等級 %j 並保留原值',
    (value) => {
      const page = createPageInstance()
      page.onLoad()
      const { id } = page.data.targets[0]!
      page.onTargetLevelBlur({
        currentTarget: { dataset: { id } },
        detail: { value: '4' },
      } as never)
      const previousTargets = structuredClone(page.data.targets)
      const previousConfigStatus = page.data.configStatus
      wxStub.showToast.mockClear()

      page.onTargetLevelBlur({ currentTarget: { dataset: { id } }, detail: { value } } as never)

      expect(page.data.targets).toEqual(previousTargets)
      expect(page.data.optimizationTargets).toContainEqual(
        expect.objectContaining({ id, targetLevel: 4 }),
      )
      expect(page.data.configStatus).toBe(previousConfigStatus)
      expect(wxStub.showToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: '目標等級必須是 Lv.0 至 Lv.10' }),
      )
    },
  )

  it.each(['1', '10', '0'])('接受目標等級 %s 並歸入對應區域', (value) => {
    const page = createPageInstance()
    page.onLoad()
    const { id } = page.data.targets[0]!
    page.onTargetLevelBlur({ currentTarget: { dataset: { id } }, detail: { value: '4' } } as never)
    wxStub.showToast.mockClear()

    page.onTargetLevelBlur({ currentTarget: { dataset: { id } }, detail: { value } } as never)

    const target = expect.objectContaining({ id, targetLevel: Number(value) })
    if (value === '0') {
      expect(page.data.trackingTargets).toContainEqual(target)
      expect(page.data.optimizationTargets).not.toContainEqual(expect.objectContaining({ id }))
    } else {
      expect(page.data.optimizationTargets).toContainEqual(target)
      expect(page.data.trackingTargets).not.toContainEqual(expect.objectContaining({ id }))
    }
    expect(wxStub.showToast).not.toHaveBeenCalled()
  })

  it('冒險頁恢復預設隊伍後不會被誤判為未保存', () => {
    const page = createPageInstance()
    page.onLoad()

    page.onModeTap({ currentTarget: { dataset: { mode: 'manual' } } } as never)
    expect(page.data.configStatus).toBe('unsaved')

    page.onModeTap({ currentTarget: { dataset: { mode: 'auto' } } } as never)

    expect(page.data.configStatus).toBe('new')
  })

  it('預設配置全部 28 個有效冒險技能目標', () => {
    const page = createPageInstance()
    page.onLoad()

    expect(page.data.targets).toHaveLength(28)
    expect(page.data.targets.map((target) => target.skillId)).toEqual(
      expect.arrayContaining([
        'skill_skillT0172',
        'skill_skillT0173',
        'skill_skillT0174',
        'skill_skillT0175',
        'skill_skillT0176',
      ]),
    )
  })

  it('預設目標未達 30 個時仍可新增目標', () => {
    const page = createPageInstance()
    page.onLoad()
    wxStub.showToast.mockClear()

    page.onConfigToggle()
    expect(page.data.expanded).toBe(true)
    page.onAddTarget()

    expect(page.data.expanded).toBe(false)
    expect(page.data.showTargetPicker).toBe(true)
    expect(wxStub.showToast).not.toHaveBeenCalled()
  })

  it('stops opening the target picker after the per-ship limit', () => {
    const page = createPageInstance()
    page.onLoad()

    for (let index = page.data.targets.length; index < 30; index += 1) {
      page.onAddTarget()
      page.onSkillSelect({ currentTarget: { dataset: { id: `skill-limit-${index}` } } } as never)
    }
    expect(page.data.targets).toHaveLength(30)
    wxStub.showToast.mockClear()

    page.onAddTarget()

    expect(page.data.showTargetPicker).toBe(false)
    expect(wxStub.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '每艘船最多設定 30 個目標' }),
    )
  })

  it('promotes a preconfigured Lv.0 skill to a Lv.1 target and closes the picker', () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets.find((item) => item.targetLevel === 0)
    expect(target).toBeDefined()

    page.onAddTarget()
    page.onSkillSelect({ currentTarget: { dataset: { id: target!.skillId } } } as never)

    expect(page.data.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ skillId: target!.skillId, targetLevel: 1 }),
      ]),
    )
    expect(page.data.targets.every((item) => item.skillId !== null)).toBe(true)
    expect(page.data.showTargetPicker).toBe(false)
  })

  it('accepts mode and skill values emitted by shared components', () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!

    page.onModeTap({ detail: { value: 'auto' }, currentTarget: { dataset: {} } } as never)
    expect(page.data.mode).toBe('auto')

    page.onAddTarget()
    page.onSkillSelect({
      detail: { skillId: target.skillId },
      currentTarget: { dataset: {} },
    } as never)
    expect(page.data.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ skillId: target.skillId, targetLevel: 1 }),
      ]),
    )
  })

  it('does not change configured officers when recalculating without a positive target', async () => {
    const page = createPageInstance()
    page.onLoad()
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    const beforeZones = structuredClone(page.data.typeZones)

    await page.onRecalculate()

    expect(page.data.typeZones).toEqual(beforeZones)
    expect(wxStub.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '請先設定至少一個 Lv.1 以上的優化目標' }),
    )
  })

  it('closes the target picker without changing targets', () => {
    const page = createPageInstance()
    page.onLoad()
    const before = structuredClone(page.data.targets)

    page.onAddTarget()
    page.onTargetPickerClose()

    expect(page.data.showTargetPicker).toBe(false)
    expect(page.data.targets).toEqual(before)
    expect(page.data.configStatus).toBe('new')
  })

  it('opens a proposal preview without changing the current adventure fleet', async () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!
    page.onAddTarget()
    page.onSkillSelect({ currentTarget: { dataset: { id: target.skillId } } } as never)
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    const before = {
      typeZones: structuredClone(page.data.typeZones),
      targets: structuredClone(page.data.targets),
      configStatus: page.data.configStatus,
    }

    await page.onRecalculate()

    expect(page.data.proposalPreview).toBeDefined()
    expect(page.data.typeZones).toEqual(before.typeZones)
    expect(page.data.targets).toEqual(before.targets)
    expect(page.data.configStatus).toBe(before.configStatus)
  })

  it('cancels an adventure proposal without changing business state', async () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!
    page.onAddTarget()
    page.onSkillSelect({ currentTarget: { dataset: { id: target.skillId } } } as never)
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    const before = {
      typeZones: structuredClone(page.data.typeZones),
      targets: structuredClone(page.data.targets),
      configStatus: page.data.configStatus,
    }

    await page.onRecalculate()
    page.onProposalCancel()

    expect(page.data.proposalPreview).toBeNull()
    expect(page.data.typeZones).toEqual(before.typeZones)
    expect(page.data.targets).toEqual(before.targets)
    expect(page.data.configStatus).toBe(before.configStatus)
  })

  it('持有刷新期間不可套用舊預覽', async () => {
    const page = createPageInstance()
    page.onLoad()
    page.onAddTarget()
    page.onSkillSelect({
      currentTarget: { dataset: { id: page.data.targets[0]!.skillId } },
    } as never)
    await page.onRecalculate()
    expect(page.data.proposalPreview).toBeTruthy()
    const { ownership } = await import('../../miniprogram/runtime/ownership-service')
    const spy = vi
      .spyOn(ownership, 'snapshot')
      .mockReturnValue({ ...ownership.snapshot(), ready: true, missing: [], status: '保存中' })
    page.onShow()
    page.onProposalApply()
    spy.mockRestore()
    expect(page.data.canUndoProposal).toBe(false)
  })
  it('applies an adventure proposal and can undo the complete fleet snapshot', async () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!
    page.onAddTarget()
    page.onSkillSelect({ currentTarget: { dataset: { id: target.skillId } } } as never)
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    const before = {
      typeZones: structuredClone(page.data.typeZones),
      targets: structuredClone(page.data.targets),
    }

    await page.onRecalculate()
    page.onProposalApply()

    expect(page.data.proposalPreview).toBeNull()
    expect(page.data.canUndoProposal).toBe(true)
    expect(page.data.typeZones).not.toEqual(before.typeZones)

    page.onUndoProposal()

    expect(page.data.typeZones).toEqual(before.typeZones)
    expect(page.data.targets).toEqual(before.targets)
    expect(page.data.canUndoProposal).toBe(false)
  })

  it('closes the undo notice without reverting the applied fleet', async () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!
    page.onAddTarget()
    page.onSkillSelect({ currentTarget: { dataset: { id: target.skillId } } } as never)
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)

    await page.onRecalculate()
    page.onProposalApply()
    const applied = structuredClone(page.data.typeZones)

    page.onUndoDismiss()

    expect(page.data.canUndoProposal).toBe(false)
    expect(page.data.typeZones).toEqual(applied)
  })
})

const adventureWxml = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/pages/adventure-fleet/index.wxml'),
  'utf8',
)
const adventureWxss = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/pages/adventure-fleet/index.wxss'),
  'utf8',
)
const adventureJson = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../miniprogram/pages/adventure-fleet/index.json'),
    'utf8',
  ),
) as { usingComponents?: Record<string, string> }

const sharedComponentNames = [
  'config-bar',
  'config-name-modal',
  'config-conflict-modal',
  'mode-tabs',
  'officer-action-sheet',
  'skill-picker-sheet',
  'result-preview-sheet',
  'status-badge',
  'empty-state',
] as const

const prepareShareCanvas = () => {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 12 })),
    drawImage: vi.fn(),
    scale: vi.fn(),
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'middle',
    textAlign: 'left',
  }
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    requestAnimationFrame: vi.fn((callback: () => void) => {
      callback()
      return 0
    }),
    createImage: vi.fn(() => {
      const image = { width: 64, height: 64, src: '', onload: () => {}, onerror: () => {} }
      queueMicrotask(() => image.onload())
      return image
    }),
  }
  wxStub.createSelectorQuery.mockReturnValue({
    select: vi.fn(() => ({
      node: vi.fn(() => ({
        exec: vi.fn((callback: (result: Array<{ node: unknown }>) => void) =>
          callback([{ node: canvas }]),
        ),
      })),
    })),
  })
  wxStub.canvasToTempFilePath.mockImplementation(
    (options: { success?: (result: { tempFilePath: string }) => void }) => {
      options.success?.({ tempFilePath: 'wxfile://adventure-share.png' })
    },
  )
  return canvas
}

describe('adventure fleet share entry', () => {
  it('uses config bar as the only share entry', () => {
    expect(adventureWxml).toContain('share-status="{{shareStatus}}"')
    expect(adventureWxml).toContain('bind:share="onShareFleet"')
    expect(adventureWxml).not.toContain('fleet-share-bar')
    expect(adventureWxss).not.toContain('.fleet-share-bar')
  })

  it('冒險配隊與戰鬥配隊共用突出配置卡', () => {
    expect(adventureWxml).toContain('prominent-share="{{true}}"')
    expect(adventureWxml).toContain('style="display: block; flex: 0 0 auto;"')
    expect(adventureWxml).toMatch(
      /<config-bar[^>]*integrated-header="{{true}}"[^>]*bind:share="onShareFleet"[^>]*>\s*<view class="fleet-context">[\s\S]*?<\/config-bar>/,
    )
    expect(adventureWxml).toContain('wx:if="{{needsReview}}"')
    expect(adventureWxml).toContain('需要重新檢查')
  })

  it('dirty share action keeps the current fleet and records a share pending action', async () => {
    const page = createPageInstance()
    await page.onLoad()
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)

    page.onShareFleet()

    expect(page.data.showUnsavedGuard).toBe(true)
    expect(page.data.pendingAction).toEqual({ type: 'share' })
  })
})

describe('adventure fleet share generation', () => {
  it('generates a preview and passes the mini program home entrance when sharing', async () => {
    prepareShareCanvas()
    const page = createPageInstance()
    await page.onLoad()

    await page.onShareFleet()
    await page.onShareImage()

    expect(page.data.shareStatus).toBe('ready')
    expect(page.data.shareImagePath).toBe('wxfile://adventure-share.png')
    expect(wxStub.canvasToTempFilePath).toHaveBeenCalledWith(
      expect.objectContaining({
        fileType: 'png',
        width: expect.any(Number),
        height: expect.any(Number),
        destWidth: expect.any(Number),
        destHeight: expect.any(Number),
      }),
      page,
    )
    expect(wxStub.showShareImageMenu).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'wxfile://adventure-share.png',
        entrancePath: 'pages/adventure-fleet/index',
      }),
    )
  })

  it('waits for the share canvas dimensions to render before selecting the canvas node', async () => {
    const canvas = prepareShareCanvas()
    const events: string[] = []
    const page = createPageInstance()
    await page.onLoad()

    page.setData = (update, callback) => {
      Object.assign(page.data, update)
      if (Object.prototype.hasOwnProperty.call(update, 'shareCanvasWidth')) {
        queueMicrotask(() => {
          events.push('rendered')
          callback?.()
        })
      } else {
        callback?.()
      }
    }
    wxStub.createSelectorQuery.mockImplementation(() => {
      events.push('query')
      return {
        select: vi.fn(() => ({
          node: vi.fn(() => ({
            exec: vi.fn((callback: (result: Array<{ node: unknown }>) => void) =>
              callback([{ node: canvas }]),
            ),
          })),
        })),
      }
    })

    await page.onShareFleet()

    expect(events.indexOf('rendered')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('query')).toBeGreaterThan(events.indexOf('rendered'))
  })

  it('waits for the canvas repaint before exporting the share image', async () => {
    const canvas = prepareShareCanvas()
    const events: string[] = []
    canvas.requestAnimationFrame.mockImplementation((callback: () => void) => {
      events.push('request-animation-frame')
      callback()
      return 0
    })
    wxStub.canvasToTempFilePath.mockImplementation(
      (options: { success?: (result: { tempFilePath: string }) => void }) => {
        events.push('export')
        options.success?.({ tempFilePath: 'wxfile://adventure-share.png' })
      },
    )
    const page = createPageInstance()
    await page.onLoad()

    await page.onShareFleet()

    expect(events.indexOf('request-animation-frame')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('export')).toBeGreaterThan(events.indexOf('request-animation-frame'))
  })

  it('falls back to a timer when the Canvas repaint callback is unavailable', async () => {
    const share = prepareShareCanvas()
    ;(share as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame = undefined
    const page = createPageInstance()
    await page.onLoad()

    await page.onShareFleet()

    expect(page.data.shareStatus).toBe('ready')
  })

  it('不接受空的 Canvas 導出路徑，避免打開空白預覽層', async () => {
    prepareShareCanvas()
    wxStub.canvasToTempFilePath.mockImplementation(
      (options: { success?: (result: { tempFilePath: string }) => void }) => {
        options.success?.({ tempFilePath: '' })
      },
    )
    const page = createPageInstance()
    await page.onLoad()

    await page.onShareFleet()

    expect(page.data.shareStatus).toBe('error')
    expect(page.data.shareError).toContain('生成')
    expect(page.data.shareImagePath).toBe('')
  })

  it('starts every generation with a clean preview payload', async () => {
    prepareShareCanvas()
    const page = createPageInstance()
    await page.onLoad()
    page.data.shareImagePath = 'wxfile://stale-share.png'
    page.data.shareDegradedAssetCount = 3
    page.data.shareStatus = 'error'
    const generation = page.onShareFleet()

    expect(page.data.shareImagePath).toBe('')
    expect(page.data.shareDegradedAssetCount).toBe(0)
    await generation
  })

  it('把畫布節點查詢逾時轉成可重試的錯誤狀態', async () => {
    const page = createPageInstance()
    await page.onLoad()
    wxStub.createSelectorQuery.mockReturnValue({
      select: vi.fn(() => ({
        node: vi.fn(() => ({
          exec: vi.fn(),
        })),
      })),
    })
    vi.useFakeTimers()
    try {
      const generation = page.onShareFleet()
      await vi.advanceTimersByTimeAsync(8001)
      await generation

      expect(page.data.shareStatus).toBe('error')
      expect(page.data.shareError).toBe('分享图生成超时，请重试')
    } finally {
      vi.useRealTimers()
    }
  })

  it('畫布尺寸回調遺失時不會永久停在生成中', async () => {
    const page = createPageInstance()
    await page.onLoad()
    page.setData = (update) => {
      Object.assign(page.data, update)
    }
    vi.useFakeTimers()
    try {
      const generation = page.onShareFleet()
      await vi.advanceTimersByTimeAsync(8001)
      await generation

      expect(page.data.shareStatus).toBe('error')
      expect(page.data.shareError).toBe('分享图生成超时，请重试')
    } finally {
      vi.useRealTimers()
    }
  })

  it('畫布導出回調遺失時不會永久停在生成中', async () => {
    prepareShareCanvas()
    const page = createPageInstance()
    await page.onLoad()
    wxStub.canvasToTempFilePath.mockImplementation(() => undefined)
    vi.useFakeTimers()
    try {
      const generation = page.onShareFleet()
      await vi.advanceTimersByTimeAsync(8001)
      await generation

      expect(page.data.shareStatus).toBe('error')
      expect(page.data.shareError).toBe('分享图生成超时，请重试')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('adventure fleet page layout hooks', () => {
  it('loads the changed page files for structural assertions', () => {
    expect(adventureWxml.length).toBeGreaterThan(0)
    expect(adventureWxss.length).toBeGreaterThan(0)
  })

  it('renders the target picker and protects recalculation when no optimization target exists', () => {
    expect(adventureWxml).toContain('showTargetPicker')
    expect(adventureWxml).toContain('onTargetPickerClose')
    expect(adventureWxml).toContain('disabled="{{!canRecalculate || isCalculating || watchingAd}}"')
    expect(adventureWxml).toContain('onProposalCancel')
    expect(adventureWxml).toContain('onProposalApply')
    expect(adventureWxml).toContain('onUndoProposal')
    expect(adventureWxml).toContain('bind:dismiss-undo="onUndoDismiss"')
    expect(adventureWxml).toContain('proposalPreview')
    expect(adventureWxml).toContain('請先設定至少一個 Lv.1 以上的優化目標')
  })
})

describe('adventure fleet preview layout', () => {
  it('keeps the adventure preview outside the main fleet scroll container', () => {
    const fleetScrollEnd = adventureWxml.lastIndexOf('</scroll-view>')
    const previewIndex = adventureWxml.indexOf('<result-preview-sheet')

    expect(previewIndex).toBeGreaterThan(fleetScrollEnd)
    expect(
      adventureWxml.slice(
        adventureWxml.indexOf('<scroll-view class="fleet-scroll"'),
        fleetScrollEnd,
      ),
    ).not.toContain('<result-preview-sheet')
  })
})

describe('adventure fleet officer action surface', () => {
  it('uses compact direct actions per officer card', () => {
    const actionTag = adventureWxml.match(/<officer-action-sheet[\s\S]*?\/>/)?.[0] ?? ''
    expect(adventureWxml.match(/<officer-action-sheet\b/g)).toHaveLength(1)
    expect(actionTag).toMatch(/presentation="trigger"[\s\S]*?variant="card"/)
    expect(actionTag).not.toContain('presentation="sheet"')
    expect(adventureWxml).not.toContain('bind:open="onOfficerActionOpen"')
    expect(adventureWxml).toContain('allow-ban="{{true}}"')
    expect(adventureWxml.match(/bind:lock="onOfficerLock"/g)).toHaveLength(1)
    expect(adventureWxml.match(/bind:remove="onOfficerRemove"/g)).toHaveLength(1)
    expect(adventureWxml.match(/bind:ban="onBanOfficer"/g)).toHaveLength(1)
    expect(adventureWxss).not.toContain('.officer-slot__actions')
    expect(adventureWxss).not.toContain('.slot-action')
  })
})

describe('adventure fleet shared component wiring', () => {
  it('registers and renders the page shared components', () => {
    for (const name of sharedComponentNames) {
      expect(adventureJson.usingComponents?.[name]).toBe(`../../components/${name}/index`)
      expect(adventureWxml).toMatch(new RegExp(`<${name}(?:\\s|/?>)`))
    }
  })

  it('keeps existing handlers for inline and sheet skill pickers and proposal actions', () => {
    expect(adventureWxml).toContain('bind:toggle="onConfigToggle"')
    expect(adventureWxml).toContain('bind:load="onConfigLoad"')
    expect(adventureWxml).toContain('bind:classify="onConfigClassify"')
    expect(adventureWxml).toContain('bind:retry="onConfigRetry"')
    expect(adventureWxml).toContain('bind:reload="onConfigReload"')
    expect(adventureWxml).not.toContain('<config-list-modal')
    expect(adventureWxml).toContain('<config-name-modal')
    expect(adventureWxml).toContain('<config-conflict-modal')
    expect(adventureWxml).not.toContain('class="config-item')
    expect(adventureWxml).not.toContain('class="config-modal__input"')
    expect(adventureWxml).toContain('bind:change="onModeTap"')
    expect(adventureWxml).toContain('presentation="inline"')
    expect(adventureWxml).toContain('presentation="sheet"')
    expect(adventureWxml).toContain('bind:dismiss="onTargetPickerClose"')
    expect(adventureWxml).toContain('bind:skill-tap="onSkillTap"')
    expect(adventureWxml).toContain('bind:select="onSkillSelect"')
    expect(adventureWxml).toContain('bind:cancel="onProposalCancel"')
    expect(adventureWxml).toContain('bind:apply="onProposalApply"')
    expect(adventureWxml).toContain('bind:undo="onUndoProposal"')
    expect(adventureWxml).not.toContain('class="proposal-preview-sheet"')
    expect(adventureWxml).not.toContain('class="officer-card__actions"')
    expect(adventureWxml).toContain('selected-skill-id="{{selectedSkillId}}"')
    expect(adventureWxss).toMatch(
      /\.officer-card\s*\{[\s\S]*padding:\s*var\(--uwo-space-2\)\s+var\(--uwo-space-1\);/,
    )
    expect(adventureWxss).not.toMatch(/\.officer-card\s*\{[\s\S]*padding:\s*8rpx 4rpx;/)
  })

  it('keeps distinct inline and sheet copy plus adventure skill ownership meta', () => {
    expect(adventureWxml).toMatch(
      /presentation="inline"[\s\S]*?title="冒險技能列表"[\s\S]*?hint="點擊「選擇」篩選候選航海士"/,
    )
    expect(adventureWxml).toMatch(
      /presentation="sheet"[\s\S]*?title="選擇新增目標技能"[\s\S]*?hint="會建立 Lv\.1 優化目標"/,
    )
    expect(adventureWxml.match(/search-placeholder="搜尋冒險技能名稱"/g)).toHaveLength(2)
    expect(adventureWxml.match(/empty-label="沒有符合的冒險技能"/g)).toHaveLength(2)
  })

  it('整理冒險目標與低頻摘要區塊', () => {
    expect(adventureJson.usingComponents?.['disclosure-section']).toBe(
      '../../components/disclosure-section/index',
    )
    expect(adventureWxml).not.toContain('class="fleet-header"')
    expect(adventureWxml).toContain('class="fleet-context"')
    expect(adventureWxml).toContain('optimizationTargets')
    expect(adventureWxml).toContain('trackingTargets')
    expect(adventureWxml).toContain('title="技能目標等級設定"')
    expect(adventureWxml).toContain('title="全艦隊排除名單"')
    expect(adventureWxml).toContain('title="全艦隊冒險技能累計"')
    expect(adventureWxml).toMatch(
      /<disclosure-section[^>]*title="技能目標等級設定"[^>]*default-expanded="\{\{true\}\}"[^>]*>/,
    )
    expect(adventureWxml.match(/default-expanded="\{\{false\}\}"/g)).toHaveLength(2)

    for (const handler of [
      'onAddTarget',
      'onRemoveTarget',
      'onTargetLevelBlur',
      'onRecalculate',
      'onProposalCancel',
      'onProposalApply',
      'onUndoProposal',
      'onUnbanOfficer',
    ]) {
      expect(adventureWxml).toContain(handler)
    }
  })

  it('在自動模式所有技能列顯示圖示、目前進度和並排操作', () => {
    expect(adventureJson.usingComponents?.['skill-icon']).toBe('../../components/skill-icon/index')
    expect(adventureWxml.match(/<skill-icon\b/g)).toHaveLength(3)
    expect(adventureWxml).toContain('item.skillIconPath')
    expect(adventureWxml).toContain('目前 Lv.{{item.currentLevel}}')
    expect(adventureWxml).toContain(
      'class="tracking-row__current-level">目前 Lv.{{item.currentLevel}}',
    )
    expect(adventureWxml).toContain('Lv.0 僅顯示累計；設為 Lv.1–Lv.10 後移至上方並參與計算')
    expect(adventureWxml).toMatch(/<result-preview-sheet[\s\S]*asset-ready="\{\{assetReady\}\}"/)
    expect(adventureWxss).toMatch(/\.target-actions\s*\{[\s\S]*display:\s*flex/)
    expect(adventureWxss).toMatch(/\.target-actions \.ui-button\s*\{[\s\S]*min-height:\s*64rpx/)
  })

  it('使用 Token 上下文與可讀操作文字', () => {
    expect(adventureWxss).toContain('../../components/config-bar/fleet-context.wxss')
    expect(adventureWxss).toMatch(/\.target-row\s*\{[\s\S]*min-height:\s*64rpx/)
    expect(adventureWxss).toMatch(/\.level-input\s*\{[^}]*min-height:\s*56rpx/)
    expect(adventureWxss).toMatch(/\.target-row__remove\s*\{[^}]*min-height:\s*64rpx/)
    expect(adventureWxss).toContain('--target-action-gap: max(var(--uwo-space-4), 8px)')
    expect(adventureWxss).toContain('calc(112rpx + var(--uwo-space-1) - var(--target-action-gap))')
    for (const selector of [
      '.target-row__right',
      '.tracking-row__right',
      '.tracking-column-header',
    ]) {
      const block = adventureWxss.split(selector + ' {')[1]?.split('}')[0]
      expect(block).toContain('gap: var(--target-action-gap)')
    }
    expect(adventureWxss).toMatch(/\.candidate-row\s*\{[\s\S]*min-height:\s*88rpx/)
    expect(adventureWxss).toContain('overflow-wrap: anywhere')
    expect(adventureWxss).not.toMatch(/\.candidate-row--disabled\s*\{[\s\S]*opacity\s*:/)
    expect(adventureWxml).not.toContain('candidate-row--disabled')
  })

  it('移除追蹤目標內重複的狀態文字', () => {
    expect(adventureWxml).not.toContain('class="tracking-row__state"')
    expect(adventureWxml).not.toContain('技能追蹤 · 不參與計算')
    expect(adventureWxml).not.toContain('hint="Lv.0 僅供查看，不參與計算"')
  })

  it('不在冒險士頭像下顯示所在船名', () => {
    expect(adventureWxml).not.toContain('class="officer-card__ship"')
  })

  it('uses real buttons for target deletion and standard target actions', () => {
    expect(
      adventureWxml.match(
        /<button class="ui-button ui-button--secondary target-row__remove"[^>]*catchtap="onRemoveTarget"/g,
      ),
    ).toHaveLength(2)
    expect(adventureWxml).toContain('class="ui-button ui-button--secondary"')
    expect(adventureWxml).toContain('class="ui-button ui-button--primary"')
  })
})

describe('配置衝突綁定操作與對象', () => {
  const now = '2026-01-01T00:00:00.000Z'
  const setupConflict = async (action: string = 'classifyConfig') => {
    const fleetState = createFleetState()
    fleetState.ships.forEach((ship) => {
      ship.mode = 'auto'
    })
    const records = new Map([
      [
        'A',
        {
          configId: 'A',
          name: '目前配置',
          scope: 'adventure',
          fleetState: structuredClone(fleetState),
          schemaVersion: 1,
          version: 1,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: now,
        },
      ],
      [
        'L',
        {
          configId: 'L',
          name: '舊配置',
          scope: 'unclassified',
          fleetState: structuredClone(fleetState),
          schemaVersion: 1,
          version: 1,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: now,
        },
      ],
    ])
    const writes: unknown[] = []
    adventureMockCallFunction.mockImplementation(
      async ({
        data,
      }: {
        data: {
          action: string
          configId: string
          expectedVersion?: number
          force?: boolean
          fleetState?: ReturnType<typeof createFleetState>
        }
      }) => {
        if (data.action === 'authenticate')
          return { result: { ok: true, data: { authenticated: true } } }
        if (data.action === 'listMyConfigs')
          return {
            result: {
              ok: true,
              data: [records.get('A')].map((record) => {
                const { configId, name, scope, version, updatedAt, lastUsedAt } = record!
                return { configId, name, scope, version, updatedAt, lastUsedAt }
              }),
            },
          }
        if (data.action === 'listUnclassifiedConfigs')
          return {
            result: {
              ok: true,
              data: [records.get('L')].map((record) => {
                const { configId, name, scope, version, updatedAt, lastUsedAt } = record!
                return { configId, name, scope, version, updatedAt, lastUsedAt }
              }),
            },
          }
        if (data.action === 'loadConfig')
          return { result: { ok: true, data: structuredClone(records.get(data.configId)) } }
        if (data.action === action && records.get(data.configId)?.version === 1) {
          // 模擬前置讀取後、CAS 提交前另一裝置變更版本，L 仍未分類。
          const current = records.get(data.configId)!
          records.set(data.configId, { ...current, version: current.version + 1 })
          return { result: { ok: false, code: 'conflict', message: '版本衝突' } }
        }
        if (data.action === 'updateConfig') {
          if (!data.force && data.expectedVersion !== records.get(data.configId)?.version)
            return { result: { ok: false, code: 'conflict', message: '版本衝突' } }
          writes.push(structuredClone(data))
          const current = records.get(data.configId)!
          const updated = {
            ...current,
            fleetState: structuredClone(data.fleetState!),
            version: current.version + 1,
          }
          records.set(data.configId, updated)
          return { result: { ok: true, data: updated } }
        }
        throw new Error(`unexpected action: ${data.action}`)
      },
    )
    wxStub.showModal.mockImplementation(
      (options: { success?: (result: { confirm: boolean }) => void }) =>
        options.success?.({ confirm: true }),
    )
    const page = createPageInstance()
    page.onLoad()
    await page.onConfigLogin()
    await page.onConfigLoad({ currentTarget: { dataset: { id: 'A' } } } as never)
    return { page, records, writes }
  }

  it('載入 A 後分類 L 的 CAS 衝突不得 force 更新 A', async () => {
    const { page, records, writes } = await setupConflict()
    const original = structuredClone(records.get('A'))
    await page.onConfigClassify({
      currentTarget: { dataset: { id: 'L', scope: 'adventure' } },
    } as never)
    expect(page.data.showConflictDialog).toBe(true)
    expect(records.get('L')).toMatchObject({ version: 2, scope: 'unclassified' })
    page.onConflictForceOverwrite()
    await vi.waitFor(() => expect(page.data.showConflictDialog).toBe(false))
    expect(writes).toHaveLength(0)
    expect(records.get('A')).toEqual(original)
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'updateConfig'),
    ).toHaveLength(0)
  })
  it('分類衝突刷新 L 清單，不重新載入或放棄 active A', async () => {
    const { page, records } = await setupConflict()
    const original = structuredClone(records.get('A'))
    await page.onConfigClassify({
      currentTarget: { dataset: { id: 'L', scope: 'adventure' } },
    } as never)
    expect(page.data.conflictConfigName).toBe('舊配置')
    expect(page.data.conflictCanForce).toBe(false)
    adventureMockCallFunction.mockClear()
    page.onConflictReload()
    await vi.waitFor(() =>
      expect(
        adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'listMyConfigs'),
      ).toHaveLength(1),
    )
    expect(
      adventureMockCallFunction.mock.calls.filter(
        ([arg]) => arg.data.action === 'listUnclassifiedConfigs',
      ),
    ).toHaveLength(1)
    await vi.waitFor(() => expect(page.data.configListState).toBe('ready'))
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
    ).toHaveLength(0)
    expect(records.get('A')).toEqual(original)
    expect(page.data.activeConfigId).toBe('A')
  })

  it.each(['renameConfig', 'deleteConfig'])(
    '%s 衝突即使 active ID 相同也不能覆蓋',
    async (action) => {
      const { page, records, writes } = await setupConflict(action)
      if (action === 'renameConfig') {
        page.onConfigRename()
        page.onConfigNameInput({ detail: { value: '新名稱' } } as never)
        await page.onConfigModalConfirm()
      } else {
        page.onConfigDelete()
        await vi.waitFor(() => expect(page.data.showConflictDialog).toBe(true))
      }
      const original = structuredClone(records.get('A'))
      expect(page.data.showConflictDialog).toBe(true)
      expect(page.data.conflictCanForce).toBe(false)
      page.onConflictForceOverwrite()
      expect(writes).toHaveLength(0)
      expect(records.get('A')).toEqual(original)
    },
  )

  it('確認覆蓋後雲端再次變動，不可追寫到比確認時更新的版本', async () => {
    const { page, records, writes } = await setupConflict('updateConfig')
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    await page.onConfigSave()
    let confirm!: (result: { confirm: boolean }) => Promise<void>
    wxStub.showModal.mockImplementation(({ success }) => {
      confirm = success
    })
    await page.onConflictForceOverwrite()
    await vi.waitFor(() => expect(confirm).toBeTypeOf('function'))
    const v3 = { ...records.get('A')!, version: 3, name: '別台裝置的新存檔' }
    records.set('A', v3)
    await confirm({ confirm: true })
    expect(writes).toHaveLength(0)
    expect(records.get('A')).toEqual(v3)
    expect(page.data.configStatus).toBe('unsaved')
    expect(page.data.showConflictDialog).toBe(true)
  })

  it('確認後以剛讀取的雲端版本保存同一配置與捕獲快照', async () => {
    const { page, records, writes } = await setupConflict('updateConfig')
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    await page.onConfigSave()
    expect(page.data.conflictConfigName).toBe('目前配置')
    expect(page.data.conflictCanForce).toBe(true)
    page.onConflictForceOverwrite()
    await vi.waitFor(() => expect(page.data.configStatus).toBe('saved'))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({
      configId: 'A',
      expectedVersion: 2,
      force: false,
      fleetState: {
        ships: [
          expect.objectContaining({ mode: 'manual' }),
          ...records.get('A')!.fleetState.ships.slice(1),
        ],
      },
    })
    expect(page.data.conflictConfigName).toBe('')
    expect(page.data.showConflictDialog).toBe(false)
  })

  it('衝突彈窗期間編輯使舊 force 授權與按鈕失效', async () => {
    const { page, writes } = await setupConflict('updateConfig')
    await page.onConfigSave()
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    expect(page.data.conflictCanForce).toBe(false)
    page.onConflictForceOverwrite()
    expect(writes).toHaveLength(0)
    expect(page.data.mode).toBe('manual')
    expect(page.data.configStatus).toBe('unsaved')
  })

  it.each(['edit', 'switch', 'cancel', 'unload'])(
    '第二次確認等待期間 %s 使舊 force 無法提交',
    async (change) => {
      const { page, records, writes } = await setupConflict('updateConfig')
      await page.onConfigSave()
      let confirm!: (result: { confirm: boolean }) => void
      wxStub.showModal.mockImplementation((options: { success?: typeof confirm }) => {
        confirm = options.success!
      })
      await page.onConflictForceOverwrite()
      if (change === 'edit')
        page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
      if (change === 'switch') {
        records.set('B', { ...records.get('A')!, configId: 'B', name: '另一配置' })
        page.onConfigLoad({ currentTarget: { dataset: { id: 'B' } } } as never)
        await vi.waitFor(() => expect(page.data.activeConfigId).toBe('B'))
      }
      if (change === 'cancel') page.onConflictCancel()
      if (change === 'unload') page.onUnload()
      confirm({ confirm: true })
      expect(writes).toHaveLength(0)
    },
  )

  it('衝突後新編輯再刷新只更新清單，保留新草稿', async () => {
    const { page, writes } = await setupConflict('updateConfig')
    await page.onConfigSave()
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    adventureMockCallFunction.mockClear()
    page.onConflictReload()
    await vi.waitFor(() =>
      expect(
        adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'listMyConfigs'),
      ).toHaveLength(1),
    )
    expect(
      adventureMockCallFunction.mock.calls.filter(
        ([arg]) => arg.data.action === 'listUnclassifiedConfigs',
      ),
    ).toHaveLength(1)
    await vi.waitFor(() => expect(page.data.configListState).toBe('ready'))
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
    ).toHaveLength(0)
    expect(page.data.mode).toBe('manual')
    expect(page.data.configStatus).toBe('unsaved')
    expect(writes).toHaveLength(0)
  })
})

describe('登入延續與重試保護草稿回歸', () => {
  it.each([false, true])('登入等待列表時新編輯保留草稿，非空列表=%s', async (hasConfig) => {
    let resolveList!: (value: unknown) => void
    const waitingList = new Promise((resolve) => {
      resolveList = resolve
    })
    adventureMockCallFunction.mockImplementation(({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate')
        return Promise.resolve({ result: { ok: true, data: { authenticated: true } } })
      if (data.action === 'listMyConfigs') return waitingList
      if (data.action === 'listUnclassifiedConfigs')
        return Promise.resolve({ result: { ok: true, data: [] } })
      if (data.action === 'loadConfig')
        return Promise.resolve({
          result: {
            ok: true,
            data: {
              configId: 'other',
              name: '雲端配置',
              scope: 'adventure',
              version: 1,
              schemaVersion: 1,
              fleetState: createFleetState(),
              createdAt: '2026-10-01T00:00:00.000Z',
              updatedAt: '2026-10-01T00:00:00.000Z',
              lastUsedAt: '2026-10-01T00:00:00.000Z',
            },
          },
        })
      throw new Error('未預期操作')
    })
    const page = createPageInstance()
    await page.onLoad()
    const login = page.onConfigLogin()
    await vi.waitFor(() =>
      expect(
        adventureMockCallFunction.mock.calls.some(([arg]) => arg.data.action === 'listMyConfigs'),
      ).toBe(true),
    )
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    expect(page.data.configStatus).toBe('unsaved')
    resolveList({
      result: {
        ok: true,
        data: hasConfig
          ? [
              {
                configId: 'other',
                name: '雲端配置',
                scope: 'adventure',
                version: 1,
                updatedAt: '2026-10-01T00:00:00.000Z',
                lastUsedAt: '2026-10-01T00:00:00.000Z',
              },
            ]
          : [],
      },
    })
    await login
    expect(page.data.mode).toBe('manual')
    expect(page.data.configStatus).toBe('unsaved')
    expect(page.data.activeConfigId).toBeNull()
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
    ).toHaveLength(0)
  })

  it.each(['discard', 'save'] as const)(
    '載入失敗後編輯，取消保留草稿，%s 後才重試原配置',
    async (choice) => {
      let loadCalls = 0
      const now = '2026-10-01T00:00:00.000Z'
      adventureMockCallFunction.mockImplementation(
        async ({
          data,
        }: {
          data: {
            action: string
            configId?: string
            fleetState?: ReturnType<typeof createFleetState>
          }
        }) => {
          if (data.action === 'authenticate')
            return { result: { ok: true, data: { authenticated: true } } }
          if (data.action === 'listMyConfigs' || data.action === 'listUnclassifiedConfigs')
            return { result: { ok: true, data: [] } }
          if (data.action === 'saveAsConfig')
            return {
              result: {
                ok: true,
                data: {
                  configId: 'saved-draft',
                  name: '新草稿',
                  scope: 'adventure',
                  version: 1,
                  schemaVersion: 1,
                  fleetState: data.fleetState,
                  createdAt: now,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              },
            }
          if (data.action === 'loadConfig') {
            loadCalls += 1
            if (loadCalls === 1)
              return { result: { ok: false, code: 'not-found', message: '找不到配置' } }
            return {
              result: {
                ok: true,
                data: {
                  configId: data.configId,
                  name: '原重試目標',
                  scope: 'adventure',
                  version: 1,
                  schemaVersion: 1,
                  fleetState: createFleetState(),
                  createdAt: now,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              },
            }
          }
          throw new Error(`未預期操作：${data.action}`)
        },
      )
      const page = createPageInstance()
      await page.onLoad()
      await page.onConfigLogin()
      page.onConfigLoad({ currentTarget: { dataset: { id: 'retry-original' } } } as never)
      await vi.waitFor(() => expect(page.data.configLoadError).toBe('載入配置失敗'))
      page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
      await page.onConfigRetry()
      expect(page.data.showUnsavedGuard).toBe(true)
      expect(page.data.pendingAction).toEqual({ type: 'load', targetConfigId: 'retry-original' })
      expect(loadCalls).toBe(1)
      page.onUnsavedGuardCancel()
      expect(page.data.mode).toBe('manual')
      expect(page.data.configStatus).toBe('unsaved')
      await page.onConfigRetry()
      expect(loadCalls).toBe(1)
      if (choice === 'discard') page.onUnsavedGuardDiscard()
      else {
        await page.onUnsavedGuardSave()
        expect(page.data.showNameModal).toBe(true)
        expect(loadCalls).toBe(1)
        page.onConfigNameInput({ detail: { value: '新草稿' } } as never)
        await page.onConfigModalConfirm()
      }
      await vi.waitFor(() => expect(page.data.activeConfigId).toBe('retry-original'))
      expect(loadCalls).toBe(2)
      expect(page.data.configStatus).toBe('saved')
    },
  )
})

describe('登入列表延續失效回歸', () => {
  it('列表等待中編輯後卸載，不再開命名視窗或載入配置', async () => {
    let resolveList!: (value: unknown) => void
    const waitingList = new Promise((resolve) => {
      resolveList = resolve
    })
    adventureMockCallFunction.mockImplementation(({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate')
        return Promise.resolve({ result: { ok: true, data: { authenticated: true } } })
      if (data.action === 'listMyConfigs') return waitingList
      if (data.action === 'listUnclassifiedConfigs')
        return Promise.resolve({ result: { ok: true, data: [] } })
      throw new Error(`不應載入配置：${data.action}`)
    })
    const page = createPageInstance()
    await page.onLoad()
    const login = page.onConfigLogin()
    await vi.waitFor(() =>
      expect(
        adventureMockCallFunction.mock.calls.some(([arg]) => arg.data.action === 'listMyConfigs'),
      ).toBe(true),
    )
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    page.onUnload()
    const updates = vi.spyOn(page, 'setData')
    resolveList({ result: { ok: true, data: [] } })
    await login
    expect(updates).not.toHaveBeenCalled()
    expect(page.data.showNameModal).toBe(false)
    expect(page.data.mode).toBe('manual')
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
    ).toHaveLength(0)
  })
})

describe('保存後列表刷新仍保護新草稿', () => {
  it.each(['edit', 'unload'] as const)(
    '保存草稿後refresh等待中 %s 不再啟動pending load',
    async (change) => {
      let resolveList!: (value: unknown) => void
      const waitingList = new Promise((resolve) => {
        resolveList = resolve
      })
      let listCalls = 0
      let loadCalls = 0
      const now = '2026-10-01T00:00:00.000Z'
      adventureMockCallFunction.mockImplementation(
        async ({
          data,
        }: {
          data: { action: string; fleetState?: ReturnType<typeof createFleetState> }
        }) => {
          if (data.action === 'authenticate')
            return { result: { ok: true, data: { authenticated: true } } }
          if (data.action === 'listUnclassifiedConfigs') return { result: { ok: true, data: [] } }
          if (data.action === 'listMyConfigs') {
            listCalls += 1
            return listCalls === 2 ? waitingList : { result: { ok: true, data: [] } }
          }
          if (data.action === 'loadConfig') {
            loadCalls += 1
            return { result: { ok: false, code: 'not-found', message: '找不到配置' } }
          }
          if (data.action === 'saveAsConfig')
            return {
              result: {
                ok: true,
                data: {
                  configId: 'saved-draft',
                  name: '保存草稿',
                  scope: 'adventure',
                  version: 1,
                  schemaVersion: 1,
                  fleetState: data.fleetState,
                  createdAt: now,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              },
            }
          throw new Error(`未預期操作：${data.action}`)
        },
      )
      const page = createPageInstance()
      await page.onLoad()
      await page.onConfigLogin()
      page.onConfigLoad({ currentTarget: { dataset: { id: 'retry-original' } } } as never)
      await vi.waitFor(() => expect(page.data.configLoadError).toBe('載入配置失敗'))
      page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
      await page.onConfigRetry()
      expect(page.data.showUnsavedGuard).toBe(true)
      await page.onUnsavedGuardSave()
      page.onConfigNameInput({ detail: { value: '保存草稿' } } as never)
      const saving = page.onConfigModalConfirm()
      await vi.waitFor(() => expect(listCalls).toBe(2))
      expect(page.data.activeConfigId).toBe('saved-draft')
      if (change === 'edit')
        page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'auto' } } as never)
      else page.onUnload()
      const updates = vi.spyOn(page, 'setData')
      resolveList({ result: { ok: true, data: [] } })
      await saving
      expect(loadCalls).toBe(1)
      if (change === 'edit') {
        expect(page.data.mode).toBe('auto')
        expect(page.data.configStatus).toBe('unsaved')
      } else expect(updates).not.toHaveBeenCalled()
    },
  )
})

describe('配置列表与重試亂序回歸', () => {
  it('較新重試列表先回覆，舊登入列表不能覆蓋或發起載入', async () => {
    let resolveOld!: (value: unknown) => void
    const waiting = new Promise((resolve) => {
      resolveOld = resolve
    })
    let calls = 0
    const summary = (configId: string) => ({
      configId,
      name: configId,
      scope: 'adventure',
      version: 1,
      updatedAt: '2026-10-01T00:00:00.000Z',
      lastUsedAt: '2026-10-01T00:00:00.000Z',
    })
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate')
        return { result: { ok: true, data: { authenticated: true } } }
      if (data.action === 'listUnclassifiedConfigs') return { result: { ok: true, data: [] } }
      if (data.action === 'listMyConfigs')
        return ++calls === 1 ? waiting : { result: { ok: true, data: [summary('new-list')] } }
      throw new Error(`不應載入：${data.action}`)
    })
    const page = createPageInstance()
    await page.onLoad()
    const login = page.onConfigLogin()
    await vi.waitFor(() => expect(calls).toBe(1))
    await page.onConfigRetry()
    resolveOld({ result: { ok: true, data: [summary('old-list')] } })
    await login
    expect(page.data.configList).toEqual([summary('new-list')])
    expect(
      adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
    ).toHaveLength(0)
  })

  it('原配置連續載入兩次失敗後，仍可第三次重試成功', async () => {
    let loads = 0
    const now = '2026-10-01T00:00:00.000Z'
    adventureMockCallFunction.mockImplementation(
      async ({ data }: { data: { action: string; configId?: string } }) => {
        if (data.action === 'authenticate')
          return { result: { ok: true, data: { authenticated: true } } }
        if (data.action === 'listMyConfigs' || data.action === 'listUnclassifiedConfigs')
          return { result: { ok: true, data: [] } }
        if (data.action === 'loadConfig') {
          loads += 1
          if (loads < 3) return { result: { ok: false, code: 'not-found', message: '找不到配置' } }
          return {
            result: {
              ok: true,
              data: {
                configId: data.configId,
                name: '重試成功',
                scope: 'adventure',
                version: 1,
                schemaVersion: 1,
                fleetState: createFleetState(),
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        }
        throw new Error(`未預期操作：${data.action}`)
      },
    )
    const page = createPageInstance()
    await page.onLoad()
    await page.onConfigLogin()
    page.onConfigLoad({ currentTarget: { dataset: { id: 'retry-original' } } } as never)
    await vi.waitFor(() => expect(page.data.configLoadError).toBe('載入配置失敗'))
    await page.onConfigRetry()
    expect(loads).toBe(2)
    expect(page.data.configLoadError).toBe('載入配置失敗')
    await page.onConfigRetry()
    expect(loads).toBe(3)
    expect(page.data.activeConfigId).toBe('retry-original')
  })

  it('兩次載入逆序回覆只保留最後選取配置', async () => {
    const resolvers = new Map<string, (value: unknown) => void>()
    const now = '2026-10-01T00:00:00.000Z'
    adventureMockCallFunction.mockImplementation(
      async ({ data }: { data: { action: string; configId?: string } }) => {
        if (data.action === 'authenticate')
          return { result: { ok: true, data: { authenticated: true } } }
        if (data.action === 'listMyConfigs' || data.action === 'listUnclassifiedConfigs')
          return { result: { ok: true, data: [] } }
        if (data.action === 'loadConfig')
          return new Promise((resolve) => {
            resolvers.set(data.configId!, resolve)
          })
        throw new Error(`未預期操作：${data.action}`)
      },
    )
    const page = createPageInstance()
    await page.onLoad()
    await page.onConfigLogin()
    page.onConfigLoad({ currentTarget: { dataset: { id: 'A' } } } as never)
    page.onConfigLoad({ currentTarget: { dataset: { id: 'B' } } } as never)
    const result = (configId: string) => ({
      result: {
        ok: true,
        data: {
          configId,
          name: configId,
          scope: 'adventure',
          version: 1,
          schemaVersion: 1,
          fleetState: createFleetState(),
          createdAt: now,
          updatedAt: now,
          lastUsedAt: now,
        },
      },
    })
    resolvers.get('B')!(result('B'))
    await vi.waitFor(() => expect(page.data.activeConfigId).toBe('B'))
    resolvers.get('A')!(result('A'))
    await Promise.resolve()
    await Promise.resolve()
    expect(page.data.activeConfigId).toBe('B')
  })
})

describe('放棄修改先還原保存基線', () => {
  const setupBaseline = async () => {
    const fleetState = createFleetState()
    fleetState.ships.forEach((ship) => {
      ship.mode = 'auto'
    })
    fleetState.ships[0]!.targets = [
      { id: 'saved-target', skillId: 'skill_skill400591', targetLevel: 1 },
    ]
    const now = '2026-10-01T00:00:00.000Z'
    adventureMockCallFunction.mockImplementation(
      async ({ data }: { data: { action: string; configId?: string } }) => {
        if (data.action === 'authenticate')
          return { result: { ok: true, data: { authenticated: true } } }
        if (data.action === 'listMyConfigs')
          return {
            result: {
              ok: true,
              data: [
                {
                  configId: 'baseline',
                  name: '保存基線',
                  scope: 'adventure',
                  version: 1,
                  updatedAt: now,
                  lastUsedAt: now,
                },
              ],
            },
          }
        if (data.action === 'listUnclassifiedConfigs') return { result: { ok: true, data: [] } }
        if (data.action === 'loadConfig' && data.configId === 'baseline')
          return {
            result: {
              ok: true,
              data: {
                configId: 'baseline',
                name: '保存基線',
                scope: 'adventure',
                version: 1,
                schemaVersion: 1,
                fleetState: structuredClone(fleetState),
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
              },
            },
          }
        if (data.action === 'loadConfig' || data.action === 'deleteConfig')
          return { result: { ok: false, code: 'network', message: '暫時無法完成操作' } }
        throw new Error(`未預期操作：${data.action}`)
      },
    )
    wxStub.showModal.mockImplementation(
      (options: { success?: (result: { confirm: boolean }) => void }) =>
        options.success?.({ confirm: true }),
    )
    const page = createPageInstance()
    await page.onLoad()
    await page.onConfigLogin()
    await page.onConfigLoad({ currentTarget: { dataset: { id: 'baseline' } } } as never)
    return page
  }
  const request = (page: ReturnType<typeof createPageInstance>, action: string) => {
    if (action === 'delete') page.onConfigDelete()
    else page.onConfigLoad({ currentTarget: { dataset: { id: 'failed-target' } } } as never)
  }

  it.each(['load', 'delete'])('編輯後 %s 失敗，切換保留草稿，刪除沿用放棄結果', async (action) => {
    const page = await setupBaseline()
    const baselineTargets = structuredClone(page.data.targets)
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    request(page, action)
    expect(page.data.showUnsavedGuard).toBe(true)
    page.onUnsavedGuardCancel()
    expect(page.data.mode).toBe('manual')
    expect(page.data.configStatus).toBe('unsaved')
    request(page, action)
    page.onUnsavedGuardDiscard()
    await vi.waitFor(() =>
      expect(
        adventureMockCallFunction.mock.calls.filter(
          ([arg]) =>
            arg.data.action === (action === 'delete' ? 'deleteConfig' : 'loadConfig') &&
            (action === 'delete' || arg.data.configId === 'failed-target'),
        ),
      ).toHaveLength(1),
    )
    expect(page.data.mode).toBe(action === 'load' ? 'manual' : 'auto')
    if (action === 'delete') expect(page.data.targets).toEqual(baselineTargets)
    expect(page.data.configStatus).toBe(action === 'load' ? 'unsaved' : 'saved')
    expect(page.data.proposalPreview).toBeNull()
    expect(page.data.canUndoProposal).toBe(false)
    expect(page.data.showUnsavedGuard).toBe(false)
    if (action === 'load') {
      await vi.waitFor(() => expect(page.data.configLoadError).toBe('載入配置失敗'))
      await page.onConfigRetry()
      expect(page.data.showUnsavedGuard).toBe(true)
      page.onUnsavedGuardDiscard()
      expect(
        adventureMockCallFunction.mock.calls.filter(
          ([arg]) => arg.data.action === 'loadConfig' && arg.data.configId === 'failed-target',
        ),
      ).toHaveLength(2)
    }
    // 請求送出不表示已收到失敗回覆，等待配置操作結束再新建。
    await vi.waitFor(() => expect(page.data.configBusy).toBe(''))
    page.onConfigNew()
    if (action === 'load') {
      expect(page.data.showUnsavedGuard).toBe(true)
      page.onUnsavedGuardDiscard()
    }
    expect(page.data.showUnsavedGuard).toBe(false)
    expect(page.data.activeConfigId).toBeNull()
  })

  it.each(['new', 'delete', 'rename'])(
    '%s 還原失敗保留守衛、草稿與原 pending，不執行後續操作',
    async (action) => {
      const page = await setupBaseline()
      page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
      if (action === 'new') page.onConfigNew()
      else if (action === 'rename') page.onConfigRename()
      else request(page, action)
      const pending = structuredClone(page.data.pendingAction)
      const loadCount = adventureMockCallFunction.mock.calls.filter(
        ([arg]) => arg.data.action === 'loadConfig',
      ).length
      // 只替代解析失敗邊界，實際 Controller、守衛與 pending 操作仍照常執行。
      const parser = vi.spyOn(fleetConfigContracts, 'parseFleetState').mockReturnValueOnce(null)
      try {
        page.onUnsavedGuardDiscard()
        expect(page.data.showUnsavedGuard).toBe(true)
        expect(page.data.pendingAction).toEqual(pending)
        expect(page.data.configStatus).toBe('unsaved')
        expect(page.data.mode).toBe('manual')
        expect(page.data.activeConfigId).toBe('baseline')
        expect(page.data.showNameModal).toBe(false)
        expect(
          adventureMockCallFunction.mock.calls.filter(([arg]) => arg.data.action === 'loadConfig'),
        ).toHaveLength(loadCount)
        expect(
          adventureMockCallFunction.mock.calls.filter(
            ([arg]) => arg.data.action === 'deleteConfig',
          ),
        ).toHaveLength(0)
        expect(wxStub.showToast).toHaveBeenCalledWith(
          expect.objectContaining({ title: expect.stringMatching(/還原/) }),
        )
      } finally {
        parser.mockRestore()
      }
      page.onUnsavedGuardDiscard()
      expect(page.data.showUnsavedGuard).toBe(false)
      if (action === 'rename') {
        expect(page.data.showNameModal).toBe(true)
        expect(page.data.mode).toBe('auto')
        expect(page.data.configStatus).toBe('saved')
      }
    },
  )
})

describe('冒險預設 28 目標的保存基線', () => {
  it.each(['saveAs', 'rename'])('%s 另存保留等級，改名放棄時全部目標還原 Lv.0', async (action) => {
    const page = createPageInstance()
    await page.onLoad()
    const fleetState = createFleetState()
    fleetState.ships.forEach((ship) => {
      ship.mode = 'auto'
    })
    fleetState.ships[0]!.targets = page.data.targets.map(({ id, skillId, targetLevel }) => ({
      id,
      skillId,
      targetLevel,
    }))
    expect(fleetState.ships[0]!.targets).toHaveLength(28)
    const now = '2026-10-01T00:00:00.000Z'
    adventureMockCallFunction.mockImplementation(async ({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate')
        return { result: { ok: true, data: { authenticated: true } } }
      if (data.action === 'listMyConfigs')
        return {
          result: {
            ok: true,
            data: [
              {
                configId: 'adventure-baseline',
                name: '冒險基線',
                scope: 'adventure',
                version: 1,
                updatedAt: now,
                lastUsedAt: now,
              },
            ],
          },
        }
      if (data.action === 'listUnclassifiedConfigs') return { result: { ok: true, data: [] } }
      if (data.action === 'loadConfig')
        return {
          result: {
            ok: true,
            data: {
              configId: 'adventure-baseline',
              name: '冒險基線',
              scope: 'adventure',
              version: 1,
              schemaVersion: 1,
              fleetState,
              createdAt: now,
              updatedAt: now,
              lastUsedAt: now,
            },
          },
        }
      throw new Error(`未預期操作：${data.action}`)
    })
    await page.onConfigLogin()
    await page.onConfigLoad({ currentTarget: { dataset: { id: 'adventure-baseline' } } } as never)
    const id = page.data.targets[0]!.id
    page.onTargetLevelBlur({ currentTarget: { dataset: { id } }, detail: { value: '2' } } as never)
    expect(page.data.targets[0]!.targetLevel).toBe(2)
    if (action === 'rename') page.onConfigRename()
    else {
      page.onConfigSaveAs()
      expect(page.data.showNameModal).toBe(true)
      expect(page.data.targets[0]!.targetLevel).toBe(2)
      expect(page.data.configStatus).toBe('unsaved')
      return
    }
    expect(page.data.showUnsavedGuard).toBe(true)
    page.onUnsavedGuardDiscard()
    expect(page.data.showNameModal).toBe(true)
    expect(page.data.targets).toHaveLength(28)
    expect(page.data.targets.every((target) => target.targetLevel === 0)).toBe(true)
    expect(page.data.configStatus).toBe('saved')
  })
})

describe('冒險技能詳情與目標選擇器交接', () => {
  const skillEvent = (id: string) =>
    ({ currentTarget: { dataset: {} }, detail: { skillId: id } }) as never
  it('目標選擇器開詳情時收起，關閉後恢復搜尋、選取及載入窗口並可繼續選擇', () => {
    const page = createPageInstance()
    page.onLoad()
    const skillId = 'skill_skillT0172'
    page.onAddTarget()
    page.onSkillSearchInput({ detail: { value: '採集' } } as never)
    page.onSkillListReachEnd()
    expect(page.data.manualSkills).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: skillId })]),
    )
    const original = {
      search: page.data.skillSearchText,
      selected: page.data.selectedSkillId,
      skills: structuredClone(page.data.manualSkills),
      more: page.data.manualSkillHasMore,
      targets: structuredClone(page.data.targets),
    }
    expect(page.data.showTargetPicker).toBe(true)
    page.onSkillTap(skillEvent(skillId))
    expect(page.data.sheetSkill).toMatchObject({ id: skillId })
    expect(page.data.showTargetPicker).toBe(false)
    expect(page.data.resumeTargetPickerAfterSkillSheet).toBe(true)
    page.onSheetDismiss()
    expect(page.data.sheetSkill).toBeNull()
    expect(page.data.showTargetPicker).toBe(true)
    expect(page.data.resumeTargetPickerAfterSkillSheet).toBe(false)
    expect({
      search: page.data.skillSearchText,
      selected: page.data.selectedSkillId,
      skills: page.data.manualSkills,
      more: page.data.manualSkillHasMore,
      targets: page.data.targets,
    }).toEqual(original)
    page.onSkillSelect(skillEvent(skillId))
    expect(page.data.targets.find((target) => target.skillId === skillId)).toMatchObject({
      targetLevel: 1,
    })
    expect(page.data.showTargetPicker).toBe(false)
  })
  it('從目標列開普通詳情並關閉，不憑空開啟目標選擇器', () => {
    const page = createPageInstance()
    page.onLoad()
    const skillId = page.data.targets[0]!.skillId!
    page.onTargetSkillTap(skillEvent(skillId))
    expect(page.data.sheetSkill).toMatchObject({ id: skillId })
    page.onSheetDismiss()
    expect(page.data.sheetSkill).toBeNull()
    expect(page.data.showTargetPicker).toBe(false)
    expect(page.data.resumeTargetPickerAfterSkillSheet).toBe(false)
  })
  it('手動配隊的已選技能關閉詳情後仍保持，且不開目標選擇器', () => {
    const page = createPageInstance()
    page.onLoad()
    const skillId = 'skill_skillT0172'
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } } as never)
    page.onSkillSelect(skillEvent(skillId))
    expect(page.data.selectedSkillId).toBe(skillId)
    page.onSkillTap(skillEvent(skillId))
    page.onSheetDismiss()
    expect(page.data.selectedSkillId).toBe(skillId)
    expect(page.data.showTargetPicker).toBe(false)
  })
  it('未知技能不收起原選擇器', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onAddTarget()
    page.onSkillTap(skillEvent('unknown-skill'))
    expect(page.data.sheetSkill).toBeNull()
    expect(page.data.showTargetPicker).toBe(true)
  })
  it.each(['reverse', 'unload'])('%s 清除恢復旗標，延後dismiss不再打開選擇器', (action) => {
    const page = createPageInstance()
    page.onLoad()
    const skillId = page.data.targets[0]!.skillId!
    page.onAddTarget()
    page.onSkillTap(skillEvent(skillId))
    if (action === 'reverse') {
      page.onReverseLookup()
      expect(wxStub.navigateTo).toHaveBeenCalledWith({
        url: `/pages/catalog/index?skillId=${skillId}`,
      })
    } else page.onUnload()
    expect(page.data.showTargetPicker).toBe(false)
    expect(page.data.resumeTargetPickerAfterSkillSheet).toBe(false)
    page.onSheetDismiss()
    expect(page.data.showTargetPicker).toBe(false)
    expect(page.data.sheetSkill).toBeNull()
  })
})

describe('配隊計算生命週期', () => {
  const prepare = () => {
    const page = createPageInstance()
    page.onLoad()
    const target = page.data.targets[0]!
    page.onSkillSelect({ currentTarget: { dataset: { id: target.skillId } } } as never)
    return page
  }

  it('先顯示可取消狀態並保持編隊和 dirty；重複點擊不提早清理任務', async () => {
    const page = prepare()
    const before = structuredClone(page.data.typeZones)
    const dirty = page.data.configStatus
    const first = page.onRecalculate()
    expect(page.data.isCalculating).toBe(true)
    expect(page.data.calculation).toMatchObject({ status: 'preparing', progress: null })
    expect(page.data.proposalPreview).toBeNull()
    expect(page.data.typeZones).toEqual(before)
    expect(page.data.configStatus).toBe(dirty)
    await page.onRecalculate()
    expect(page.data.isCalculating).toBe(true)
    page.onCancelCalculation()
    await first
    expect(page.data.isCalculating).toBe(false)
    expect(page.data.calculation).toMatchObject({ status: 'cancelled' })
    expect(page.data.proposalPreview).toBeNull()
  })

  it('條件變更取消舊計算，立即重試不被舊 finally 清掉', async () => {
    const page = prepare()
    const first = page.onRecalculate()
    const target = (page.data.targets as { id: string }[])[0]!
    page.onTargetLevelBlur({
      currentTarget: { dataset: { id: target.id } },
      detail: { value: '2' },
    } as never)
    expect(page.data.isCalculating).toBe(false)
    const second = page.onRecalculate()
    await first
    expect(page.data.isCalculating).toBe(true)
    expect(page.data.proposalPreview).toBeNull()
    await second
    expect(page.data.isCalculating).toBe(false)
    expect(page.data.calculation).toBeNull()
    expect(page.data.proposalPreview).not.toBeNull()
  })

  it.each(['factory', 'next'])('%s 拋錯恢復可重試狀態，不改編隊或 dirty', async (source) => {
    const page = prepare()
    const before = structuredClone(page.data.typeZones)
    const dirty = page.data.configStatus
    const factory = vi.spyOn(calculationSolver, 'createAdventureTargetCalculation')
    if (source === 'factory')
      factory.mockImplementationOnce(() => {
        throw Error('建立失敗')
      })
    else
      factory.mockImplementationOnce(function* () {
        yield {
          phase: 'preparing',
          processedCandidates: 0,
          totalCandidates: 0,
          candidateFraction: 0,
        }
        throw Error('步進失敗')
      })
    try {
      await page.onRecalculate()
      expect(page.data.isCalculating).toBe(false)
      expect(page.data.calculation).toMatchObject({ status: 'error' })
      expect(page.data.proposalPreview).toBeNull()
      expect(page.data.typeZones).toEqual(before)
      expect(page.data.configStatus).toBe(dirty)
      await page.onRecalculate()
      expect(page.data.proposalPreview).not.toBeNull()
      expect(page.data.calculation).toBeNull()
    } finally {
      factory.mockRestore()
    }
  })

  it('同輸入直接復用方案，目標或成員基線變更後重算', async () => {
    const page = prepare()
    const factory = vi.spyOn(calculationSolver, 'createAdventureTargetCalculation')
    try {
      await page.onRecalculate()
      expect(factory).toHaveBeenCalledTimes(1)
      const original = structuredClone(page.data.proposalPreview)
      page.onProposalCancel()
      await page.onRecalculate()
      expect(factory).toHaveBeenCalledTimes(1)
      expect(page.data.proposalPreview).toEqual(original)
      const target = (page.data.targets as { id: string }[])[0]!
      page.onTargetLevelBlur({
        currentTarget: { dataset: { id: target.id } },
        detail: { value: '2' },
      } as never)
      await page.onRecalculate()
      expect(factory).toHaveBeenCalledTimes(2)
      page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
      await page.onRecalculate()
      expect(factory).toHaveBeenCalledTimes(3)
    } finally {
      factory.mockRestore()
    }
  })

  it('航海士實際貢獻變更即使 ID 與基線相同也不命中快取', async () => {
    const page = prepare()
    const factory = vi.spyOn(calculationSolver, 'createAdventureTargetCalculation')
    let changed: { level: number } | undefined
    let originalLevel = 0
    try {
      await page.onRecalculate()
      const targetSkillId = (page.data.targets as { skillId: string }[])[0]!.skillId
      changed = factory.mock.calls[0]![0].officers.flatMap(
        (officer) => officer.adventureSkills,
      ).find((skill) => skill.skillId === targetSkillId)
      expect(changed).toBeDefined()
      originalLevel = changed!.level
      changed!.level += 1
      page.onProposalCancel()
      await page.onRecalculate()
      expect(factory).toHaveBeenCalledTimes(2)
      expect(page.data.proposalPreview).not.toBeNull()
    } finally {
      if (changed) changed.level = originalLevel
      factory.mockRestore()
    }
  })

  it('成員及模式變更同步取消，不產生過期預覽', async () => {
    const page = prepare()
    const first = page.onRecalculate()
    page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    expect(page.data.isCalculating).toBe(false)
    await first
    expect(page.data.proposalPreview).toBeNull()
    const second = page.onRecalculate()
    page.onModeTap({ currentTarget: { dataset: { mode: 'manual' } } } as never)
    expect(page.data.isCalculating).toBe(false)
    await second
    expect(page.data.proposalPreview).toBeNull()
  })

  it('onHide 取消後 onShow 可重算，onUnload 後連同步取消也不再 setData', async () => {
    const page = prepare()
    const first = page.onRecalculate()
    page.onHide()
    await first
    expect(page.data.isCalculating).toBe(false)
    expect(page.data.proposalPreview).toBeNull()
    page.onShow()
    const second = page.onRecalculate()
    const setData = vi.spyOn(page, 'setData')
    page.onUnload()
    await second
    page.onSheetDismiss()
    expect(setData).not.toHaveBeenCalled()
  })
})

describe('登入延續的頁面實例保護', () => {
  it.each([
    ['login', 'success'],
    ['login', 'failure'],
    ['save', 'success'],
    ['save', 'failure'],
    ['saveAs', 'success'],
    ['saveAs', 'failure'],
    ['dirtySave', 'success'],
    ['dirtySave', 'failure'],
  ])('%s 等待登入時卸載，%s 回應不更新視圖或延續配置', async (entry, response) => {
    let resolveAuthentication!: (value: unknown) => void
    let rejectAuthentication!: (reason: Error) => void
    const authentication = new Promise((resolve, reject) => {
      resolveAuthentication = resolve
      rejectAuthentication = reject
    })
    adventureMockCallFunction.mockImplementation(({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate') return authentication
      throw Error('卸載後不應延續配置')
    })
    const page = createPageInstance()
    await page.onLoad()
    if (entry === 'dirtySave')
      page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
    const pending =
      entry === 'login'
        ? page.onConfigLogin()
        : entry === 'saveAs'
          ? page.onConfigSaveAs()
          : page.onConfigSave()
    const completion = Promise.resolve(pending).then(
      () => null,
      (error: unknown) => error,
    )
    expect(adventureMockCallFunction).toHaveBeenCalledTimes(1)
    page.onUnload()
    const setData = vi.spyOn(page, 'setData')
    wxStub.showToast.mockClear()
    wxStub.showModal.mockClear()
    if (response === 'success')
      resolveAuthentication({ result: { ok: true, data: { authenticated: true } } })
    else rejectAuthentication(Error('延後網路失敗'))
    const error = await completion
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(error).toBeNull()
    expect(setData).not.toHaveBeenCalled()
    expect(wxStub.showToast).not.toHaveBeenCalled()
    expect(wxStub.showModal).not.toHaveBeenCalled()
    expect(adventureMockCallFunction.mock.calls.map(([arg]) => arg.data.action)).toEqual([
      'authenticate',
    ])
  })

  it.each(['login', 'save', 'saveAs', 'dirtySave'])(
    '認證完成後 %s 延續前卸載也不寫入或拒絕',
    async (entry) => {
      adventureMockCallFunction.mockResolvedValue({
        result: { ok: true, data: { authenticated: true } },
      })
      const page = createPageInstance()
      await page.onLoad()
      if (entry === 'dirtySave')
        page.onOfficerSelect({ currentTarget: { dataset: { id: 'officer_chast089' } } } as never)
      const originalSetData = page.setData.bind(page)
      let unloaded = false
      let writesAfterUnload = 0
      page.setData = (update, callback) => {
        if (unloaded) writesAfterUnload++
        originalSetData(update, callback)
        if (update.authStatus === 'authenticated') {
          void Promise.resolve().then(() => {
            page.onUnload()
            unloaded = true
          })
        }
      }
      const pending =
        entry === 'login'
          ? page.onConfigLogin()
          : entry === 'saveAs'
            ? page.onConfigSaveAs()
            : page.onConfigSave()
      const error = await Promise.resolve(pending).then(
        () => null,
        (reason: unknown) => reason,
      )
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(unloaded).toBe(true)
      expect(error).toBeNull()
      expect(writesAfterUnload).toBe(0)
      expect(adventureMockCallFunction.mock.calls.map(([arg]) => arg.data.action)).toEqual([
        'authenticate',
      ])
    },
  )

  it('相同頁面物件重新載入後，舊登入不得寫入新實例', async () => {
    let resolveAuthentication!: (value: unknown) => void
    adventureMockCallFunction.mockReturnValue(
      new Promise((resolve) => {
        resolveAuthentication = resolve
      }),
    )
    const page = createPageInstance()
    await page.onLoad()
    const completion = page.onConfigLogin().then(
      () => null,
      (error: unknown) => error,
    )
    await page.onLoad()
    const setData = vi.spyOn(page, 'setData')
    resolveAuthentication({ result: { ok: true, data: { authenticated: true } } })
    expect(await completion).toBeNull()
    expect(setData).not.toHaveBeenCalled()
    expect(adventureMockCallFunction).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])('登入成功時已返回=%s，同一前台返回展開清單', async (returned) => {
    let resolveAuthentication!: (value: unknown) => void
    adventureMockCallFunction.mockImplementation(({ data }: { data: { action: string } }) => {
      if (data.action === 'authenticate')
        return new Promise((resolve) => {
          resolveAuthentication = resolve
        })
      return { result: { ok: true, data: [] } }
    })
    const page = createPageInstance()
    await page.onLoad()
    const completion = page.onConfigLogin()
    page.onHide()
    if (returned) page.onShow()
    resolveAuthentication({ result: { ok: true, data: { authenticated: true } } })
    await expect(completion).resolves.toBeUndefined()
    if (!returned) {
      expect(page.data.expanded).toBe(false)
      page.onShow()
    }
    await vi.waitFor(() => expect(page.data.expanded).toBe(true))
    expect(page.data.authStatus).toBe('authenticated')
    expect(adventureMockCallFunction.mock.calls.map(([arg]) => arg.data.action)).toContain(
      'listMyConfigs',
    )
  })
})
