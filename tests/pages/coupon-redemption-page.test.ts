import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CouponProfile } from '../../miniprogram/contracts/coupon-redemption'
import type { CouponResultViewModel } from '../../miniprogram/presenters/coupon-redemption-presenter'

const watch = vi.hoisted(() => vi.fn(async (_kind: string) => true))
vi.mock('../../miniprogram/runtime/action-ad', () => ({ watchActionAd: watch }))
interface RedemptionPageData {
  retryCount: number
  couponNo: string
  submitDisabled: boolean
  isSubmitting: boolean
  players: Array<CouponProfile & { checked: boolean }>
  selectedCount: number
  completedCount: number
  results: Array<{ profile: CouponProfile; result: CouponResultViewModel | null }>
}

interface RedemptionPageConfig {
  data: RedemptionPageData
  onLoad(): void
  onShow(): void
  onUnload(): void
  onCouponInput(event: WechatMiniprogram.Input): void
  onSubmit(): Promise<void>
  onOpenSettings(): void
  onToggleAll(): void
}

interface RedemptionPageInstance extends RedemptionPageConfig {
  data: RedemptionPageData
  setData(update: Record<string, unknown>): void
}

let redemptionPage: RedemptionPageConfig
let storageValue: unknown
const mockCallFunction = vi.fn()
const wxStub = {
  getStorageSync: vi.fn(() => storageValue),
  setStorageSync: vi.fn((_key: string, value: unknown) => {
    storageValue = value
  }),
  navigateTo: vi.fn(),
  showToast: vi.fn(),
  cloud: { init: vi.fn(), callFunction: mockCallFunction },
}

const createPageInstance = (): RedemptionPageInstance => {
  const instance = Object.create(redemptionPage) as RedemptionPageInstance
  instance.data = structuredClone(redemptionPage.data)
  instance.setData = (update) => Object.assign(instance.data, update)
  return instance
}

const seedProfile = () => {
  storageValue = JSON.stringify({
    profiles: [
      {
        id: 'profile-1',
        name: '主力商會',
        gameServerId: 'UWOGL-US-01',
        userNo: '航海家小明',
      },
    ],
    activeProfileId: 'profile-1',
  })
}

beforeAll(async () => {
  vi.stubGlobal('Page', (config: RedemptionPageConfig) => {
    redemptionPage = config
  })
  vi.stubGlobal('wx', wxStub)
  await import('../../miniprogram/subpkg-coupon/pages/redemption/index')
})

beforeEach(() => {
  storageValue = undefined
  vi.clearAllMocks()
  mockCallFunction.mockReset()
})

describe('兌換結果與發起玩家綁定', () => {
  it.each(['marker', 'profiles', 'both', 'other'])(
    '回執遇到 %s 暫時讀不到時停發，只有核對同號後才恢復',
    async (failure) => {
      const profiles = ['甲', '乙', '丙'].map((userNo, i) => ({
        id: 'p' + i,
        userNo,
        gameServerId: 'UWOGL-US-01',
      }))
      const key = 'coupon_profiles_v1'
      const store = () => new Map([[key, JSON.stringify({ profiles, activeProfileId: 'p0' })]])
      let area = store()
      let unreadable = false
      vi.stubGlobal('wx', {
        ...wxStub,
        getStorageSync: (k: string) => {
          if (
            unreadable &&
            (failure === 'both' || failure === 'other' || (failure === 'profiles') === (k === key))
          )
            throw Error()
          return area.get(k)
        },
        setStorageSync: (k: string, v: string) => area.set(k, v),
        removeStorageSync: (k: string) => area.delete(k),
      })
      try {
        const page = createPageInstance()
        page.onLoad()
        page.onShow()
        page.onToggleAll()
        mockCallFunction.mockImplementationOnce(async () => {
          unreadable = true
          return {
            result: {
              ok: true,
              data: [
                { code: 'success', message: '已送達' },
                { code: 'unknown', message: '核對' },
              ],
            },
          }
        })
        await page.onSubmit()
        expect(page.data).toMatchObject({ isSubmitting: false, couponNo: '', submitDisabled: true })
        if (failure !== 'profiles') expect(page.data.results).toEqual([])
        unreadable = false
        if (failure === 'other') area = store()
        page.onShow()
        expect(mockCallFunction).toHaveBeenCalledTimes(1)
        expect(page.data.results.map((r) => r.result?.label)).toEqual(
          failure === 'other' ? [] : ['兌換成功', '需復核', '未送出'],
        )
        expect(page.data.isSubmitting).toBe(false)
      } finally {
        vi.stubGlobal('wx', wxStub)
      }
    },
  )
  it.each([
    [true, 'unknown', '需復核'],
    [false, 'unknown', '需復核'],
    [true, 'rate-limited', '兌換失敗'],
    [false, 'rate-limited', '兌換失敗'],
  ])(
    '切入背景暫停後續批次，回包前已回前台 %s，遇到 %s 不恢復重試勾選',
    async (resume, code, label) => {
      const profiles = ['甲', '乙', '丙'].map((userNo, i) => ({
        id: 'p' + i,
        userNo,
        gameServerId: 'UWOGL-US-01',
      }))
      const storage = new Map([
        ['coupon_profiles_v1', JSON.stringify({ profiles, activeProfileId: 'p0' })],
      ])
      let hide!: () => void, show!: () => void
      vi.stubGlobal('wx', {
        ...wxStub,
        onAppHide: (fn: () => void) => {
          hide = fn
        },
        onAppShow: (fn: () => void) => {
          show = fn
        },
        getStorageSync: (key: string) => storage.get(key),
        setStorageSync: (key: string, value: string) => storage.set(key, value),
        removeStorageSync: (key: string) => storage.delete(key),
      })
      try {
        const page = createPageInstance()
        page.onLoad()
        page.onShow()
        page.onToggleAll()
        mockCallFunction.mockImplementationOnce(async () => {
          hide()
          if (resume) {
            show()
            page.onShow()
          }
          return {
            result: {
              ok: true,
              data: [
                { code: 'success', message: '已送達' },
                { code, message: '核對' },
              ],
            },
          }
        })
        await page.onSubmit()
        if (!resume) {
          show()
          page.onShow()
        }
        expect(mockCallFunction).toHaveBeenCalledTimes(1)
        expect(page.data.results.map((r) => r.result?.label)).toEqual(['兌換成功', label, '未送出'])
        expect(page.data).toMatchObject({
          retryCount: 0,
          selectedCount: 0,
          isSubmitting: false,
          submitDisabled: true,
          completedCount: 2,
        })
      } finally {
        vi.stubGlobal('wx', wxStub)
      }
    },
  )
  it('點擊前讀取失敗、選擇變更或名單局部損壞均不送出', async () => {
    for (const kind of ['read', 'changed', 'damaged']) {
      seedProfile()
      const page = createPageInstance()
      page.onLoad()
      page.onShow()
      if (kind === 'read')
        wxStub.getStorageSync.mockImplementationOnce(() => {
          throw Error('read')
        })
      if (kind === 'changed') changeProfile('userNo', '其他人')
      if (kind === 'damaged') {
        const store = JSON.parse(String(storageValue))
        store.profiles.push({ id: 'another' })
        storageValue = JSON.stringify(store)
      }
      await page.onSubmit()
      expect(mockCallFunction).not.toHaveBeenCalled()
      expect(page.data.selectedCount).toBe(0)
      expect(page.data.submitDisabled).toBe(true)
    }
  })

  it('同號回前台保留選擇，換號即使複製同名單也要清除上次輸入並重選', async () => {
    seedProfile()
    const settings = String(storageValue)
    const area = () => new Map([['coupon_profiles_v1', settings]])
    let storage = area()
    let hide!: () => void, show!: () => void
    vi.stubGlobal('wx', {
      ...wxStub,
      onAppHide: (fn: () => void) => {
        hide = fn
      },
      onAppShow: (fn: () => void) => {
        show = fn
      },
      getStorageSync: (key: string) => storage.get(key),
      setStorageSync: (key: string, value: string) => storage.set(key, value),
      removeStorageSync: (key: string) => storage.delete(key),
    })
    try {
      const page = createPageInstance()
      page.onLoad()
      page.onShow()
      page.data.couponNo = 'test'
      hide()
      show()
      page.onShow()
      expect(page.data.selectedCount).toBe(1)
      expect(page.data.couponNo).toBe('test')
      hide()
      storage = area()
      show()
      page.onShow()
      expect(page.data.selectedCount).toBe(0)
      expect(page.data.couponNo).toBe('')
      await page.onSubmit()
      expect(mockCallFunction).not.toHaveBeenCalled()
    } finally {
      vi.stubGlobal('wx', wxStub)
    }
  })

  it.each(['userNo', 'gameServerId'] as const)('同 ID 變更 %s 不繼承舊勾選', async (field) => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    changeProfile(field, field === 'userNo' ? '另一位' : 'UWOGL-US-02')
    page.onShow()
    expect(page.data.selectedCount).toBe(0)
    await page.onSubmit()
    expect(mockCallFunction).not.toHaveBeenCalled()
  })
  it('一批回來時若名單已失效，不能繼續送出下一批', async () => {
    const profiles = ['甲', '乙', '丙'].map((userNo, i) => ({
      id: 'p' + i,
      userNo,
      gameServerId: 'UWOGL-US-01',
    }))
    storageValue = JSON.stringify({ profiles, activeProfileId: 'p0' })
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    page.onToggleAll()
    mockCallFunction.mockImplementationOnce(async () => {
      storageValue = '{'
      return {
        result: {
          ok: true,
          data: [
            { code: 'success', message: '成功' },
            { code: 'unknown', message: '核對' },
          ],
        },
      }
    })
    await page.onSubmit()
    expect(mockCallFunction).toHaveBeenCalledTimes(1)
    expect(page.data.isSubmitting).toBe(false)
    expect(page.data.submitDisabled).toBe(true)
    expect(page.data.results.map((r) => r.result?.label)).toEqual(['兌換成功', '需復核', '未送出'])
    expect(page.data).toMatchObject({ completedCount: 2, couponNo: '' })
    page.onShow()
    expect(page.data.results).toHaveLength(3)
  })
  const success = { result: { ok: true, data: { code: 'success', message: '獎勵已發送。' } } }
  it('首次進入只讀一次玩家並合併提交，返回時重新讀取', () => {
    seedProfile()
    const page = createPageInstance()
    const updates = vi.spyOn(page, 'setData')
    page.onLoad()
    page.onShow()
    expect(wxStub.getStorageSync).toHaveBeenCalledOnce()
    expect(updates).toHaveBeenCalledOnce()
    expect(page.data.selectedCount).toBe(1)
    page.onShow()
    expect(wxStub.getStorageSync).toHaveBeenCalledTimes(2)
    expect(updates).toHaveBeenCalledOnce()
  })

  it('同服同暱稱的歷史重複設定只計為一位玩家，保留目前設定', () => {
    seedProfile()
    const store = JSON.parse(storageValue as string)
    store.profiles.unshift({ ...store.profiles[0], id: 'duplicate' })
    storageValue = JSON.stringify(store)
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    expect(page.data.players).toMatchObject([{ id: 'profile-1', checked: true }])
    expect(page.data.selectedCount).toBe(1)
  })

  it('多選後逐批更新實際進度，保留逐位結果且不重送', async () => {
    seedProfile()
    const store = JSON.parse(storageValue as string)
    for (const [id, userNo] of [
      ['profile-2', '玩家乙'],
      ['profile-3', '玩家丙'],
    ]) {
      store.profiles.push({ ...store.profiles[0], id, userNo })
    }
    storageValue = JSON.stringify(store)
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    expect(page.data.selectedCount).toBe(1)
    page.onToggleAll()
    expect(page.data.selectedCount).toBe(3)

    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    mockCallFunction
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSecond = resolve
        }),
      )

    const submitting = page.onSubmit()
    await vi.waitFor(() => expect(mockCallFunction).toHaveBeenCalledTimes(1))
    expect(page.data.completedCount).toBe(0)
    expect(page.data.isSubmitting).toBe(true)
    page.onToggleAll()
    await page.onSubmit()
    expect(page.data.selectedCount).toBe(3)
    expect(mockCallFunction).toHaveBeenCalledTimes(1)
    resolveFirst({
      result: {
        ok: true,
        data: [
          { code: 'success', message: '獎勵已發送。' },
          { code: 'coupon-used', message: '已使用。' },
        ],
      },
    })
    await vi.waitFor(() => expect(page.data.completedCount).toBe(2))
    expect(page.data.isSubmitting).toBe(true)
    expect(page.data.results.map((row) => row.result?.label)).toEqual([
      '兌換成功',
      '兌換失敗',
      undefined,
    ])
    resolveSecond({ result: { ok: true, data: [{ code: 'unknown', message: '逾時' }] } })
    await submitting
    expect(page.data.completedCount).toBe(3)
    expect(page.data.isSubmitting).toBe(false)
    expect(page.data.results.map((row) => [row.profile.userNo, row.result?.label])).toEqual([
      ['航海家小明', '兌換成功'],
      ['玩家乙', '兌換失敗'],
      ['玩家丙', '需復核'],
    ])
    expect(mockCallFunction).toHaveBeenNthCalledWith(2, {
      name: 'coupon-redemption',
      data: {
        action: 'redeemBatch',
        couponNo: 'UPDATE2612',
        players: [{ gameServerId: 'UWOGL-US-01', userNo: '玩家丙' }],
      },
    })
  })

  const changeProfile = (key: keyof CouponProfile, value: string) => {
    const store = JSON.parse(storageValue as string)
    store.profiles[0][key] = value
    store.activeProfileId = store.profiles[0].id
    storageValue = JSON.stringify(store)
  }

  it('提交期間不能切換設定或改掉本次輸入', async () => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    let resolve!: (value: unknown) => void
    mockCallFunction.mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )
    const submitting = page.onSubmit()
    await vi.waitFor(() => expect(mockCallFunction).toHaveBeenCalledTimes(1))
    const code = page.data.couponNo
    page.onOpenSettings()
    page.onCouponInput({ detail: { value: 'NEW-CODE' } } as never)
    expect(wxStub.navigateTo).not.toHaveBeenCalled()
    expect(page.data.couponNo).toBe(code)
    resolve(success)
    await submitting
    expect(page.data.results[0]?.profile).toMatchObject({
      id: 'profile-1',
      name: '航海家小明',
      userNo: '航海家小明',
    })
  })

  it.each([
    ['id', 'profile-2'],
    ['gameServerId', 'UWOGL-US-02'],
    ['userNo', '第二暱稱'],
  ] as const)('成功結果遇玩家 %s 變更就清除，同一設定仍保留', async (key, value) => {
    seedProfile()
    mockCallFunction.mockResolvedValue(success)
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    await page.onSubmit()
    page.onShow()
    expect(page.data.results[0]?.result?.label).toBe('兌換成功')
    changeProfile(key, value)
    page.onShow()
    expect(page.data.results).toEqual([])
  })

  it.each(['success', 'failure'] as const)('A 的遲到 %s 不得在切換 B 後顯示', async (kind) => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    let resolve!: (value: unknown) => void
    mockCallFunction.mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )
    const submitting = page.onSubmit()
    await vi.waitFor(() => expect(mockCallFunction).toHaveBeenCalledTimes(1))
    changeProfile('id', 'profile-2')
    page.onShow()
    resolve(
      kind === 'success'
        ? success
        : { result: { ok: false, code: 'coupon-used', message: '已使用。' } },
    )
    await submitting
    expect(page.data.players).toMatchObject([{ id: 'profile-2', checked: true }])
    expect(page.data.results).toEqual([])
    expect(page.data.isSubmitting).toBe(false)
  })

  it.each(['coupon-used', 'coupon-expired', 'user-invalid', 'rate-limited'])(
    '已知 %s 保留失敗語義且不重試',
    async (code) => {
      seedProfile()
      mockCallFunction.mockResolvedValue({ result: { ok: false, code, message: '本次明確失敗。' } })
      const page = createPageInstance()
      page.onLoad()
      page.onShow()
      await page.onSubmit()
      expect(page.data.results[0]?.result).toMatchObject({
        label: '兌換失敗',
        message: '本次明確失敗。',
      })
      expect(mockCallFunction).toHaveBeenCalledTimes(1)
    },
  )

  it.each(['unknown', 'transport'])('結果 %s 要先確認結果，無自動重試', async (kind) => {
    seedProfile()
    if (kind === 'transport') mockCallFunction.mockRejectedValue(new Error('連線已中斷'))
    else
      mockCallFunction.mockResolvedValue({
        result: { ok: false, code: 'unknown', message: '稍後再試。' },
      })
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    await page.onSubmit()
    expect(page.data.results[0]?.result).toMatchObject({ label: '需復核' })
    expect(page.data.results[0]?.result?.message).toContain('請先到官方頁面確認')
    expect(mockCallFunction).toHaveBeenCalledTimes(1)
  })

  it('卸載後遲到回覆不能再更新頁面', async () => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    let resolve!: (value: unknown) => void
    mockCallFunction.mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )
    const submitting = page.onSubmit()
    await vi.waitFor(() => expect(mockCallFunction).toHaveBeenCalledTimes(1))
    page.onUnload()
    const updates = vi.spyOn(page, 'setData')
    resolve(success)
    await submitting
    expect(updates).not.toHaveBeenCalled()
  })

  it('非法輸入不提交', async () => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    page.onCouponInput({ detail: { value: '' } } as never)
    await page.onSubmit()
    expect(mockCallFunction).not.toHaveBeenCalled()
    expect(page.data).toMatchObject({ couponError: '請輸入或貼上兌換碼。' })
    page.onCouponInput({ detail: { value: 'UPDATE2611' } } as never)
    expect(page.data).toMatchObject({ couponError: '' })
  })
})

const redemptionWxml = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/subpkg-coupon/pages/redemption/index.wxml'),
  'utf8',
)
const redemptionWxss = fs.readFileSync(
  path.resolve(__dirname, '../../miniprogram/subpkg-coupon/pages/redemption/index.wxss'),
  'utf8',
)

describe('兌換碼頁', () => {
  it('不論玩家與結果狀態，首屏先提供遊戲官網、兌換網址與完整操作路徑', () => {
    const guide = redemptionWxml.split('<view wx:if="{{results.length}}"')[0]!
    expect(guide).not.toContain('wx:if')
    expect(guide).toContain('《大航海時代：起源》')
    expect(guide).toContain('禮包啟用與兌換')
    for (const url of [
      'https://uwo.floor.line.games/tw/main',
      'https://coupon-front.line.games/sbc/UWOGL',
    ]) {
      expect(guide).toContain('user-select="{{true}}">' + url + '</text>')
    }
    expect(guide).toMatch(
      /官網.*「兌換券」[\s\S]*伺服器[\s\S]*船團名稱[\s\S]*兌換券代碼[\s\S]*「確認」[\s\S]*遊戲內信箱/,
    )
    expect(guide).not.toMatch(/<web-view|<navigator|useGameCoupon/)
  })

  it('首次進入預填當期兌換碼，返回時保留手動輸入', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    expect(page.data.couponNo).toBe('UPDATE2612')
    page.onCouponInput({ detail: { value: 'UPDATE2611' } } as never)
    page.onShow()
    expect(page.data.couponNo).toBe('UPDATE2611')
  })

  it('沒有目前設定時禁用提交並可導向設定頁', () => {
    const page = createPageInstance()
    page.onLoad()
    page.onShow()

    expect(page.data.submitDisabled).toBe(true)
    page.onOpenSettings()
    expect(wxStub.navigateTo).toHaveBeenCalledWith({ url: '/subpkg-coupon/pages/settings/index' })
  })

  it('提交期間鎖定重複請求，結束後清空兌換碼', async () => {
    seedProfile()
    const page = createPageInstance()
    page.onLoad()
    page.onShow()
    page.onCouponInput({ detail: { value: 'UWO-1' } } as never)

    let resolveRequest: (value: unknown) => void = () => undefined
    mockCallFunction.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve
      }),
    )

    const first = page.onSubmit()
    await page.onSubmit()
    expect(mockCallFunction).toHaveBeenCalledTimes(1)

    resolveRequest({
      result: { ok: true, data: { code: 'success', message: '獎勵已發送至遊戲內信箱。' } },
    })
    await first

    expect(page.data.couponNo).toBe('')
    expect(page.data.isSubmitting).toBe(false)
  })

  it('使用 Design Foundation 狀態與主要按鈕結構', () => {
    expect(redemptionWxml).toContain('ui-button ui-button--primary')
    expect(redemptionWxml).toContain('coupon-redemption__compact-button')
    expect(redemptionWxml).toContain('ui-status')
    expect(redemptionWxss).toContain('var(--uwo-color-canvas)')
    expect(redemptionWxss).toContain('env(safe-area-inset-bottom)')
    expect(redemptionWxss).toContain('min-height: 88rpx')
    expect(redemptionWxss).toMatch(
      /\.coupon-redemption__actions\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*center;/s,
    )
    expect(redemptionWxss).toMatch(/\.coupon-redemption__submit\s*\{[^}]*max-width:\s*640rpx;/s)
  })
})

it('一次廣告覆蓋整批，關閉不發送，重試只送確認失敗者', async () => {
  const profiles = ['甲', '乙', '丙'].map((userNo, i) => ({
    id: 'p' + i,
    userNo,
    gameServerId: 'UWOGL-US-01',
  }))
  storageValue = JSON.stringify({ profiles, activeProfileId: 'p0' })
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  page.onToggleAll()
  watch.mockResolvedValueOnce(false)
  await page.onSubmit()
  expect(mockCallFunction).not.toHaveBeenCalled()
  const ok = { code: 'success', message: '已送出' }
  const failed = { code: 'rate-limited', message: '請稍候再試。' }
  for (const data of [[ok, failed], [ok], ok])
    mockCallFunction.mockResolvedValueOnce({ result: { ok: true, data } })
  await page.onSubmit()
  expect(mockCallFunction).toHaveBeenCalledTimes(2)
  expect(page.data.retryCount).toBe(1)
  await page.onSubmit()
  expect(mockCallFunction).toHaveBeenCalledTimes(3)
  expect(mockCallFunction.mock.calls[2][0].data.userNo).toBe('乙')
  expect(watch).toHaveBeenCalledTimes(2)
  expect(page.data.retryCount).toBe(0)
})

it('觀看期間玩家身分改變，不送出舊名單或沿用獎勵', async () => {
  seedProfile()
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  watch.mockImplementationOnce(async () => {
    storageValue = undefined
    return true
  })
  await page.onSubmit()
  expect(mockCallFunction).not.toHaveBeenCalled()
  expect(page.data.selectedCount).toBe(0)
})

it('舊雲的暫時失敗可能已提交，單人不保留免費重試或重送', async () => {
  seedProfile()
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  mockCallFunction.mockResolvedValueOnce({
    result: { ok: false, code: 'retry-later', message: '官方服務暫時不可用，請稍後再試。' },
  })
  await page.onSubmit()
  expect(page.data.results[0]?.result?.label).toBe('需復核')
  expect(page.data.retryCount).toBe(0)
  expect(page.data.couponNo).toBe('')
  await page.onSubmit()
  expect(mockCallFunction).toHaveBeenCalledTimes(1)
  page.onUnload()
})

it('舊雲混批只重試明確限流的玩家，其他未知結果和成功者均不再送', async () => {
  const profiles = ['甲', '乙', '丙', '丁'].map((userNo, i) => ({
    id: 'p' + i,
    userNo,
    gameServerId: 'UWOGL-US-01',
  }))
  storageValue = JSON.stringify({ profiles, activeProfileId: 'p0' })
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  page.onToggleAll()
  const ok = { code: 'success', message: '已送出' }
  for (const data of [
    [
      { code: 'retry-later', message: '官方服務暫時不可用，請稍後再試。' },
      { code: 'rate-limited', message: '請稍候再試。' },
    ],
    [{ code: 'unknown', message: '未確認' }, ok],
    ok,
  ])
    mockCallFunction.mockResolvedValueOnce({ result: { ok: true, data } })
  await page.onSubmit()
  expect(page.data.results.map((row) => row.result?.label)).toEqual([
    '需復核',
    '兌換失敗',
    '需復核',
    '兌換成功',
  ])
  expect(page.data.retryCount).toBe(1)
  await page.onSubmit()
  expect(mockCallFunction).toHaveBeenCalledTimes(3)
  expect(mockCallFunction.mock.calls[2][0].data.userNo).toBe('乙')
  expect(watch).toHaveBeenCalledTimes(1)
  page.onUnload()
})

it.each(['保留', '換碼', '改選'])('送出前明確失敗，%s 代碼和玩家後核對免廣告資格', async (edit) => {
  seedProfile()
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  mockCallFunction
    .mockResolvedValueOnce({
      result: { ok: false, code: 'retry-later', message: '兌換請求尚未送出，請稍後再試。' },
    })
    .mockResolvedValueOnce({ result: { ok: true, data: { code: 'success', message: '已送達' } } })
  await page.onSubmit()
  expect(page.data.retryCount).toBe(1)
  if (edit === '換碼') page.onCouponInput({ detail: { value: 'NEW-CODE' } } as never)
  if (edit === '改選') {
    page.onToggleAll()
    page.onToggleAll()
  }
  await page.onSubmit()
  expect(watch).toHaveBeenCalledTimes(edit === '保留' ? 1 : 2)
  expect(mockCallFunction).toHaveBeenCalledTimes(2)
  expect(page.data.retryCount).toBe(0)
  page.onUnload()
})

it('同一玩家重新寫入設定後不可沿用上一份快照的免廣告資格', async () => {
  seedProfile()
  const page = createPageInstance()
  page.onLoad()
  page.onShow()
  mockCallFunction
    .mockResolvedValueOnce({ result: { ok: false, code: 'rate-limited', message: '請稍候再試。' } })
    .mockResolvedValueOnce({ result: { ok: true, data: { code: 'success', message: '已送達' } } })
  await page.onSubmit()
  expect(page.data.retryCount).toBe(1)
  const copy = JSON.parse(String(storageValue))
  copy.profiles[0].name = '另一份設定'
  storageValue = JSON.stringify(copy)
  page.onShow()
  expect(page.data.retryCount).toBe(0)
  await page.onSubmit()
  expect(watch).toHaveBeenCalledTimes(2)
  expect(mockCallFunction).toHaveBeenCalledTimes(2)
  page.onUnload()
})
