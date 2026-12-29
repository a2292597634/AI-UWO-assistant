import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { paidIds } from '../../miniprogram/runtime/paid-store'

interface FleetPage {
  data: {
    remainingCalculations: number | null
    watchingAd: boolean
    authStatus: string
    canRecalculate: boolean
  }
  onLoad(): void
  onShow(): void
  onHide(): void
  onUnload(): void
  onAddTarget(): void
  onSkillSelect(event: object): void
  onRecalculate(): Promise<void>
  setData(update: object, callback?: () => void): void
}
const pages: FleetPage[] = []
beforeAll(async () => {
  vi.stubGlobal('Page', (p: FleetPage) => pages.push(p))
  await import('../../miniprogram/pages/adventure-fleet/index')
  await import('../../miniprogram/subpkg-fleet/pages/index/index')
})
afterEach(() => vi.unstubAllGlobals())
async function open(n: number, balance = 0) {
  const paid = [...paidIds]
  const store = new Map<string, unknown>([['fleet_calculations_v1', balance]])
  let close!: (value: { isEnded: boolean }) => void
  const ad = {
    onClose: (cb: typeof close) => {
      close = cb
    },
    onError: vi.fn(),
    offClose: vi.fn(),
    offError: vi.fn(),
    destroy: vi.fn(),
    load: vi.fn(async () => {}),
    show: vi.fn(async () => {
      queueMicrotask(() => close({ isEnded: true }))
    }),
  }
  const api = {
    createRewardedVideoAd: vi.fn(() => ad),
    cloud: {
      init: vi.fn(),
      callFunction: async () => ({
        result: {
          ok: true,
          data: { key: 'fleet-test', known: paid, owned: paid, regularExcluded: [], version: 1 },
        },
      }),
    },
    showToast: vi.fn(),
    showModal: vi.fn(),
    setNavigationBarTitle: vi.fn(),
    getStorageSync: (key: string) => store.get(key),
    getStorageInfoSync: () => ({ keys: [...store.keys()] }),
    setStorageSync: (key: string, value: unknown) => store.set(key, structuredClone(value)),
    removeStorageSync: (key: string) => store.delete(key),
  }
  vi.stubGlobal('wx', api)
  const page: FleetPage = Object.create(pages[n]!)
  page.data = structuredClone(pages[n]!.data)
  page.setData = (data, cb) => {
    Object.assign(page.data, data)
    cb?.()
  }
  page.onLoad()
  page.onShow()
  await vi.waitFor(() => expect(page.data.authStatus).toBe('authenticated'))
  expect(ad.load).not.toHaveBeenCalled()
  const select = () => {
    page.onAddTarget()
    page.onSkillSelect({
      currentTarget: { dataset: { id: n === 0 ? 'skill_skill200881' : 'skill_skill400591' } },
    })
    expect(page.data.canRecalculate).toBe(true)
  }
  return { page, select, api, ad, store }
}
it.each([0, 1])('配隊頁 %i 有目標且零次才預載，點擊複用同一實例，完成一次只算一次', async (n) => {
  const { page, select, api, ad } = await open(n)
  select()
  expect(ad.load).toHaveBeenCalledTimes(1)
  expect(ad.show).not.toHaveBeenCalled()
  await Promise.all([page.onRecalculate(), page.onRecalculate()])
  expect(api.createRewardedVideoAd).toHaveBeenCalledTimes(1)
  expect(ad.show).toHaveBeenCalledTimes(1)
  expect(page.data.remainingCalculations).toBe(9)
  page.onUnload()
  expect(ad.destroy).toHaveBeenCalledTimes(1)
})
it.each([0, 1])('配隊頁 %i 尚有次數時不請求廣告', async (n) => {
  const { page, select, api } = await open(n, 5)
  select()
  expect(api.createRewardedVideoAd).not.toHaveBeenCalled()
  page.onUnload()
})

it.each(['hidden', 'unloaded', 'returned', 'changed'] as const)(
  '廣告重載期間頁面或儲存區改變，舊請求不可播放、提示或發獎 %s',
  async (mode) => {
    const { page, select, ad, api, store } = await open(0)
    select()
    let release!: () => void
    ad.show.mockRejectedValueOnce({ errCode: 1003 })
    ad.load.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          release = r
        }),
    )
    const watching = page.onRecalculate()
    await vi.waitFor(() => expect(ad.load).toHaveBeenCalledTimes(2))
    if (mode === 'changed') store.set('fleet_calculations_v1', 3)
    else page.onHide()
    if (mode === 'unloaded') page.onUnload()
    if (mode === 'returned') page.onShow()
    release()
    await watching
    expect(ad.show).toHaveBeenCalledTimes(1)
    expect(api.showToast).not.toHaveBeenCalled()
    expect(store.get('fleet_calculations_v1')).toBe(mode === 'changed' ? 3 : 0)
    if (mode !== 'unloaded') page.onUnload()
  },
)
it('戰鬥等待預載時離頁再返回，不播放舊請求', async () => {
  const { page, select, ad, api } = await open(1)
  let release!: () => void
  ad.load.mockImplementationOnce(
    () =>
      new Promise<void>((r) => {
        release = r
      }),
  )
  select()
  const watching = page.onRecalculate()
  page.onHide()
  page.onShow()
  release()
  await watching
  expect(ad.show).not.toHaveBeenCalled()
  expect(api.showToast).not.toHaveBeenCalled()
  page.onUnload()
})
