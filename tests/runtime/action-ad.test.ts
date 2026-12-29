import { afterEach, expect, it, vi } from 'vitest'
import { watchActionAd } from '../../miniprogram/runtime/action-ad'
afterEach(() => vi.unstubAllGlobals())
it.each([
  ['fleet', 'adunit-289cdc5edf80808b'],
  ['coupon', 'adunit-0a73cce468be2588'],
] as const)('%s 只在對應廣告完整關閉時成功，並釋放實例', async (kind, adUnitId) => {
  for (const isEnded of [false, undefined, true]) {
    let close: (v: { isEnded?: boolean }) => void = () => {}
    const destroy = vi.fn()
    const createRewardedVideoAd = vi.fn(() => ({
      destroy,
      onError: vi.fn(),
      offError: vi.fn(),
      offClose: vi.fn(),
      onClose: (cb: typeof close) => {
        close = cb
      },
      show: async () => {
        queueMicrotask(() => close({ isEnded }))
      },
    }))
    vi.stubGlobal('wx', { createRewardedVideoAd, showToast: vi.fn() })
    expect(await watchActionAd(kind)).toBe(isEnded === true)
    expect(createRewardedVideoAd).toHaveBeenCalledWith({ adUnitId, disableFallbackSharePage: true })
    expect(destroy).toHaveBeenCalledTimes(1)
  }
})

function setupAd() {
  let error!: (value: unknown) => void
  let close!: (value: { isEnded: boolean }) => void
  const ad = {
    onError(fn: typeof error) {
      error = fn
    },
    onClose(fn: typeof close) {
      close = fn
    },
    offClose: vi.fn(),
    offError: vi.fn(),
    destroy: vi.fn(),
    load: vi.fn(async () => {}),
    show: vi.fn(async () => {
      queueMicrotask(() => close({ isEnded: true }))
    }),
  }
  const api = { createRewardedVideoAd: vi.fn(() => ad), showToast: vi.fn() }
  vi.stubGlobal('wx', api)
  return {
    ad,
    api,
    emit: (code: number) => error({ errCode: code }),
    close: () => close({ isEnded: true }),
  }
}
it('配隊無合適廣告時顯示原因和代碼，排除原始訊息', async () => {
  const { ad, api, emit } = setupAd()
  ad.show.mockImplementationOnce(async () => {
    emit(1004)
    throw { errCode: 1004, errMsg: 'private' }
  })
  expect(await watchActionAd('fleet')).toBe(false)
  expect(api.showToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: '暫無合適的廣告（1004），請稍後再試' }),
  )
  expect(ad.load).not.toHaveBeenCalled()
})

it.each([1000, 1003])('配隊首次展示同時收到事件與拒絕 %i，僅重載一次', async (code) => {
  const { ad, api, emit } = setupAd()
  ad.show.mockImplementationOnce(async () => {
    emit(code)
    throw { errCode: code }
  })
  expect(await watchActionAd('fleet')).toBe(true)
  expect(ad.load).toHaveBeenCalledTimes(1)
  expect(ad.show).toHaveBeenCalledTimes(2)
  expect(api.showToast).not.toHaveBeenCalled()
})
it.each([1001, 1002, 1004, 1005, 1006, 1007, 1008])(
  '配隊遇到明確不可重試碼 %i 不重載',
  async (code) => {
    const { ad, api } = setupAd()
    ad.show.mockRejectedValueOnce({ errCode: code })
    expect(await watchActionAd('fleet')).toBe(false)
    expect(ad.load).not.toHaveBeenCalled()
    expect(api.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining(String(code)) }),
    )
  },
)
it('重試失敗保留第二次的錯誤碼，不接納失敗後的關閉回調', async () => {
  const { ad, api, emit, close } = setupAd()
  ad.show.mockRejectedValueOnce({ errCode: 1003 }).mockImplementationOnce(async () => {
    emit(1004)
    close()
    throw { errCode: 1004 }
  })
  expect(await watchActionAd('fleet')).toBe(false)
  expect(ad.load).toHaveBeenCalledTimes(1)
  expect(ad.show).toHaveBeenCalledTimes(2)
  expect(api.showToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: expect.stringContaining('1004') }),
  )
})

it('配隊重試時第一次展示的舊關閉不能讓第二次提前關閉取得獎勵', async () => {
  const { ad } = setupAd()
  const handlers: ((value: { isEnded: boolean }) => void)[] = []
  ad.onClose = (fn) => {
    handlers.push(fn)
  }
  ad.show.mockRejectedValueOnce({ errCode: 1003 }).mockImplementationOnce(async () => {
    handlers[0]!({ isEnded: true })
    handlers[handlers.length - 1]!({ isEnded: false })
  })
  expect(await watchActionAd('fleet')).toBe(false)
})
it('展示已受理後只有錯誤事件，不能自行再播', async () => {
  const { ad, emit } = setupAd()
  ad.show.mockImplementationOnce(async () => {
    emit(1003)
  })
  expect(await watchActionAd('fleet')).toBe(false)
  expect(ad.load).not.toHaveBeenCalled()
})
it('同次拒絕與事件有不同代碼時，無合適廣告優先，不能按臨時故障重試', async () => {
  const { ad, api, emit } = setupAd()
  ad.show.mockImplementationOnce(async () => {
    emit(1004)
    throw { errCode: 1003 }
  })
  expect(await watchActionAd('fleet')).toBe(false)
  expect(ad.load).not.toHaveBeenCalled()
  expect(api.showToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: expect.stringContaining('1004') }),
  )
})
