import { it, expect, vi, afterEach, beforeAll } from 'vitest'
import { paidIds } from '../../miniprogram/runtime/paid-store'
const watch = vi.hoisted(() => vi.fn(async (_kind: string) => true))
vi.mock('../../miniprogram/runtime/action-ad', () => ({ watchActionAd: watch }))
const paid = [...paidIds]
const record = { key: 'own-1', known: paid, owned: paid, version: 1, regularExcluded: [] }
interface Screen {
  data: {
    remainingCalculations: number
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
  const api = {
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
    expire() {
      clock += 61_000
      version++
    },
  }
}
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
it.each([0, 1])('頁面 %i 久置後先確認名單，版本不同不可套用舊方案', async (n) => {
  const { open, expire, read } = setup()
  const p = open(n)
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
  p.onAddTarget()
  p.onSkillSelect({
    currentTarget: { dataset: { id: n === 0 ? 'skill_skill400591' : p.data.targets[0].skillId } },
  })
  await p.onRecalculate()
  expect(p.data.proposalPreview).toBeTruthy()
  expire()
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
    data: { configList: unknown[]; expanded: boolean; configListState: string }
  }
  await vi.waitFor(() => expect(p.data.ownershipLabel).toContain('651'))
  p.onConfigToggle()
  await vi.waitFor(() => expect(p.data.configListState).not.toBe('loading'))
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
    p.onAddTarget()
    p.onSkillSelect({
      currentTarget: { dataset: { id: n === 0 ? 'skill_skill400591' : p.data.targets[0].skillId } },
    })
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
    p.onAddTarget()
    p.onSkillSelect({
      currentTarget: { dataset: { id: n === 0 ? 'skill_skill400591' : p.data.targets[0].skillId } },
    })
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
