import { afterEach, describe, expect, it, vi } from 'vitest'
import { markLocalOperation } from '../../miniprogram/runtime/foreground'

describe('本機編輯實例的前台核對', () => {
  it('標記鍵仍在但暫時無法讀回時不得當成換號', () => {
    const local = new Map<string, string>()
    let unreadable = false
    vi.stubGlobal('wx', {
      getStorageSync: (k: string) => (unreadable ? '' : local.get(k)),
      getStorageInfoSync: () => ({ keys: [...local.keys()] }),
      setStorageSync: (k: string, v: string) => local.set(k, v),
      removeStorageSync: (k: string) => local.delete(k),
    })
    const marker = markLocalOperation('coupon-profiles')!
    unreadable = true
    expect(marker.status()).toBe('unavailable')
    unreadable = false
    expect(marker.matches()).toBe(true)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    'report-new',
    'report-edit',
    'report-supplement',
    'coupon-profiles',
    'coupon-redeem',
  ] as const)('%s 多頁獨立校驗，釋放不干擾其他頁，換號不可沿用', (kind) => {
    vi.spyOn(Date, 'now').mockReturnValue(100)
    vi.spyOn(Math, 'random').mockReturnValue(0.2)
    let local = new Map<string, string>()
    vi.stubGlobal('wx', {
      getStorageSync: (key: string) => local.get(key),
      setStorageSync: (key: string, value: string) => local.set(key, value),
      removeStorageSync: (key: string) => local.delete(key),
    })
    const first = markLocalOperation(kind)!
    const second = markLocalOperation(kind)!
    expect(local.size).toBe(2)
    second.release()
    expect(first.matches()).toBe(true)
    const account = local
    local = new Map()
    expect(first.matches()).toBe(false)
    first.release()
    local = account
    expect(first.matches()).toBe(true)
    first.release()
    expect(local.size).toBe(0)
  })
  it.each(['news-write', 'news-ad', 'event-ad'] as const)('%s 原本單一旗標行為不變', (kind) => {
    const local = new Map<string, string>()
    vi.stubGlobal('wx', {
      getStorageSync: (key: string) => local.get(key),
      setStorageSync: (key: string, value: string) => local.set(key, value),
      removeStorageSync: (key: string) => local.delete(key),
    })
    const first = markLocalOperation(kind)!
    const second = markLocalOperation(kind)!
    first.release()
    expect(first.matches()).toBe(false)
    expect(local.size).toBe(1)
    expect(second.matches()).toBe(true)
  })
})
