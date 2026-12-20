import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AnnouncementReminderStatus } from '../../miniprogram/runtime/game-announcement-subscription-service'
const units = vi.hoisted(() => ({ majorEvent: 'adunit-major', announcement: 'adunit-news' }))
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({ subscriptionAdUnits: units }))
interface PageMock {
  id?: string
  loadedAt: number
  onShow(): void
  data: {
    reminder: AnnouncementReminderStatus
    reminderBusy: boolean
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
  vi.unstubAllGlobals()
  units.announcement = 'adunit-news'
})
function setup(isEnded: boolean | undefined = true, definition = listPage) {
  const p = Object.create(definition) as PageMock
  const templateId = 'fixture-template-00000001'
  p.data = {
    ...structuredClone(definition.data),
    reminder: { templateId, state: 'idle', revision: 0 },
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
      expect.objectContaining({ data: { action: 'subscribe', templateId, revision: 0 } }),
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
    expect(callFunction).not.toHaveBeenCalled()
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
  it('已看完但登記失敗時同頁重試免重看，狀態版本改變則清除資格', async () => {
    const { p, callFunction, ad, templateId } = setup()
    callFunction.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 0 } },
    })
    await p.onReminderTap()
    await vi.waitFor(() => expect(p.data.reminderBusy).toBe(false))
    expect(p.data.reminderRewarded).toBe(true)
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
