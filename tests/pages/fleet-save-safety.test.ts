import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFleetState, setShipMode } from '../../miniprogram/domain/battle-fleet'
import type { FleetState } from '../../miniprogram/contracts/battle-fleet'
import type { ClassifiedConfigScope } from '../../miniprogram/contracts/fleet-config'

type Scope = ClassifiedConfigScope
interface Editor {
  data: Record<string, unknown>
  setData(patch: Record<string, unknown>, done?: () => void): void
  onLoad(): void | Promise<void>
  onHide(): void
  onUnload(): void
  onConfigNew(): void
  onConfigToggle(): void
  onConfigReload(): void
  onConfigLogin(): Promise<void>
  onModeTap(event: { currentTarget: { dataset: object }; detail: { mode: string } }): void
  onConfigLoad(event: { currentTarget: { dataset: object }; detail: { id: string } }): void
  onConfigSave(): Promise<void>
  onConfigSaveAs(): void
  onConfigModalCancel(): void
  onConfigRetry(): Promise<void>
  onConfigDelete(): void
  onConfigRename(): void
  onConfigModalConfirm(event: {
    currentTarget: { dataset: object }
    detail: { value: string }
  }): Promise<void>
  onUnsavedGuardDiscard(): void
  onUnsavedGuardSave(): Promise<void>
  onConflictCancel(): void
  onUnsavedGuardCancel(): void
}

const pages = new Map<Scope, Editor>()
beforeAll(async () => {
  vi.stubGlobal('Page', (page: Editor) => pages.set('battle', page))
  await import('../../miniprogram/subpkg-fleet/pages/index/index')
  vi.stubGlobal('Page', (page: Editor) => pages.set('adventure', page))
  await import('../../miniprogram/pages/adventure-fleet/index')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function deferred() {
  let finish!: (value: unknown) => void
  const promise = new Promise((resolve) => {
    finish = resolve
  })
  return { promise, finish }
}

const success = (data: unknown) => ({ result: { ok: true, data } })
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function open(scope: Scope, hold?: 'deleteConfig' | 'renameConfig') {
  const storage = new Map<string, { fleet: string }>()
  const decisions: ((choice: { confirm: boolean }) => void)[] = []
  const pendingLoad = deferred()
  const pendingSave = deferred()
  const pendingManagement = deferred()
  const now = '2026-12-21T07:00:00Z'
  const summary = (id: string, version: number) => ({
    configId: id,
    version,
    name: '隊伍' + id,
    scope,
    updatedAt: now,
    lastUsedAt: id === 'A' ? '2026-12-22T07:00:00Z' : now,
  })
  const fleet = createFleetState()
  const auto =
    scope === 'battle'
      ? fleet.ships.reduce((next, ship) => setShipMode(next, ship.id, 'auto').state, fleet)
      : { ...fleet, ships: fleet.ships.map((s) => ({ ...s, mode: 'auto' as const })) }
  const record = (id: string, version: number, fleetState: FleetState = auto) => ({
    ...summary(id, version),
    fleetState,
    createdAt: now,
    schemaVersion: 1,
  })
  const writes: {
    action: string
    configId: string
    expectedVersion: number
    fleetState: FleetState
  }[] = []
  const native = {
    setNavigationBarTitle: vi.fn(),
    showToast: vi.fn(),
    getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
    getStorageSync: (k: string) => storage.get(k),
    setStorageSync: (k: string, v: { fleet: string }) => storage.set(k, structuredClone(v)),
    removeStorageSync: (k: string) => storage.delete(k),
    showModal: vi.fn(({ success }) => decisions.push(success)),
    cloud: {
      init: vi.fn(),
      callFunction: vi.fn(async ({ data }) => {
        if (data.action === 'authenticate') return success({ authenticated: true })
        if (data.action === 'listMyConfigs') return success([summary('B', 3), summary('A', 1)])
        if (data.action === 'listUnclassifiedConfigs') return success([])
        if (data.action === 'loadConfig' && data.configId === 'C') return success(record('C', 1))
        if (data.action === 'loadConfig')
          return data.configId === 'A' ? success(record('A', 1)) : pendingLoad.promise
        writes.push(structuredClone(data))
        if (data.action === hold) return pendingManagement.promise
        if (data.action === 'updateConfig' && writes.length === 1) return pendingSave.promise
        if (data.action === 'saveAsConfig')
          return success({ ...record('C', 1, data.fleetState), name: data.name })
        if (data.action === 'deleteConfig') return success({ deleted: true })
        return success({
          ...record(data.configId, data.expectedVersion + 1, data.fleetState),
          name: data.name ?? '隊伍' + data.configId,
        })
      }),
    },
  }
  vi.stubGlobal('wx', native)
  const page: Editor = Object.create(pages.get(scope)!)
  page.data = structuredClone(page.data)
  page.setData = vi.fn((patch, done) => {
    Object.assign(page.data, patch)
    done?.()
  })
  await page.onLoad()
  await page.onConfigLogin()
  expect(page.data.expanded).toBe(true)
  expect(page.data.activeConfigId).toBeFalsy()
  expect(page.data.configList).toMatchObject([{ configId: 'A' }, { configId: 'B' }])
  expect(
    native.cloud.callFunction.mock.calls.some(([call]) => call.data.action === 'loadConfig'),
  ).toBe(false)
  page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'A' } })
  await flush()
  expect(page.data.expanded).toBe(false)
  expect(page.data.activeConfigId).toBe('A')
  const chooseB = () => page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'B' } })
  const finishLoad = async () => {
    pendingLoad.finish(success(record('B', 3)))
    await flush()
  }
  const confirmDelete = () => decisions.shift()?.({ confirm: true })
  const rename = () =>
    page.onConfigModalConfirm({ currentTarget: { dataset: {} }, detail: { value: 'A 的新名稱' } })
  const mode = (mode: string) =>
    page.onModeTap({ currentTarget: { dataset: {} }, detail: { mode } })
  const finishSave = () => pendingSave.finish(success(record('A', 2, writes[0]!.fleetState)))
  const draft = () =>
    [...storage.entries()].find(([k]) => k.startsWith('fleet-exit-draft-v1-' + scope + '-'))?.[1]
  return {
    page,
    chooseB,
    finishLoad,
    confirmDelete,
    rename,
    mode,
    draft,
    writes,
    finishSave,
    pendingSave,
    pendingLoad,
    record,
    finishRename: () => pendingManagement.finish(success({ ...record('A', 2), name: '新名稱' })),
    finishDelete: () => pendingManagement.finish(success({ deleted: true })),
    loseManagementReceipt: () =>
      pendingManagement.finish({ result: { ok: false, code: 'network', message: '無法確認' } }),
    native,
  }
}

describe.each(['battle', 'adventure'] as const)('%s 存檔操作的對象與版本', (scope) => {
  it.each(['deleteConfig', 'renameConfig'] as const)(
    '%s 回覆遺失不假定已保存，重新載入前不能重複刪改',
    async (action) => {
      const { page, writes, rename, confirmDelete, loseManagementReceipt } = await open(
        scope,
        action,
      )
      if (action === 'deleteConfig') {
        page.onConfigDelete()
        confirmDelete()
      } else {
        page.onConfigRename()
        void rename()
      }
      loseManagementReceipt()
      await flush()
      expect(page.data.configStatus).toBe('unconfirmed')
      expect(page.data.configLoadError).toMatch(/核對/)
      page.onConfigToggle()
      await flush()
      page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'A' } })
      await flush()
      expect(page.data.expanded).toBe(false)
      expect(page.data.configLoadError).toMatch(/核對/)
      page.onConfigDelete()
      confirmDelete()
      page.onConfigRename()
      expect(writes).toHaveLength(1)
      expect(page.data.showNameModal).toBe(false)
      await page.onConfigRetry()
      expect(page.data.configStatus).toBe('saved')
      expect(page.data.configLoadError).toBeNull()
    },
  )

  it('保存回覆遺失後，另存為取消，不把舊內容標成已保存', async () => {
    const { page, mode, pendingSave, writes } = await open(scope)
    mode('manual')
    const pending = page.onConfigSave()
    pendingSave.finish({ result: { ok: false, code: 'network', message: '未知' } })
    await pending
    page.onConfigSaveAs()
    expect(page.data.showUnsavedGuard).toBe(false)
    expect(page.data.showNameModal).toBe(true)
    page.onConfigModalCancel()
    expect(page.data.configStatus).not.toBe('saved')
    expect(writes).toHaveLength(1)
  })
  it('登入前先編輯，登入和收起都不能改隊或跳出命名', async () => {
    const { page, native } = await open(scope)
    page.onUnload()
    const next: Editor = Object.create(pages.get(scope)!)
    next.data = structuredClone(next.data)
    next.setData = (patch, done) => {
      Object.assign(next.data, patch)
      done?.()
    }
    await next.onLoad()
    next.onModeTap({ currentTarget: { dataset: {} }, detail: { mode: 'manual' } })
    expect(next.data.configStatus).toBe('unsaved')
    native.cloud.callFunction.mockClear()
    await next.onConfigLogin()
    expect(next.data.expanded).toBe(true)
    expect(next.data.showNameModal).toBe(false)
    next.onConfigToggle()
    expect(next.data.expanded).toBe(false)
    expect(next.data.configOpened).toBe(true)
    expect(next.data.configStatus).toBe('unsaved')
    expect(
      native.cloud.callFunction.mock.calls.every(([call]) =>
        ['authenticate', 'listMyConfigs', 'listUnclassifiedConfigs'].includes(call.data.action),
      ),
    ).toBe(true)
  })
  it('保存與新建收起，改名與刪除保持展開', async () => {
    const { page, mode, finishSave, rename, confirmDelete } = await open(scope)
    mode('manual')
    page.onConfigToggle()
    await flush()
    const saving = page.onConfigSave()
    finishSave()
    await saving
    expect(page.data.expanded).toBe(false)
    page.onConfigToggle()
    await flush()
    page.onConfigRename()
    await rename()
    expect(page.data.configName).toBe('A 的新名稱')
    expect(page.data.expanded).toBe(true)
    page.onConfigDelete()
    confirmDelete()
    await flush()
    expect(page.data.activeConfigId).toBeNull()
    expect(page.data.expanded).toBe(true)
    page.onConfigNew()
    expect(page.data.expanded).toBe(false)
  })
  it.each(['save', 'discard', 'cancel'])(
    '帶草稿從 B 改選 C，%s 不被 B 的晚回覆打斷',
    async (choice) => {
      const { page, chooseB, mode, finishLoad, finishSave, writes, draft } = await open(scope)
      mode('manual')
      page.onConfigToggle()
      await flush()
      chooseB()
      page.onUnsavedGuardDiscard()
      expect(page.data.configBusy).toBe('loading')
      page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'C' } })
      expect(page.data.showUnsavedGuard).toBe(true)
      if (choice === 'save') {
        const saving = page.onUnsavedGuardSave()
        expect(writes).toMatchObject([{ action: 'updateConfig', configId: 'A' }])
        await finishLoad()
        expect(page.data.configBusy).toBe('saving')
        finishSave()
        await saving
      } else {
        await finishLoad()
        expect(page.data.activeConfigId).toBe('A')
        expect(page.data.configStatus).toBe('unsaved')
        expect(draft()).toBeDefined()
        if (choice === 'cancel') page.onUnsavedGuardCancel()
        else page.onUnsavedGuardDiscard()
        await flush()
        expect(writes).toHaveLength(0)
      }
      expect(page.data.showUnsavedGuard).toBe(false)
      expect(page.data.activeConfigId).toBe(choice === 'cancel' ? 'A' : 'C')
      expect(page.data.configStatus).toBe(choice === 'cancel' ? 'unsaved' : 'saved')
      expect(page.data.expanded).toBe(choice === 'cancel')
    },
  )
  it('等待時改回目前配置，慢回覆不切隊也不重新讀取', async () => {
    const { page, chooseB, finishLoad, native } = await open(scope)
    page.onConfigToggle()
    await flush()
    chooseB()
    page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'A' } })
    await finishLoad()
    expect(page.data.expanded).toBe(false)
    expect(page.data.activeConfigId).toBe('A')
    expect(
      native.cloud.callFunction.mock.calls.filter(([call]) => call.data.action === 'loadConfig'),
    ).toHaveLength(2)
  })
  it('點目前項目只收起，主動重讀才詢問未保存修改', async () => {
    const { page, mode, native } = await open(scope)
    mode('manual')
    page.onConfigToggle()
    await flush()
    page.onConfigLoad({ currentTarget: { dataset: {} }, detail: { id: 'A' } })
    expect(page.data.expanded).toBe(false)
    expect(page.data.showUnsavedGuard).toBe(false)
    expect(
      native.cloud.callFunction.mock.calls.filter(([call]) => call.data.action === 'loadConfig'),
    ).toHaveLength(1)
    page.onConfigReload()
    expect(page.data.showUnsavedGuard).toBe(true)
  })
  it('另存保留目前編輯且不覆蓋來源', async () => {
    const { page, mode, writes, rename } = await open(scope)
    mode('manual')
    page.onConfigToggle()
    await flush()
    page.onConfigSaveAs()
    expect(page.data.showNameModal).toBe(true)
    await rename()
    expect(writes.map((w) => w.action)).toEqual(['saveAsConfig'])
    expect(writes[0]!.fleetState.ships[0]!.mode).toBe('manual')
    expect(page.data.activeConfigId).toBe('C')
    expect(page.data.expanded).toBe(false)
  })
  it('切換失敗仍保留編輯與未保存狀態', async () => {
    const { page, mode, chooseB, pendingLoad, draft } = await open(scope)
    mode('manual')
    const before = draft()
    page.onConfigToggle()
    await flush()
    chooseB()
    page.onUnsavedGuardDiscard()
    pendingLoad.finish({ result: { ok: false, code: 'network', message: '讀取失敗' } })
    await flush()
    expect(page.data.activeConfigId).toBe('A')
    expect(page.data.configStatus).toBe('unsaved')
    expect(page.data.expanded).toBe(true)
    expect(draft()).toEqual(before)
  })
  it('編輯讓載入失效後，可立即改選並放棄修改，遲到回覆不能切隊', async () => {
    const { page, chooseB, mode, finishLoad, native } = await open(scope)
    chooseB()
    expect(page.data.configBusy).toBe('loading')
    mode('manual')
    page.onConfigReload()
    expect(page.data.showUnsavedGuard).toBe(true)
    page.onUnsavedGuardDiscard()
    await flush()
    expect(
      native.cloud.callFunction.mock.calls.filter(
        ([arg]) => arg.data.action === 'loadConfig' && arg.data.configId === 'A',
      ),
    ).toHaveLength(2)
    expect(page.data.showUnsavedGuard).toBe(false)
    await finishLoad()
    expect(page.data.activeConfigId).toBe('A')
    expect(page.data.configStatus).toBe('saved')
  })
  it('編輯後在原載入回覆前可以保存並切換，不得清掉保存鎖', async () => {
    const { page, chooseB, mode, finishLoad, writes, finishSave } = await open(scope)
    chooseB()
    mode('manual')
    page.onConfigReload()
    const saving = page.onUnsavedGuardSave()
    await finishLoad()
    expect(page.data.configBusy).toBe('saving')
    expect(writes).toMatchObject([{ action: 'updateConfig', configId: 'A', expectedVersion: 1 }])
    finishSave()
    await saving
    expect(page.data.activeConfigId).toBe('A')
    expect(page.data.configBusy).toBe('')
  })
  it.each(['delete', 'rename'])('載入 B 尚未完成時操作 A，%s 不得落在 B', async (action) => {
    const { page, chooseB, finishLoad, writes, confirmDelete, rename } = await open(scope)
    chooseB()
    if (action === 'delete') page.onConfigDelete()
    else page.onConfigRename()
    await finishLoad()
    expect(page.data.activeConfigId).toBe('B')
    if (action === 'delete') confirmDelete()
    else if (page.data.showNameModal) await rename()
    await flush()
    expect(writes).toEqual([])
    expect(page.data.activeConfigId).toBe('B')
  })

  it.each(['hide', 'unload', 'switch', 'edit'])(
    '刪除對話框等待時 %s，舊確認不再寫入',
    async (change) => {
      const { page, chooseB, finishLoad, writes, confirmDelete, native, mode } = await open(scope)
      page.onConfigDelete()
      expect(native.showModal).toHaveBeenCalledWith(
        expect.objectContaining({ content: expect.stringContaining('隊伍A') }),
      )
      if (change === 'hide') page.onHide()
      if (change === 'unload') page.onUnload()
      if (change === 'edit') mode('manual')
      if (change === 'switch') {
        chooseB()
        await finishLoad()
      }
      const update = vi.spyOn(page, 'setData')
      update.mockClear()
      confirmDelete()
      await flush()
      expect(writes).toEqual([])
      expect(update).not.toHaveBeenCalled()
    },
  )

  it('改名框不能沿用切換前的確認，當前配置可以正常改名', async () => {
    const { page, chooseB, finishLoad, writes, rename } = await open(scope)
    page.onConfigRename()
    chooseB()
    await finishLoad()
    await rename()
    expect(writes).toEqual([])
    page.onConfigRename()
    await rename()
    expect(writes).toMatchObject([{ action: 'renameConfig', configId: 'B', expectedVersion: 3 }])
  })

  it('放棄草稿後只刪原配置一次', async () => {
    const { page, mode, confirmDelete, writes } = await open(scope)
    mode('manual')
    page.onConfigDelete()
    confirmDelete()
    expect(page.data.showUnsavedGuard).toBe(true)
    page.onUnsavedGuardDiscard()
    await flush()
    expect(writes).toMatchObject([{ action: 'deleteConfig', configId: 'A', expectedVersion: 1 }])
  })

  it('改名期間編輯仍採用新名稱和版本，不覆蓋編隊', async () => {
    const { page, mode, rename, finishRename, writes } = await open(scope, 'renameConfig')
    page.onConfigRename()
    const pending = rename()
    mode('manual')
    finishRename()
    await pending
    expect(page.data.configName).toBe('新名稱')
    expect(page.data.configStatus).toBe('unsaved')
    expect(page.data.mode).toBe('manual')
    await page.onConfigSave()
    expect(writes[1]).toMatchObject({ action: 'updateConfig', configId: 'A', expectedVersion: 2 })
  })

  it('刪除尚未回覆時又編輯，成功後內容只能另存，不能沿用已刪除 ID', async () => {
    const { page, mode, confirmDelete, finishDelete, writes, draft } = await open(
      scope,
      'deleteConfig',
    )
    page.onConfigDelete()
    confirmDelete()
    mode('manual')
    mode('auto')
    finishDelete()
    await flush()
    expect(page.data.activeConfigId).toBeNull()
    expect(page.data.configStatus).toBe('unsaved')
    expect(draft()).toBeDefined()
    await page.onConfigSave()
    expect(page.data.showNameModal).toBe(true)
    expect(writes.map((w) => w.action)).toEqual(['deleteConfig'])
  })

  it('保存期間改回原值，確認基線採用回執並保留新編輯與版本', async () => {
    const { page, mode, writes, finishSave, draft } = await open(scope)
    mode('manual')
    const pending = page.onConfigSave()
    mode('auto')
    expect.soft(page.data.configStatus).toBe('unsaved')
    expect.soft(draft()).toBeDefined()
    finishSave()
    await pending
    expect(writes[0]?.fleetState.ships[0]?.mode).toBe('manual')
    expect(page.data.mode).toBe('auto')
    expect(page.data.configStatus).toBe('unsaved')
    expect(JSON.parse(draft()!.fleet).ships[0].mode).toBe('auto')
    await page.onConfigSave()
    expect(writes[1]).toMatchObject({ configId: 'A', expectedVersion: 2, force: false })
    expect(page.data.configStatus).toBe('saved')
    expect(draft()).toBeUndefined()
  })

  it.each(['network', 'conflict', 'not-found'])(
    '保存時遇到 %s，即使改回原值，原生卸載仍保留草稿',
    async (code) => {
      const { page, mode, pendingSave, draft } = await open(scope)
      mode('manual')
      const pending = page.onConfigSave()
      mode('auto')
      pendingSave.finish({ result: { ok: false, code, message: '需要確認' } })
      await pending
      expect(page.data.configStatus).toBe('unsaved')
      page.onUnload()
      expect(draft()).toBeDefined()
    },
  )

  it('等候保存時連點不重寫，超時不接受遲到回執', async () => {
    const { page, mode, writes, finishSave, draft } = await open(scope)
    vi.useFakeTimers()
    mode('manual')
    const pending = page.onConfigSave()
    const again = page.onConfigSave()
    mode('auto')
    await vi.advanceTimersByTimeAsync(30_000)
    await Promise.all([pending, again])
    expect(writes).toHaveLength(1)
    expect(page.data.configBusy).toBe('')
    expect(page.data.configStatus).toBe('unsaved')
    finishSave()
    await vi.advanceTimersByTimeAsync(1)
    expect(page.data.mode).toBe('auto')
    expect(draft()).toBeDefined()
  })

  it('取消版本衝突後改回舊值，雲端基線已失效不能清草稿', async () => {
    const { page, mode, pendingSave, draft } = await open(scope)
    mode('manual')
    const pending = page.onConfigSave()
    pendingSave.finish({ result: { ok: false, code: 'conflict', message: '版本衝突' } })
    await pending
    page.onConflictCancel()
    mode('auto')
    expect(page.data.configStatus).toBe('unsaved')
    expect(draft()).toBeDefined()
  })

  it.each(['隱藏', '錯誤編號', '跨分類', '卸載'])(
    '切隊時%s不得套用回包或清除來源草稿',
    async (kind) => {
      const { page, mode, pendingLoad, pendingSave, chooseB, draft, record } = await open(scope)
      mode('manual')
      const pending = page.onConfigSave()
      mode('auto')
      pendingSave.finish({ result: { ok: false, code: 'network', message: '未知' } })
      await pending
      chooseB()
      page.onUnsavedGuardDiscard()
      if (kind === '隱藏') page.onHide()
      if (kind === '卸載') page.onUnload()
      const row = record(kind === '錯誤編號' ? 'C' : 'B', 3)
      pendingLoad.finish(
        success({
          ...row,
          scope: kind === '跨分類' ? (scope === 'battle' ? 'adventure' : 'battle') : scope,
        }),
      )
      await flush()
      expect(page.data.activeConfigId).toBe('A')
      expect(page.data.configStatus).toBe('unsaved')
      expect(draft()).toBeDefined()
    },
  )

  it('未確認的保存遇到切隊失敗時，仍保留來源草稿', async () => {
    const { page, mode, pendingLoad, pendingSave, chooseB, draft } = await open(scope)
    mode('manual')
    const pending = page.onConfigSave()
    mode('auto')
    pendingSave.finish({ result: { ok: false, code: 'network', message: '未知' } })
    await pending
    chooseB()
    page.onUnsavedGuardDiscard()
    pendingLoad.finish({ result: { ok: false, code: 'not-found', message: '另一裝置已刪除' } })
    await flush()
    expect(page.data.configLoadError).toBeTruthy()
    expect(page.data.activeConfigId).toBe('A')
    expect(page.data.configStatus).toBe('unsaved')
    expect(draft()).toBeDefined()
  })

  it('保存時卸載，回執不得清除草稿或操作已卸載頁面', async () => {
    const { page, mode, finishSave, draft } = await open(scope)
    mode('manual')
    const pending = page.onConfigSave()
    mode('auto')
    page.onUnload()
    vi.mocked(page.setData).mockClear()
    finishSave()
    await pending
    expect(page.setData).not.toHaveBeenCalled()
    expect(draft()).toBeDefined()
  })

  it('保存並繼續若已取消，回包只保存 A 不得再刪除', async () => {
    const { page, mode, confirmDelete, writes, finishSave } = await open(scope)
    mode('manual')
    page.onConfigDelete()
    confirmDelete()
    const pending = page.onUnsavedGuardSave()
    page.onUnsavedGuardCancel()
    finishSave()
    await pending
    await flush()
    expect(writes.map((w) => w.action)).toEqual(['updateConfig'])
    expect(page.data.activeConfigId).toBe('A')
    expect(page.data.configStatus).toBe('saved')
  })

  it('保存並繼續只在本人保存成功時以新版本刪除原配置', async () => {
    const { page, mode, confirmDelete, writes, finishSave } = await open(scope)
    mode('manual')
    page.onConfigDelete()
    confirmDelete()
    const pending = page.onUnsavedGuardSave()
    finishSave()
    await pending
    await flush()
    expect(writes).toMatchObject([
      { configId: 'A', expectedVersion: 1 },
      { action: 'deleteConfig', configId: 'A', expectedVersion: 2 },
    ])
  })

  it('保存並繼續等待中編輯，終止刪除並保留新草稿', async () => {
    const { page, mode, confirmDelete, writes, finishSave, draft } = await open(scope)
    mode('manual')
    page.onConfigDelete()
    confirmDelete()
    page.onUnsavedGuardSave()
    mode('auto')
    finishSave()
    await flush()
    expect(writes.map((w) => w.action)).toEqual(['updateConfig'])
    expect(page.data.showUnsavedGuard).toBe(false)
    expect(page.data.configStatus).toBe('unsaved')
    expect(draft()).toBeDefined()
  })

  it('壞檔載入失敗仍保留其他配置，選別套可恢復', async () => {
    const { page, chooseB, pendingLoad } = await open(scope)
    chooseB()
    pendingLoad.finish({ result: { ok: false, code: 'invalid-state', message: '配置資料無效' } })
    await flush()
    expect(page.data.configLoadError).toBeTruthy()
    expect(page.data.configList).toHaveLength(2)
    expect(page.data.showConflictDialog).toBe(false)
    page.onConfigReload()
    await flush()
    expect(page.data.configLoadError).toBeNull()
    expect(page.data.activeConfigId).toBe('A')
  })
})
