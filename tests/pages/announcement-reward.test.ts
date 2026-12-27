import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AnnouncementReminderStatus } from '../../miniprogram/runtime/game-announcement-subscription-service'
const units = vi.hoisted(() => ({ majorEvent: 'adunit-major', announcement: 'adunit-news' }))
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({ subscriptionAdUnits: units }))
interface PageMock {
  id?: string
  visible: boolean
  watchingAd?: boolean
  loadedAt: number
  onShow(): void
  onHide(): void
  closeReminder(): void
  data: {
    reminder: AnnouncementReminderStatus
    reminderBusy: boolean
    reminderOpen: boolean
    singlePage?: boolean
    reminderMessage: string
    reminderRewarded: boolean
  }
  setData(changes: Partial<PageMock['data']>): void
  onReminderTap(): Promise<void>
  loadReminder(): Promise<void>
  onUnload(): void
}
let definition: PageMock
let listPage: PageMock
let detailPage: PageMock
beforeAll(async () => {
  vi.stubGlobal('Page', (p: PageMock) => {
    definition = p
  })
  await import('../../miniprogram/subpkg-game-announcements/pages/list/index')
  listPage = definition
  await import('../../miniprogram/subpkg-game-announcements/pages/detail/index')
  detailPage = definition
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  units.announcement = 'adunit-news'
})
function setup(isEnded: boolean | undefined = true, definition = listPage) {
  const p = Object.create(definition) as PageMock
  p.visible = true
  const templateId = 'fixture-template-00000001'
  p.data = {
    ...structuredClone(definition.data),
    reminder: { templateId, state: 'idle', revision: 0 },
    reminderOpen: true,
  }
  p.setData = (patch) => Object.assign(p.data, patch)
  let close: (value: { isEnded?: boolean }) => void
  const ad = {
    onClose(fn: typeof close) {
      close = fn
    },
    onError: vi.fn(),
    offError: vi.fn(),
    offClose: vi.fn(),
    destroy: vi.fn(),
    load: vi.fn(async () => {}),
    show: vi.fn(async () => close({ isEnded })),
  }
  const callFunction = vi.fn(async ({ data }) => ({
    result: {
      ok: true,
      data: {
        templateId,
        state: data.action === 'subscribe' ? 'pending' : 'idle',
        revision: data.revision + 1,
        ...(data.includeUpdates ? { includeUpdates: true } : {}),
      },
    },
  }))
  const wx = {
    showModal: vi.fn(({ success }) => success({ confirm: true })),
    createRewardedVideoAd: vi.fn(() => ad),
    requestSubscribeMessage: vi.fn(({ success }) => success({ [templateId]: 'accept' })),
    cloud: { init: vi.fn(), callFunction },
  }
  vi.stubGlobal('wx', wx)
  return { p, wx, ad, callFunction, templateId }
}
describe('公告提醒激勵影片', () => {
  it.each(['超時後返回', '超時前返回', 'SDK提早斷線'] as const)(
    '已送出登記跨前台 %s，同版空閒要再查而非再訂',
    async (mode) => {
      const { p, wx, templateId, callFunction, ad } = setup()
      vi.useFakeTimers()
      let hide = () => {},
        show = () => {}
      const local = new Map<string, unknown>()
      Object.assign(wx, {
        onAppHide: (fn: () => void) => {
          hide = fn
        },
        onAppShow: (fn: () => void) => {
          show = fn
        },
        getStorageSync: (k: string) => local.get(k),
        setStorageSync: (k: string, v: unknown) => local.set(k, v),
        removeStorageSync: (k: string) => local.delete(k),
      })
      let submitted = false
      callFunction.mockImplementation(async ({ data }) => {
        if (data.action === 'subscribe') {
          if (mode === 'SDK提早斷線') throw Object.assign(Error('private'), { code: 'ETIMEDOUT' })
          return new Promise(() => {})
        }
        return {
          result: {
            ok: true,
            data: {
              templateId,
              state: submitted ? 'pending' : 'idle',
              revision: submitted ? 1 : 0,
            },
          },
        }
      })
      try {
        await p.loadReminder()
        const job = p.onReminderTap()
        await vi.advanceTimersByTimeAsync(mode === '超時前返回' ? 5 : 12005)
        hide()
        show()
        await p.loadReminder()
        await vi.advanceTimersByTimeAsync(12005)
        await job
        expect(p.data.reminderMessage).toContain('待確認')
        submitted = true
        await p.onReminderTap()
        expect(p.data.reminder.state).toBe('pending')
        expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
        expect(ad.show).toHaveBeenCalledOnce()
        expect(
          callFunction.mock.calls.filter(([arg]) => arg.data.action === 'subscribe'),
        ).toHaveLength(1)
      } finally {
        p.onUnload()
        vi.useRealTimers()
      }
    },
  )
  it('原本已是 unknown 的提醒，在新登記未確認時保留相同版本新取得的完整觀看', async () => {
    vi.useFakeTimers()
    const { p, wx, templateId, callFunction, ad } = setup()
    const local = new Map<string, unknown>()
    Object.assign(wx, {
      getStorageSync: (k: string) => local.get(k),
      setStorageSync: (k: string, v: unknown) => local.set(k, v),
      removeStorageSync: (k: string) => local.delete(k),
    })
    let attempts = 0
    callFunction.mockImplementation(async ({ data }) => {
      if (data.action === 'subscribe' && ++attempts === 1) throw Error('network')
      return {
        result: {
          ok: true,
          data: {
            templateId,
            state: attempts < 2 ? 'unknown' : 'pending',
            revision: attempts < 2 ? 2 : 3,
          },
        },
      }
    })
    try {
      await p.loadReminder()
      await p.onReminderTap()
      expect(p.data.reminderRewarded).toBe(true)
      await vi.advanceTimersByTimeAsync(30_001)
      await p.onReminderTap()
      expect(attempts).toBe(1)
      await p.onReminderTap()
      expect(p.data.reminder.state).toBe('pending')
      expect(ad.show).toHaveBeenCalledOnce()
    } finally {
      p.onUnload()
      vi.useRealTimers()
    }
  })
  it('逾時首次核對仍 idle，原請求稍後提交，點按只重查而不再授權或重送', async () => {
    vi.useFakeTimers()
    const { p, wx, templateId, callFunction, ad } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    let commit!: () => void
    const status = (state: string, revision: number) => ({
      result: { ok: true, data: { templateId, state, revision } },
    })
    callFunction
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            commit = () => resolve(status('pending', 1))
          }),
      )
      .mockResolvedValueOnce(status('idle', 0))
      .mockResolvedValueOnce(status('pending', 1))
    try {
      const pending = p.onReminderTap()
      await vi.advanceTimersByTimeAsync(12_001)
      await pending
      expect(p.data.reminderMessage).toContain('待確認')
      commit()
      await p.onReminderTap()
      expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
      expect(ad.show).toHaveBeenCalledOnce()
      expect(callFunction.mock.calls.map(([arg]) => arg.data.action)).toEqual([
        'subscribe',
        'status',
        'status',
      ])
      expect(p.data.reminder.state).toBe('pending')
      expect(p.data.reminderMessage).toContain('已訂閱')
    } finally {
      p.onUnload()
      vi.useRealTimers()
    }
  })
  it('換模板後仍提示可取消舊提醒，不會直接授權新模板', async () => {
    const { p, wx, callFunction, templateId } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { state: 'pending', templateId: '', revision: 2 } },
    })
    await p.loadReminder()
    expect(p.data.reminderMessage).toContain('舊')
    await p.onReminderTap()
    expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(callFunction).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { action: 'cancel', revision: 2 } }),
    )
    expect(p.data.reminder).toMatchObject({ templateId, state: 'idle', revision: 3 })
    expect(p.data.reminderMessage).toContain('已取消')
    p.onUnload()
  })
  it.each(['REVISION_CONFLICT', 'ALREADY_SENDING'])(
    '取消回覆 %s 重新核對，不能冒稱成功',
    async (code) => {
      const { p, wx, callFunction, templateId } = setup()
      Object.assign(wx, { onAppHide: vi.fn() })
      p.data.reminder = { state: 'pending', templateId, revision: 1 }
      callFunction
        .mockResolvedValueOnce({ result: { ok: false, code } } as never)
        .mockResolvedValueOnce({
          result: {
            ok: true,
            data: {
              templateId,
              state: code === 'REVISION_CONFLICT' ? 'pending' : 'sending',
              revision: 2,
            },
          },
        })
      await p.onReminderTap()
      expect(p.data.reminderMessage).toContain(code === 'REVISION_CONFLICT' ? '已更新' : '發送')
      expect(p.data.reminderMessage).not.toContain('已取消')
      expect(p.data.reminder.revision).toBe(2)
      expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
      p.onUnload()
    },
  )
  it.each(['sent', 'failed', 'unknown'] as const)(
    '既有狀態 %s 不遮蓋這次授權啟動失敗',
    async (state) => {
      const { p, wx, templateId, callFunction } = setup()
      Object.assign(wx, { onAppHide: vi.fn() })
      p.data.reminder.state = state
      wx.requestSubscribeMessage.mockImplementationOnce(({ fail }) => fail())
      callFunction.mockResolvedValueOnce({
        result: { ok: true, data: { templateId, state, revision: 0 } },
      })
      await p.onReminderTap()
      expect(p.data.reminderMessage).toContain('授權')
      expect(p.data.reminder.state).toBe(state)
      p.onUnload()
    },
  )
  it('公告登記發出後丟失回包，逾時只查狀態，不重送或重播', async () => {
    vi.useFakeTimers()
    const { p, wx, templateId, callFunction, ad } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    callFunction
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({
        result: { ok: true, data: { templateId, state: 'pending', revision: 1 } },
      })
    try {
      const pending = p.onReminderTap()
      await vi.advanceTimersByTimeAsync(12_001)
      expect(callFunction.mock.calls.map(([arg]) => arg.data.action)).toEqual([
        'subscribe',
        'status',
      ])
      await pending
      expect(p.data.reminder.state).toBe('pending')
      expect(p.data.reminderBusy).toBe(false)
      expect(ad.show).toHaveBeenCalledOnce()
      expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    } finally {
      p.onUnload()
      vi.useRealTimers()
    }
  })
  it('原生授權失敗後即使狀態重查為空閒仍提示重試，下一次成功後清除', async () => {
    const { p, wx, templateId, callFunction, ad } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    wx.requestSubscribeMessage.mockImplementationOnce(({ fail }) => fail({ errMsg: 'private' }))
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 0 } },
    })
    await p.onReminderTap()
    expect(p.data.reminderMessage).toContain('授權')
    expect(p.data.reminderMessage).toContain('重試')
    expect(p.data.reminderMessage).not.toContain('private')
    expect(ad.show).not.toHaveBeenCalled()
    expect(callFunction).toHaveBeenCalledWith(
      expect.objectContaining({ data: { action: 'status' } }),
    )
    await p.onReminderTap()
    expect(p.data.reminderMessage).toContain('已訂閱')
    expect(p.data.reminder.state).toBe('pending')
    p.onUnload()
  })
  it('卸載立即退出未回調的公告授權，新頁可核對且晚到同意不能登記', async () => {
    const { p, wx, templateId, ad, callFunction } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    let reply!: (result: Record<string, string>) => void
    wx.requestSubscribeMessage.mockImplementationOnce(({ success }) => {
      reply = success
    })
    const done = vi.fn()
    const pending = p.onReminderTap().then(done)
    p.onUnload()
    const other = Object.create(listPage) as PageMock
    other.data = structuredClone(listPage.data)
    other.setData = (patch) => Object.assign(other.data, patch)
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 0 } },
    })
    const read = other.loadReminder()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(callFunction).toHaveBeenCalledOnce()
    await read
    expect(done).toHaveBeenCalledOnce()
    reply({ [templateId]: 'accept' })
    await pending
    expect(ad.show).not.toHaveBeenCalled()
    expect(callFunction).toHaveBeenCalledOnce()
    other.onUnload()
  })
  it('詳情直接開啟可訂閱，返回列表同步狀態並可免廣告取消', async () => {
    const { p: list } = setup()
    list.loadedAt = Date.now()
    const { p: detail, callFunction, templateId, ad, wx } = setup(true, detailPage)
    detail.id = '1796885370428028800'
    detail.data.reminder.templateId = ''
    const status = (state: string, revision: number) => ({
      result: { ok: true, data: { templateId, state, revision } },
    })
    callFunction.mockResolvedValueOnce(status('idle', 0))
    detail.onShow()
    expect(callFunction).not.toHaveBeenCalled()
    await detail.loadReminder()
    await vi.waitFor(() => expect(detail.data.reminder.templateId).toBe(templateId))
    expect(ad.load).toHaveBeenCalledOnce()
    expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
    await detail.onReminderTap()
    expect(detail.data.reminder.state).toBe('pending')
    expect(ad.show).toHaveBeenCalledOnce()
    detail.onUnload()
    expect(ad.destroy).toHaveBeenCalledOnce()

    callFunction.mockResolvedValueOnce(status('pending', 1))
    list.onShow()
    expect(callFunction).toHaveBeenCalledTimes(2)
    await list.loadReminder()
    await vi.waitFor(() => expect(list.data.reminder.state).toBe('pending'))
    await list.onReminderTap()
    expect(callFunction).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { action: 'cancel', revision: 1 } }),
    )
    expect(list.data.reminder.state).toBe('idle')
    expect(ad.show).toHaveBeenCalledOnce()
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    list.onUnload()
  })
  it('詳情連結無效時不讀訂閱，詳情卸載後忽略延遲回應', async () => {
    const { p, wx, callFunction, templateId } = setup(true, detailPage)
    p.onShow()
    expect(callFunction).not.toHaveBeenCalled()
    p.id = '1796885370428028800'
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 1 } },
    })
    const request = p.loadReminder()
    p.onUnload()
    await request
    expect(p.data.reminder.revision).toBe(0)
    expect(wx.createRewardedVideoAd).not.toHaveBeenCalled()
  })
  it('可訂閱時預載一次，未點擊不授權、不展示，授權後重用', async () => {
    const { p, wx, ad, callFunction, templateId } = setup()
    const status = { result: { ok: true, data: { templateId, state: 'idle', revision: 0 } } }
    callFunction.mockResolvedValueOnce(status).mockResolvedValueOnce(status)
    await p.loadReminder()
    await p.loadReminder()
    expect(ad.load).toHaveBeenCalledOnce()
    expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(ad.show).not.toHaveBeenCalled()
    await p.onReminderTap()
    expect(wx.createRewardedVideoAd).toHaveBeenCalledOnce()
    expect(ad.show).toHaveBeenCalledOnce()
    expect(p.data.reminder.state).toBe('pending')
    p.onUnload()
  })
  it.each(['pending', 'sending', 'idle'])('狀態 %s 不可開新訂閱時不預載', async (state) => {
    const { p, wx, callFunction, templateId } = setup()
    callFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: { templateId: state === 'idle' ? '' : templateId, state, revision: 1 },
      },
    })
    await p.loadReminder()
    expect(p.data.reminder.revision).toBe(1)
    expect(wx.createRewardedVideoAd).not.toHaveBeenCalled()
  })
  it('點擊立即發起授權，看完自動登記，攔截連點，取消免費，再開需重看', async () => {
    const { p, wx, ad, callFunction, templateId } = setup()
    const pending = p.onReminderTap()
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    expect(ad.show).not.toHaveBeenCalled()
    await Promise.all([pending, p.onReminderTap()])
    expect(wx.showModal).not.toHaveBeenCalled()
    expect(wx.createRewardedVideoAd).toHaveBeenCalledWith(
      expect.objectContaining({ adUnitId: 'adunit-news' }),
    )
    expect(ad.show).toHaveBeenCalledOnce()
    expect(callFunction).toHaveBeenCalledOnce()
    expect(callFunction).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { action: 'subscribe', templateId, revision: 0, includeUpdates: true },
      }),
    )
    expect(p.data.reminder.state).toBe('pending')
    expect(p.data.reminderRewarded).toBe(false)
    await p.onReminderTap()
    expect(p.data.reminder.state).toBe('idle')
    expect(ad.show).toHaveBeenCalledOnce()
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    await p.onReminderTap()
    expect(ad.show).toHaveBeenCalledTimes(2)
    expect(wx.requestSubscribeMessage).toHaveBeenCalledTimes(2)
    p.onUnload()
    expect(ad.destroy).toHaveBeenCalledOnce()
  })
  it.each(['reject', 'abort', 'no-id', 'failure', 'sending'])('%s 不新增訂閱', async (mode) => {
    const { p, wx, ad, callFunction, templateId } = setup(false)
    if (mode === 'reject')
      wx.requestSubscribeMessage.mockImplementationOnce(({ success }) =>
        success({ [templateId]: 'reject' }),
      )
    if (mode === 'no-id') units.announcement = ''
    if (mode === 'failure')
      wx.createRewardedVideoAd.mockImplementationOnce(() => {
        throw Error('unsupported')
      })
    if (mode === 'sending') p.data.reminder.state = 'sending'
    await p.onReminderTap()
    expect(p.data.reminderRewarded).toBe(false)
    expect(p.data.reminderBusy).toBe(false)
    expect(wx.requestSubscribeMessage).toHaveBeenCalledTimes(
      mode === 'sending' || mode === 'no-id' ? 0 : 1,
    )
    expect(ad.show).toHaveBeenCalledTimes(mode === 'abort' ? 1 : 0)
    expect(callFunction.mock.calls.map(([{ data }]) => data.action)).toEqual(
      mode === 'sending' ? ['status'] : [],
    )
  })
  it('完整觀看前不登記，卸載中斷不送出', async () => {
    const { p, ad, callFunction } = setup()
    ad.show.mockImplementationOnce(async () => {})
    const pending = p.onReminderTap()
    await vi.waitFor(() => expect(ad.show).toHaveBeenCalledOnce())
    expect(callFunction).not.toHaveBeenCalled()
    expect(p.data.reminder.state).toBe('idle')
    p.onUnload()
    await pending
    expect(callFunction).not.toHaveBeenCalled()
  })
  it('已看完但傳輸結果不明先複查，同版重試免重看，狀態版本改變則清除資格', async () => {
    vi.useFakeTimers()
    const { p, wx, callFunction, ad, templateId } = setup()
    Object.assign(wx, { onAppHide: vi.fn() })
    callFunction.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 0 } },
    })
    await p.onReminderTap()
    await vi.waitFor(() => expect(p.data.reminderBusy).toBe(false))
    expect(p.data.reminderRewarded).toBe(true)
    expect(p.data.reminderMessage).toContain('待確認')
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 0 } },
    })
    await vi.advanceTimersByTimeAsync(30001)
    await p.onReminderTap()
    expect(p.data.reminderRewarded).toBe(true)
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    await p.onReminderTap()
    expect(ad.show).toHaveBeenCalledOnce()
    expect(p.data.reminder.state).toBe('pending')
    await p.onReminderTap()
    callFunction.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 4 } },
    })
    await p.onReminderTap()
    await vi.waitFor(() => expect(p.data.reminder.revision).toBe(4))
    expect(p.data.reminderRewarded).toBe(false)
  })
})

it.each(['原帳號', '新儲存', '新模板', '未看完'])(
  '公告廣告換前台回來為%s時，只能恢復同帳戶同版本已看完的資格',
  async (kind) => {
    const { p, callFunction, templateId, ad, wx } = setup(kind !== '未看完')
    let hide = () => {},
      show = () => {},
      space = new Map<string, unknown>()
    Object.assign(wx, {
      onAppHide: (fn: () => void) => {
        hide = fn
      },
      onAppShow: (fn: () => void) => {
        show = fn
      },
      getStorageSync: (k: string) => space.get(k),
      setStorageSync: (k: string, v: unknown) => space.set(k, v),
      removeStorageSync: (k: string) => space.delete(k),
    })
    let id = templateId
    callFunction.mockImplementation(async ({ data }) => ({
      result: {
        ok: true,
        data: {
          templateId: id,
          state: data.action === 'subscribe' ? 'pending' : 'idle',
          revision: 1,
        },
      },
    }))
    await p.loadReminder()
    const finish = ad.show.getMockImplementation()
    ad.show.mockImplementationOnce(async () => {})
    const pending = p.onReminderTap()
    await vi.waitFor(() => expect(ad.show).toHaveBeenCalledTimes(1))
    hide()
    if (kind === '新儲存') space = new Map()
    if (kind === '新模板') id = 'template-00222222222222'
    show()
    await finish!()
    await pending
    expect(callFunction).toHaveBeenCalledOnce()
    await p.loadReminder()
    await vi.waitFor(() => expect(p.data.reminderBusy).toBe(false))
    expect(p.data.reminderRewarded).toBe(kind === '原帳號')
    expect(
      callFunction.mock.calls.filter(([{ data }]) => data.action === 'subscribe'),
    ).toHaveLength(0)
    p.onUnload()
  },
)

it('前台換代後上一個取消仍在途，立刻隱藏舊訂閱，只讓新前台核對自己的結果', async () => {
  const { p, callFunction, templateId, wx } = setup()
  let hide = () => {},
    show = () => {},
    finish!: (v: unknown) => void
  Object.assign(wx, {
    onAppHide: (f: () => void) => {
      hide = f
    },
    onAppShow: (f: () => void) => {
      show = f
    },
  })
  const answer = (state: string, revision: number) => ({
    result: { ok: true, data: { state, templateId, revision } },
  })
  callFunction
    .mockResolvedValueOnce(answer('pending', 1))
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = (v) => r(v as never)
        }),
    )
    .mockResolvedValueOnce(answer('idle', 0))
  await p.loadReminder()
  const cancel = p.onReminderTap()
  hide()
  show()
  p.loadedAt = Date.now()
  p.onShow()
  expect(p.data.reminder.templateId).toBe('')
  expect(callFunction).toHaveBeenCalledTimes(2)
  await p.loadReminder()
  await vi.waitFor(() => expect(p.data.reminder.templateId).toBe(templateId))
  expect(p.data.reminder.state).toBe('idle')
  finish(answer('idle', 2))
  await cancel
  expect(p.data.reminder.revision).toBe(0)
  p.onUnload()
})

it('已核對公告觀看資格後再進出前台，包含核對暫時失敗，皆保留至實際使用', async () => {
  const { p, wx, ad, callFunction, templateId } = setup()
  const space = new Map<string, unknown>()
  let hide = () => {},
    show = () => {}
  Object.assign(wx, {
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: (cb: () => void) => {
      show = cb
    },
    getStorageSync: (k: string) => space.get(k),
    setStorageSync: (k: string, v: unknown) => space.set(k, v),
    removeStorageSync: (k: string) => space.delete(k),
  })
  callFunction.mockImplementation(async ({ data }) => ({
    result: {
      ok: true,
      data: {
        templateId,
        state: data.action === 'subscribe' ? 'pending' : 'idle',
        revision: data.action === 'subscribe' ? 2 : 1,
      },
    },
  }))
  await p.loadReminder()
  const finish = ad.show.getMockImplementation()
  ad.show.mockImplementationOnce(async () => {})
  const action = p.onReminderTap()
  await vi.waitFor(() => expect(ad.show).toHaveBeenCalledTimes(1))
  hide()
  show()
  await finish!()
  await action
  expect(callFunction).toHaveBeenCalledOnce()
  await p.loadReminder()
  expect(p.data.reminderRewarded).toBe(true)
  hide()
  show()
  callFunction.mockRejectedValueOnce(Error('暫時中斷'))
  await p.loadReminder()
  await p.loadReminder()
  expect(p.data.reminderRewarded).toBe(true)
  hide()
  show()
  await p.loadReminder()
  expect(p.data.reminderRewarded).toBe(true)
  await p.onReminderTap()
  expect(ad.show).toHaveBeenCalledTimes(1)
  expect(p.data.reminder.state).toBe('pending')
  expect(p.data.reminderRewarded).toBe(false)
  expect(space.size).toBe(0)
  p.onUnload()
})

it('朋友圈單頁不開管理面板', async () => {
  const { p, callFunction } = setup(true, detailPage)
  p.data.singlePage = true
  p.data.reminderOpen = false
  await p.loadReminder()
  expect(callFunction).not.toHaveBeenCalled()
  expect(p.data.reminderOpen).toBe(false)
})
it('未提供模板時暫停新訂閱，舊提醒仍可免費取消', async () => {
  const { p, callFunction, wx } = setup()
  const answer = (state: string, revision: number) => ({
    result: { ok: true, data: { templateId: '', state, revision } },
  })
  callFunction
    .mockResolvedValueOnce(answer('idle', 0))
    .mockResolvedValueOnce(answer('pending', 1))
    .mockResolvedValueOnce(answer('idle', 2))
  await p.loadReminder()
  expect(p.data.reminderMessage).toContain('暫停訂閱')
  await p.onReminderTap()
  expect(callFunction).toHaveBeenCalledOnce()
  p.closeReminder()
  await p.loadReminder()
  expect(p.data.reminderMessage).toContain('只提醒下一則新公告')
  await p.onReminderTap()
  expect(p.data.reminderMessage).toContain('已取消')
  expect(wx.createRewardedVideoAd).not.toHaveBeenCalled()
  expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
})
it('查詢時關閉面板，晚到結果不預載廣告或開啟面板', async () => {
  const { p, callFunction, templateId, wx } = setup()
  callFunction.mockResolvedValueOnce({
    result: { ok: true, data: { templateId, state: 'idle', revision: 1 } },
  })
  const job = p.loadReminder()
  p.closeReminder()
  await job
  expect(p.data.reminderOpen).toBe(false)
  expect(p.data.reminder.revision).toBe(0)
  expect(wx.createRewardedVideoAd).not.toHaveBeenCalled()
})

it('廣告期間頁面隱藏即使微信未切到背景，完成後只保留觀看記錄，不能靜默登記', async () => {
  const { p, ad, wx, callFunction, templateId } = setup()
  const local = new Map<string, unknown>()
  Object.assign(wx, {
    getStorageSync: (k: string) => local.get(k),
    setStorageSync: (k: string, v: unknown) => local.set(k, v),
    removeStorageSync: (k: string) => local.delete(k),
  })
  callFunction.mockResolvedValue({
    result: { ok: true, data: { templateId, state: 'idle', revision: 1 } },
  })
  await p.loadReminder()
  const finish = ad.show.getMockImplementation()
  ad.show.mockImplementationOnce(async () => {})
  const job = p.onReminderTap()
  await vi.waitFor(() => expect(ad.show).toHaveBeenCalledOnce())
  p.onHide()
  await finish!()
  await job
  expect(callFunction.mock.calls.map(([d]) => d.data.action)).toEqual(['status'])
  await p.loadReminder()
  expect(p.data.reminderRewarded).toBe(true)
  p.onUnload()
})

it.each(['點按重試', '關閉後重開', '永久錯誤', '重試中關閉'] as const)(
  '訂閱查詢初始化失敗後%s',
  async (mode) => {
    const { p, wx, callFunction, templateId } = setup()
    const init = wx.cloud.init.mockImplementationOnce(() => {
      throw { code: mode === '永久錯誤' ? 'DENIED' : 'ENETDOWN' }
    })
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'pending', revision: 1 } },
    })
    await p.loadReminder()
    expect(p.data.reminderMessage).toContain('重試')
    expect(init).toHaveBeenCalledOnce()
    expect(callFunction).not.toHaveBeenCalled()
    if (mode === '關閉後重開') {
      p.closeReminder()
      await p.loadReminder()
    } else if (mode === '重試中關閉') {
      let finish!: () => void
      const retry = new Promise<void>((r) => {
        finish = r
      })
      init.mockReturnValueOnce(retry)
      const task = p.onReminderTap()
      p.closeReminder()
      finish()
      await task
    } else await Promise.all([p.onReminderTap(), p.onReminderTap()])
    expect(init).toHaveBeenCalledTimes(mode === '永久錯誤' ? 1 : 2)
    if (mode === '永久錯誤' || mode === '重試中關閉') expect(callFunction).not.toHaveBeenCalled()
    else {
      expect(callFunction.mock.calls.map(([d]) => d.data.action)).toEqual(['status'])
      expect(p.data.reminder.state).toBe('pending')
    }
    p.onUnload()
  },
)
it.each(['預載', '重載', '前台換代'] as const)(
  '%s期間離開，不能在失效面板播放廣告',
  async (mode) => {
    const { p, wx, callFunction, templateId, ad } = setup()
    let hide = () => {}
    Object.assign(wx, {
      onAppHide: (fn: () => void) => {
        hide = fn
      },
    })
    let finish!: () => void
    const pending = new Promise<void>((r) => {
      finish = r
    })
    if (mode === '重載') {
      ad.show.mockRejectedValueOnce(Error('重試'))
      ad.load.mockResolvedValueOnce(undefined)
    }
    ad.load.mockReturnValueOnce(pending)
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 1 } },
    })
    await p.loadReminder()
    const job = p.onReminderTap()
    await vi.waitFor(() => expect(p.watchingAd).toBe(true))
    const shown = mode === '重載' ? 1 : 0
    expect(ad.load).toHaveBeenCalledTimes(shown + 1)
    expect(ad.show).toHaveBeenCalledTimes(shown)
    if (mode === '前台換代') hide()
    else p.onHide()
    finish()
    await job
    expect(ad.show).toHaveBeenCalledTimes(shown)
    expect(callFunction.mock.calls.map(([d]) => d.data.action)).toEqual(['status'])
    expect(p.data.reminderBusy).toBe(false)
    p.onUnload()
  },
)
