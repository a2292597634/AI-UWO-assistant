import { it, expect, vi, afterEach, beforeAll } from 'vitest'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import { createFleetExitGuard } from '../../miniprogram/runtime/fleet-exit-guard'
import { paidIds } from '../../miniprogram/runtime/paid-store'
const watch = vi.hoisted(() => vi.fn(async (_kind: string) => true))
vi.mock('../../miniprogram/runtime/action-ad', async (original) => ({
  ...(await original<typeof import('../../miniprogram/runtime/action-ad')>()),
  watchActionAd: watch,
}))
const paid = [...paidIds]
const record = { key: 'own-1', known: paid, owned: paid, version: 1, regularExcluded: [] }
interface Screen {
  data: {
    configListState: string
    configList: unknown[]
    unclassifiedConfigs: unknown[]
    watchingAd: boolean
    configStatus: string
    remainingCalculations: number | null
    authStatus: string
    accountCheck: string
    ownershipLabel: string
    targets: { skillId: string }[]
    proposalPreview: unknown
    canUndoProposal: boolean
    ready: boolean
  }
  setData(update: object, callback?: () => void): void
  onLoad(options: object): void
  onShow(): void
  onHide?(): void
  onUnload?(): void
  change(event: object): void
  saveToCloud(): void
  readCloud(): void
  openFleet(event: object): void
  restore(): void
  onConfigToggle(): void
  onAddTarget(): void
  onSkillSelect(event: object): void
  onCancelCalculation(): void
  onRecalculate(): Promise<void>
  onProposalApply(): void
}
const pages: Screen[] = []
beforeAll(async () => {
  vi.stubGlobal('Page', (config: Screen) => pages.push(config))
  await import('../../miniprogram/subpkg-fleet/pages/index/index')
  await import('../../miniprogram/pages/adventure-fleet/index')
  await import('../../miniprogram/subpkg-fleet/pages/ownership/index')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function setup() {
  let version = 1
  const read = vi.fn(async () => ({ result: { ok: true, data: { ...record, version } } }))
  const store = new Map()
  const modal = vi.fn()
  const api = {
    showModal: modal,
    removeStorageSync: (k: string) => store.delete(k),
    getStorageInfoSync: () => ({ keys: [...store.keys()] }),
    cloud: { init: vi.fn(), callFunction: read },
    setNavigationBarTitle: vi.fn(),
    showToast: vi.fn(),
    getStorageSync: (k: string) => store.get(k),
    setStorageSync: (k: string, v: unknown) => store.set(k, structuredClone(v)),
  }
  vi.stubGlobal('wx', api)
  const now = vi.spyOn(Date, 'now')
  let clock = Date.now()
  now.mockImplementation(() => clock)
  function open(n: number) {
    const p: Screen = Object.create(pages[n])
    p.data = structuredClone(pages[n].data)
    p.setData = (diff, cb) => {
      Object.assign(p.data, diff)
      cb?.()
    }
    p.onLoad({})
    p.onShow()
    return p
  }
  return {
    open,
    read,
    store,
    modal,
    expire() {
      clock += 61_000
      version++
    },
  }
}
for (const [n, scope] of [
  [0, 'battle'],
  [1, 'adventure'],
] as const) {
  it.each(['恢復', '放棄', '編輯後放棄', '換號後恢復', '換號後放棄'])(
    scope + ' 自動登入後處理同帳號的草稿，%s',
    async (action) => {
      const { open, modal, store, read } = setup()
      const draft = createFleetExitGuard(scope)
      draft.bindOwner(record.key)
      const fleet = createFleetState()
      draft.update(fleet)
      draft.unload(fleet)
      const [key] = store.keys()
      const original = store.get(key)
      const p = open(n)
      await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
      expect(modal).toHaveBeenCalledTimes(1)
      if (action.startsWith('編輯')) selectTarget(p, n)
      if (action.startsWith('換號')) {
        const { ownership } = await import('../../miniprogram/runtime/ownership-service')
        read.mockResolvedValueOnce({ result: { ok: true, data: { ...record, key: 'own-2' } } })
        await ownership.refresh(true)
        expect(ownership.snapshot().key).toBe('own-2')
      }
      const confirm = action.endsWith('恢復')
      modal.mock.calls[0][0].success({ confirm, cancel: !confirm })
      if (action === '恢復') {
        expect(p.data.configStatus).toBe('unsaved')
        expect(store.get(key)).toMatchObject({ owner: record.key })
      } else if (action === '放棄') {
        expect(store.has(key)).toBe(false)
      } else {
        expect(store.get(key)).toEqual(original)
        expect(p.data.configStatus).toBe(action.startsWith('編輯') ? 'unsaved' : 'new')
      }
      expect(read).toHaveBeenCalledTimes(action.startsWith('換號') ? 2 : 1)
      p.onUnload?.()
    },
  )
}

it.each([0, 1])('頁面 %i 廣告期間換本機儲存區不發放、不計算、不補讀', async (n) => {
  const { open, read, store } = setup()
  const p = open(n)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  selectTarget(p, n)
  let done!: (completed: boolean) => void
  watch.mockClear().mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve
      }),
  )
  const pending = p.onRecalculate()
  expect(p.data.watchingAd).toBe(true)
  await p.onRecalculate()
  expect(watch).toHaveBeenCalledTimes(1)
  store.clear()
  store.set('fleet_calculations_v1', 4)
  done(true)
  await pending
  expect(store.get('fleet_calculations_v1')).toBe(4)
  expect(p.data.proposalPreview).toBeFalsy()
  expect(p.data.watchingAd).toBe(false)
  expect(read).toHaveBeenCalledTimes(1)
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 廣告期間離開且切換前台，舊回調不能在新前台寫入', async (n) => {
  const { open, read, store } = setup()
  let hide = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
  })
  const p = open(n)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  selectTarget(p, n)
  watch.mockImplementationOnce(async () => {
    p.onHide?.()
    hide()
    return true
  })
  await p.onRecalculate()
  expect(store.has('fleet_calculations_v1')).toBe(false)
  expect(p.data.proposalPreview).toBeFalsy()
  expect(read).toHaveBeenCalledTimes(1)
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 計算途中換號不從新帳號扣次或發出舊預覽', async (n) => {
  const { open, read, store } = setup()
  store.set('fleet_calculations_v1', 2)
  const p = open(n)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  selectTarget(p, n)
  const pending = p.onRecalculate()
  const { ownership } = await import('../../miniprogram/runtime/ownership-service')
  read.mockResolvedValueOnce({ result: { ok: true, data: { ...record, key: 'own-2' } } })
  store.set('fleet_calculations_v1', 5)
  await ownership.refresh(true)
  await pending
  expect(ownership.snapshot().key).toBe('own-2')
  expect(store.get('fleet_calculations_v1')).toBe(5)
  expect(p.data.proposalPreview).toBeFalsy()
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 計算期間只換本機儲存區，尚未刷新雲端時不扣新帳號次數', async (n) => {
  const { open, read, store } = setup()
  store.set('fleet_calculations_v1', 2)
  const p = open(n)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  selectTarget(p, n)
  const pending = p.onRecalculate()
  store.clear()
  store.set('fleet-ownership-manual-v2:own-2', { base: { ...record, key: 'own-2' }, pending: [] })
  store.set('fleet_calculations_v1', 5)
  await pending
  expect(store.get('fleet_calculations_v1')).toBe(5)
  expect(p.data.proposalPreview).toBeFalsy()
  expect(read).toHaveBeenCalledTimes(1)
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 同一前台只複用同一帳號的兩類摘要，不自動開啟隊伍', async (n) => {
  const { open, store } = setup()
  const actions: string[] = []
  let key = 'own-1'
  wx.cloud.callFunction = vi.fn(async ({ data }: { data: { action: string; scope?: string } }) => {
    actions.push(data.action)
    if (data.action === 'ownership') return { result: { ok: true, data: { ...record, key } } }
    const summary = {
      name: key,
      configId: key,
      scope: data.scope ?? 'unclassified',
      version: 1,
      updatedAt: '2026-12-20T03:00:00.000Z',
      lastUsedAt: '2026-12-20T03:00:00.000Z',
    }
    return { result: { ok: true, data: [summary] } }
  }) as unknown as typeof wx.cloud.callFunction
  async function checkLists() {
    const p = open(n)
    await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
    p.onConfigToggle()
    await vi.waitFor(() => expect(p.data.configListState).toBe('ready'))
    expect(p.data.configList).toMatchObject([{ name: key }])
    expect(p.data.unclassifiedConfigs).toMatchObject([{ name: key }])
    p.onUnload?.()
  }
  await checkLists()
  await checkLists()
  const first = ['ownership', 'listMyConfigs', 'listUnclassifiedConfigs']
  expect(actions).toEqual(first)
  store.clear()
  key = 'own-2'
  await checkLists()
  expect(actions).toEqual([...first, ...first])
})

it.each(['讀取', '回讀', '持續讀取失敗'])('本機可用次數%s異常，不重播、不重扣', async (failure) => {
  const { open, store, read } = setup()
  watch.mockClear()
  const key = 'fleet_calculations_v1'
  store.set(key, 2)
  const p = open(0)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  selectTarget(p, 0)
  let failed = false
  const get = store.get.bind(store)
  const set = vi.spyOn(store, 'set')
  vi.spyOn(store, 'get').mockImplementation((k) => {
    if (
      k === key &&
      (failure === '持續讀取失敗' || (!failed && (failure === '讀取' || get(key) === 1)))
    ) {
      failed = true
      throw Error('暫時讀取失敗')
    }
    return get(k)
  })
  await p.onRecalculate()
  expect(failed).toBe(true)
  expect(watch).not.toHaveBeenCalled()
  const unavailable = failure === '持續讀取失敗'
  expect(get(key)).toBe(unavailable ? 2 : 1)
  expect(set.mock.calls.filter(([k]) => k === key)).toHaveLength(unavailable ? 0 : 1)
  if (unavailable) expect(p.data.proposalPreview).toBeFalsy()
  else expect(p.data.proposalPreview).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 重讀次數只更新按鈕，不播放廣告也不扣次', async (n) => {
  for (const balance of [0, 2]) {
    const { open, read, store } = setup()
    const key = 'fleet_calculations_v1'
    store.set(key, balance)
    const get = store.get.bind(store)
    const offline = vi.spyOn(store, 'get').mockImplementation((k) => {
      if (k === key) throw Error('讀取失敗')
      return get(k)
    })
    const p = open(n)
    await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
    expect(p.data.remainingCalculations).toBeNull()
    offline.mockRestore()
    selectTarget(p, n)
    watch.mockClear()
    await p.onRecalculate()
    expect(watch).not.toHaveBeenCalled()
    expect(p.data.remainingCalculations).toBe(balance)
    expect(p.data.proposalPreview).toBeFalsy()
    expect(read).toHaveBeenCalledTimes(1)
    p.onUnload?.()
    vi.restoreAllMocks()
  }
})

it('同帳號帶著本機修改回前台只核身，主動更新才讀雲端摘要', async () => {
  const { open, read } = setup()
  let hide = () => {},
    show = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: (cb: () => void) => {
      show = cb
    },
  })
  const roster = open(2)
  await vi.waitFor(() => expect(roster.data.ready).toBe(true))
  roster.change({ currentTarget: { dataset: { id: 'officer_wo_offline_cyriacus_ancona' } } })
  roster.onUnload?.()
  hide()
  show()
  read.mockResolvedValueOnce({ result: { ok: true, data: { confirmedKey: record.key } } } as never)
  const p = open(0)
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('650 / 651'))
  expect(read).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: { action: 'ownership', manual: true, resumeKey: record.key } }),
  )
  const { ownership } = await import('../../miniprogram/runtime/ownership-service')
  await ownership.refresh(true)
  expect(read).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: { action: 'ownership', manual: true } }),
  )
  expect(read).toHaveBeenCalledTimes(3)
  p.onUnload?.()
})

const battleRoute = 'subpkg-fleet/pages/index/index'
const adventureRoute = 'pages/adventure-fleet/index'
it.each([
  [battleRoute, 'battle', battleRoute],
  [adventureRoute, 'adventure', adventureRoute],
  [battleRoute, 'adventure', adventureRoute],
  [adventureRoute, 'battle', battleRoute],
  ['pages/home/index', 'adventure', adventureRoute],
  ['pages/home/index', 'battle', battleRoute],
])('從 %s 進入名單後選擇 %s，保留原編輯頁且不自動儲存', async (from, to, target) => {
  const { open, read } = setup()
  const navigateBack = vi.fn(),
    redirectTo = vi.fn()
  Object.assign(wx, { navigateBack, redirectTo })
  vi.stubGlobal('getCurrentPages', () => [
    { route: from },
    { route: 'subpkg-fleet/pages/ownership/index' },
  ])
  const page = open(2)
  await vi.waitFor(() => expect(page.data.ready).toBe(true))
  page.change({ currentTarget: { dataset: { id: 'officer_wo_offline_cyriacus_ancona' } } })
  page.openFleet({ currentTarget: { dataset: { to } } })
  if (from === target) {
    expect(navigateBack).toHaveBeenCalledOnce()
    expect(redirectTo).not.toHaveBeenCalled()
  } else {
    expect(redirectTo).toHaveBeenCalledWith(expect.objectContaining({ url: '/' + target }))
    expect(navigateBack).not.toHaveBeenCalled()
  }
  expect(read).toHaveBeenCalledTimes(1)
  page.onUnload?.()
})

it('無變更不寫雲端，讀取前可取消，有確認才取回雲端名單', async () => {
  const { open, read, modal } = setup()
  const page = open(2)
  await vi.waitFor(() => expect(page.data.ready).toBe(true))
  page.saveToCloud()
  expect(read).toHaveBeenCalledTimes(1)
  page.change({ currentTarget: { dataset: { id: 'officer_wo_offline_cyriacus_ancona' } } })
  page.readCloud()
  modal.mock.calls[0][0].success({ confirm: false })
  expect(read).toHaveBeenCalledTimes(1)
  expect(page.data).toMatchObject({ count: 650, canUndo: true })
  page.readCloud()
  modal.mock.calls[1][0].success({ confirm: true })
  await vi.waitFor(() => expect(page.data).toMatchObject({ count: 651, canUndo: false }))
  expect(read).toHaveBeenCalledTimes(2)
  page.onUnload?.()
})

function selectTarget(p: Screen, n: number) {
  p.onAddTarget()
  p.onSkillSelect({
    currentTarget: { dataset: { id: n === 0 ? 'skill_skill400591' : p.data.targets[0].skillId } },
  })
}

it.each([0, 1])('頁面 %i 本機名單立即影響配隊；返回和計算都不代替手動儲存', async (n) => {
  const { open, read } = setup()
  const p = open(n)
  await vi.waitFor(() => expect(p.data.authStatus).toBe('authenticated'))
  p.onHide?.()
  const roster = open(2)
  roster.change({ currentTarget: { dataset: { id: 'officer_wo_offline_cyriacus_ancona' } } })
  roster.onUnload?.()
  p.onShow()
  expect(p.data.ownershipLabel).toContain('650 / 651')
  selectTarget(p, n)
  await p.onRecalculate()
  expect(p.data.proposalPreview).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
  p.onHide?.()
  const again = open(2)
  read.mockResolvedValueOnce({
    result: {
      ok: true,
      data: { ...record, version: 2, regularExcluded: ['officer_wo_offline_cyriacus_ancona'] },
    },
  } as never)
  again.saveToCloud()
  again.saveToCloud()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(read).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        action: 'ownership',
        version: 1,
        regularExcluded: ['officer_wo_offline_cyriacus_ancona'],
      }),
    }),
  )
  again.onUnload?.()
  p.onUnload?.()
})

it('實際戰鬥、持有、返回、冒險顯示流程僅一次，命中不閃同步中', async () => {
  const { open, read } = setup()
  const battle = open(0)
  await vi.waitFor(() => expect(battle.data.ownershipLabel).toContain('651'))
  expect(battle.data.authStatus).toBe('authenticated')
  battle.onHide?.()
  const roster = open(2)
  expect(roster.data.ready).toBe(true)
  roster.onUnload?.()
  battle.onShow()
  expect(battle.data.ownershipLabel).toContain('651')
  battle.onHide?.()
  const adv = open(1)
  expect(adv.data.authStatus).toBe('authenticated')
  expect(adv.data.ownershipLabel).toContain('651')
  expect(read).toHaveBeenCalledTimes(1)
  battle.onUnload?.()
  adv.onUnload?.()
})
it.each([0, 1])('頁面 %i 久置後手動更新名單，版本不同不可套用舊方案', async (n) => {
  const { open, expire, read } = setup()
  const p = open(n)
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
  selectTarget(p, n)
  await p.onRecalculate()
  expect(p.data.proposalPreview).toBeTruthy()
  expire()
  expect(read).toHaveBeenCalledTimes(1)
  const { ownership } = await import('../../miniprogram/runtime/ownership-service')
  await ownership.refresh(true)
  p.onProposalApply()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(p.data.proposalPreview).toBeNull())
  expect(p.data.canUndoProposal).toBe(false)
  p.onUnload?.()
})
it.each([0, 1])('頁面 %i 跨背景身分改變時隔離舊內容，原身分回來才解除', async (n) => {
  const { open, read } = setup()
  let hide = () => {},
    show = () => {}
  Object.assign(wx, {
    onAppHide: (fn: () => void) => {
      hide = fn
    },
    onAppShow: (fn: () => void) => {
      show = fn
    },
  })
  const p = open(n)
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
  p.onHide?.()
  hide()
  read.mockResolvedValueOnce({ result: { ok: true, data: { ...record, key: 'own-2' } } })
  show()
  p.onShow()
  expect(p.data.accountCheck).toBeTruthy()
  await vi.waitFor(() => expect(p.data.accountCheck).toContain('帳號'))
  p.onHide?.()
  hide()
  show()
  p.onShow()
  await vi.waitFor(() => expect(p.data.accountCheck).toBe(''))
  p.onUnload?.()
})

it.each([0, 1])('頁面 %i 重新展開須按時效核對清單，前台換代必須重讀，不暗中打開存檔', async (n) => {
  const { open, expire } = setup()
  let hide = () => {},
    show = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: (cb: () => void) => {
      show = cb
    },
  })
  const actions: string[] = []
  const ok = (data: unknown) => ({ result: { ok: true, data } })
  let saved = false
  wx.cloud.callFunction = vi.fn(async ({ data }: { data: { action: string; scope: string } }) => {
    actions.push(data.action)
    if (data.action === 'ownership') return ok(record)
    if (data.action === 'authenticate') return ok({ authenticated: true })
    if (data.action === 'listUnclassifiedConfigs') return ok([])
    if (data.action === 'listMyConfigs')
      return ok(
        saved
          ? [
              {
                name: '第二手機新增',
                configId: 'b',
                scope: data.scope,
                updatedAt: '2026-12-20T03:00:00.000Z',
                lastUsedAt: '2026-12-20T03:00:00.000Z',
                version: 1,
              },
            ]
          : [],
      )
    throw Error('不能主動開啟存檔')
  }) as unknown as typeof wx.cloud.callFunction
  const p = open(n) as Screen & {
    onConfigLogin(): Promise<void>
    onConfigToggle(): void
    data: {
      configList: unknown[]
      configOpened: boolean
      expanded: boolean
      configListState: string
    }
  }
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
  expect(p.data.configOpened).toBe(false)
  expect(actions).not.toContain('listMyConfigs')
  await p.onConfigLogin()
  expect(p.data.configOpened).toBe(true)
  expect(p.data.expanded).toBe(true)
  expect(p.data.configListState).toBe('empty')
  expect(actions).not.toContain('authenticate')
  expect(actions.filter((x) => x === 'listMyConfigs')).toHaveLength(1)
  if (p.data.expanded) p.onConfigToggle()
  p.onConfigToggle()
  await vi.waitFor(() => expect(p.data.configListState).not.toBe('loading'))
  expect(actions.filter((x) => x === 'listMyConfigs')).toHaveLength(1)
  p.onConfigToggle()
  expire()
  saved = true
  p.onConfigToggle()
  await vi.waitFor(() => expect(p.data.configList).toHaveLength(1))
  expect(actions.filter((x) => x === 'listUnclassifiedConfigs')).toHaveLength(2)
  p.onHide?.()
  hide()
  saved = false
  show()
  p.onShow()
  expect(p.data.configList).toEqual([])
  await vi.waitFor(() => expect(actions.filter((x) => x === 'listMyConfigs')).toHaveLength(3))
  await vi.waitFor(() => expect(p.data.configListState).toBe('empty'))
  expect(actions).not.toContain('loadConfig')
  expect(p.data.accountCheck).toBe('')
  p.onUnload?.()
})

it.each(['unauthenticated', 'forbidden'])(
  '配置接口明確拒絕 %s，同前台其他已開啟配隊頁也要立刻遮住私人資料及按鈕',
  async (code) => {
    const { open } = setup()
    let denied = false
    const calls: string[] = []
    const sum = {
      name: '私人隊伍',
      configId: 'private',
      scope: 'unclassified',
      updatedAt: '2026-12-20T03:00:00.000Z',
      lastUsedAt: '2026-12-20T03:00:00.000Z',
      version: 1,
    }
    const ok = (data: unknown) => ({ result: { ok: true, data } })
    wx.cloud.callFunction = vi.fn(async ({ data }: { data: { action: string; scope: string } }) => {
      calls.push(data.action)
      if (data.action === 'ownership') return ok(record)
      if (data.action === 'authenticate') return ok({ authenticated: true })
      if (data.action === 'listUnclassifiedConfigs') return ok([sum])
      if (data.action === 'listMyConfigs')
        return denied ? { result: { ok: false, code, message: '無權' } } : ok([])
      return { result: { ok: false, code, message: '不可執行' } }
    }) as unknown as typeof wx.cloud.callFunction
    type ConfigPage = Screen & {
      data: {
        configList: unknown[]
        unclassifiedConfigs: unknown[]
        remainingCalculations: number
        authStatus: string
        configName: string
      }
      onConfigLogin(): Promise<void>
      onConfigRetry(): Promise<void>
      onConfigClassify(e: object): Promise<void>
      retryAccount(): void
    }
    const a = open(0) as ConfigPage
    await vi.waitFor(() => expect(a.data.ownershipLabel).toContain('651'))
    await a.onConfigLogin()
    const b = open(1) as ConfigPage
    await b.onConfigLogin()
    expect(a.data.unclassifiedConfigs).toHaveLength(1)
    expect(b.data.unclassifiedConfigs).toHaveLength(1)
    denied = true
    await b.onConfigRetry()
    for (const p of [b, a]) {
      expect(p.data.authStatus).not.toBe('authenticated')
      expect(p.data.accountCheck).toBeTruthy()
      expect(p.data.configList).toEqual([])
      expect(p.data.unclassifiedConfigs).toEqual([])
      await p.onConfigClassify({ currentTarget: { dataset: { id: 'private', scope: 'battle' } } })
    }
    expect(calls).not.toContain('classifyConfig')
    denied = false
    a.retryAccount()
    await vi.waitFor(() => expect(a.data.accountCheck).toBe(''))
    expect(a.data.authStatus).toBe('authenticated')
    expect(calls).not.toContain('loadConfig')
    a.onUnload?.()
    b.onUnload?.()
  },
)

it.each([0, 1])(
  '同一前台的共享名單已更新但沒有 onShow 時，頁面 %i 不得套用上一批的預覽',
  async (n) => {
    const { open, read } = setup()
    const p = open(n)
    await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
    selectTarget(p, n)
    await p.onRecalculate()
    expect(p.data.proposalPreview).toBeTruthy()
    const { ownership } = await import('../../miniprogram/runtime/ownership-service')
    read.mockResolvedValueOnce({ result: { ok: true, data: { ...record, owned: [], version: 2 } } })
    await ownership.refresh(true)
    expect(ownership.verified()).toBe(true)
    p.onProposalApply()
    expect(p.data.canUndoProposal).toBe(false)
    expect(p.data.proposalPreview).toBeNull()
    expect(p.data.ownershipLabel).toContain('423')
    p.onUnload?.()
  },
)

it('兩頁共用本機次數，關閉廣告、取消計算不扣次', async () => {
  const { open, read } = setup()
  watch.mockClear()
  const start = async (n: number) => {
    const p = open(n)
    await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
    selectTarget(p, n)
    return p
  }
  const p = await start(0)
  watch.mockResolvedValueOnce(false)
  await p.onRecalculate()
  expect(p.data.proposalPreview).toBeFalsy()
  expect(p.data.remainingCalculations).toBe(0)
  await p.onRecalculate()
  expect(p.data.remainingCalculations).toBe(9)
  p.onHide?.()
  const q = await start(1)
  expect(q.data.remainingCalculations).toBe(9)
  const pending = q.onRecalculate()
  q.onCancelCalculation()
  await pending
  expect(q.data.remainingCalculations).toBe(9)
  await q.onRecalculate()
  expect(q.data.remainingCalculations).toBe(8)
  expect(watch).toHaveBeenCalledTimes(2)
  expect(read).toHaveBeenCalledTimes(1)
  p.onUnload?.()
  q.onUnload?.()
})
