import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AnnouncementReminderStatus } from '../../miniprogram/runtime/game-announcement-subscription-service'
const units = vi.hoisted(() => ({ majorEvent: 'adunit-major', announcement: 'adunit-news' }))
vi.mock('../../miniprogram/runtime/subscription-ad-units', () => ({ subscriptionAdUnits: units }))
interface PageMock {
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
beforeAll(async () => {
  vi.stubGlobal('Page', (p: PageMock) => {
    definition = p
  })
  await import('../../miniprogram/subpkg-game-announcements/pages/list/index')
})
afterEach(() => {
  vi.unstubAllGlobals()
  units.announcement = 'adunit-news'
})
function setup(isEnded: boolean | undefined = true) {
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
  it('連點只播一次，看完後再次點擊才同步請求授權，取消免費，再開需重看', async () => {
    const { p, wx, ad, callFunction } = setup()
    await Promise.all([p.onReminderTap(), p.onReminderTap()])
    expect(wx.showModal).toHaveBeenCalledWith(expect.objectContaining({ confirmText: '觀看廣告' }))
    expect(wx.createRewardedVideoAd).toHaveBeenCalledWith(
      expect.objectContaining({ adUnitId: 'adunit-news' }),
    )
    expect(ad.show).toHaveBeenCalledOnce()
    expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(callFunction).not.toHaveBeenCalled()
    expect(p.data.reminderRewarded).toBe(true)
    const confirm = p.onReminderTap()
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    await confirm
    expect(p.data.reminder.state).toBe('pending')
    await p.onReminderTap()
    expect(p.data.reminder.state).toBe('idle')
    expect(ad.show).toHaveBeenCalledOnce()
    await p.onReminderTap()
    expect(ad.show).toHaveBeenCalledTimes(2)
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
    p.onUnload()
    expect(ad.destroy).toHaveBeenCalledOnce()
  })
  it.each(['skip', 'abort', 'no-id', 'failure', 'sending'])('%s 不授權也不登記', async (mode) => {
    const { p, wx, callFunction, ad } = setup(false)
    if (mode === 'skip')
      wx.showModal.mockImplementationOnce(({ success }) => success({ confirm: false }))
    if (mode === 'no-id') units.announcement = ''
    if (mode === 'failure')
      wx.createRewardedVideoAd.mockImplementationOnce(() => {
        throw Error('unsupported')
      })
    if (mode === 'sending') p.data.reminder.state = 'sending'
    await p.onReminderTap()
    expect(p.data.reminderRewarded).toBe(false)
    expect(p.data.reminderBusy).toBe(false)
    expect(wx.requestSubscribeMessage).not.toHaveBeenCalled()
    expect(callFunction).not.toHaveBeenCalled()
    expect(ad.show).toHaveBeenCalledTimes(mode === 'abort' ? 1 : 0)
  })
  it('拒絕後可在同頁重試，訂閱版本改變需重新觀看', async () => {
    const { p, wx, callFunction, ad, templateId } = setup()
    await p.onReminderTap()
    wx.requestSubscribeMessage.mockImplementationOnce(({ success }) =>
      success({ [templateId]: 'reject' }),
    )
    await p.onReminderTap()
    expect(callFunction).not.toHaveBeenCalled()
    expect(p.data.reminderRewarded).toBe(true)
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { templateId, state: 'idle', revision: 2 } },
    })
    await p.loadReminder()
    await p.onReminderTap()
    expect(ad.show).toHaveBeenCalledTimes(2)
    expect(wx.requestSubscribeMessage).toHaveBeenCalledOnce()
  })
})
