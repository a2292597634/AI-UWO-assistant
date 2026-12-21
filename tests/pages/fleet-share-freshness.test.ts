import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import * as renderer from '../../miniprogram/runtime/fleet-share-renderer'

type Scope = 'battle' | 'adventure'
type ExportCallbacks = {
  success(result: { tempFilePath: string }): void
  fail(): void
}
interface FleetPage {
  data: Record<string, unknown>
  setData(update: Record<string, unknown>, done?: () => void): void
  onLoad(): Promise<void> | void
  onUnload(): void
  onHide(): void
  onShareFleet(): Promise<void>
  onShareImage(): Promise<void>
  onSaveShareImage(): Promise<void>
  onSharePreviewClose(): void
  onModeTap(event: { currentTarget: { dataset: { mode: string } } }): void
  onSkillSearchInput(event: { detail: { value: string } }): void
  onConfigLogin(): Promise<void>
  onConfigLoad(event: { currentTarget: { dataset: { id: string } } }): void
  onConfigRename(): void
  onConfigNameInput(event: { detail: { value: string } }): void
  onConfigModalConfirm(): Promise<void>
}

const pages = new Map<Scope, FleetPage>()
beforeAll(async () => {
  vi.stubGlobal('Page', (page: FleetPage) => pages.set('battle', page))
  await import('../../miniprogram/subpkg-fleet/pages/index/index')
  vi.stubGlobal('Page', (page: FleetPage) => pages.set('adventure', page))
  await import('../../miniprogram/pages/adventure-fleet/index')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(scope: Scope) {
  const pending: ExportCallbacks[] = []
  const canvas = { requestAnimationFrame: (paint: () => void) => paint() }
  const native = {
    setNavigationBarTitle: vi.fn(),
    showToast: vi.fn(),
    showShareImageMenu: vi.fn(),
    saveImageToPhotosAlbum: vi.fn(),
    createSelectorQuery: vi.fn(() => ({
      select: () => ({
        node: () => ({ exec: (done: (rows: unknown[]) => void) => done([{ node: canvas }]) }),
      }),
    })),
    canvasToTempFilePath: (callbacks: ExportCallbacks) => pending.push(callbacks),
    cloud: {
      init: vi.fn(),
      callFunction: vi.fn(async ({ data }) => {
        const ok = (value: unknown) => ({ result: { ok: true, data: value } })
        if (data.action === 'authenticate') return ok({ authenticated: true })
        if (data.action === 'listMyConfigs' || data.action === 'listUnclassifiedConfigs')
          return ok([])
        if (data.action === 'loadConfig' || data.action === 'renameConfig') {
          const now = '2026-12-21T00:00:00.000Z'
          return ok({
            scope,
            configId: data.configId,
            name: data.name ?? data.configId,
            version: data.name ? 2 : 1,
            schemaVersion: 1,
            fleetState: createFleetState(),
            createdAt: now,
            updatedAt: now,
            lastUsedAt: now,
          })
        }
        return { result: { ok: false } }
      }),
    },
  }
  vi.stubGlobal('wx', native)
  vi.spyOn(renderer, 'drawFleetShareImage').mockResolvedValue({
    degradedAssetCount: 0,
    fatalAssetMissing: false,
    failedAssetKinds: [],
  })
  const page: FleetPage = Object.create(pages.get(scope)!)
  page.data = structuredClone(page.data)
  page.setData = vi.fn((update, done) => {
    Object.assign(page.data, update)
    done?.()
  })
  await page.onLoad()
  const start = async () => {
    const done = page.onShareFleet()
    await vi.waitFor(() => expect(pending).toHaveLength(1), { interval: 1 })
    return { done, exportImage: pending.shift()! }
  }
  const edit = () => page.onModeTap({ currentTarget: { dataset: { mode: 'manual' } } })
  const load = async (id: string) => {
    page.onConfigLoad({ currentTarget: { dataset: { id } } })
    await vi.waitFor(() => expect(page.data.activeConfigId).toBe(id), { interval: 1 })
  }
  return { page, native, start, edit, load }
}

describe.each(['battle', 'adventure'] as const)('%s 分享圖時序', (scope) => {
  it('卸載後才完成尺寸更新，不再查詢目前頁面的畫布', async () => {
    const { page, native } = await open(scope)
    const setData = page.setData
    let painted: (() => void) | undefined
    page.setData = (patch, done) => {
      if ('shareCanvasWidth' in patch) {
        painted = done
        setData(patch)
      } else setData(patch, done)
    }
    const generating = page.onShareFleet()
    page.onUnload()
    painted!()
    await generating
    expect(native.createSelectorQuery).not.toHaveBeenCalled()
  })

  it.each(['編輯', '離開', '卸載'])('%s後匯出完成不會重新顯示舊圖', async (action) => {
    const { page, start, edit } = await open(scope)
    const old = await start()
    if (action === '編輯') edit()
    else if (action === '離開') page.onHide()
    else page.onUnload()
    vi.mocked(page.setData).mockClear()
    old.exportImage.success({ tempFilePath: 'old.png' })
    await old.done
    expect(page.setData).not.toHaveBeenCalled()
    if (action !== '卸載') expect(page.data.shareStatus).toBe('idle')
  })

  it.each(['成功', '失敗'])('舊匯出遲到的%s回調不覆蓋同一艦隊的新預覽', async (result) => {
    const { page, start } = await open(scope)
    const old = await start()
    page.onSharePreviewClose()
    const next = await start()
    next.exportImage.success({ tempFilePath: 'new.png' })
    await next.done
    if (result === '成功') old.exportImage.success({ tempFilePath: 'old.png' })
    else old.exportImage.fail()
    await old.done
    expect(page.data).toMatchObject({
      shareStatus: 'ready',
      shareImagePath: 'new.png',
      shareError: null,
    })
  })

  it('無關重繪保留預覽，編輯後不能再分享或保存舊圖', async () => {
    const { page, native, start, edit } = await open(scope)
    const shot = await start()
    page.onSkillSearchInput({ detail: { value: '修理' } })
    shot.exportImage.success({ tempFilePath: 'ready.png' })
    await shot.done
    expect(page.data.shareStatus).toBe('ready')
    await page.onShareImage()
    await page.onSaveShareImage()
    edit()
    await page.onShareImage()
    await page.onSaveShareImage()
    expect(native.showShareImageMenu).toHaveBeenCalledTimes(1)
    expect(native.saveImageToPhotosAlbum).toHaveBeenCalledTimes(1)
    expect(page.data).toMatchObject({ shareStatus: 'idle', shareImagePath: '' })
  })

  it.each(['改名', '切換'])('%s後不接受舊配置的匯出結果', async (action) => {
    const { page, start, load } = await open(scope)
    await page.onConfigLogin()
    await load('A')
    const old = await start()
    if (action === '改名') {
      page.onConfigRename()
      page.onConfigNameInput({ detail: { value: '新名稱' } })
      await page.onConfigModalConfirm()
      expect(page.data.configName).toBe('新名稱')
    } else await load('B')
    old.exportImage.success({ tempFilePath: 'old.png' })
    await old.done
    expect(page.data).toMatchObject({ shareStatus: 'idle', shareImagePath: '' })
  })
})
