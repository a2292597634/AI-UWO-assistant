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
