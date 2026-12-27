import { afterEach, describe, expect, it, vi } from 'vitest'

const templateId = 'fixture-template-00000001'
const ready = { templateId, revision: 0, state: 'idle' } as const
type NativeRequest = { success(result: Record<string, string>): void }

afterEach(() => vi.unstubAllGlobals())

describe('公告提醒原生授權', () => {
  it('舊 AppID 無法呼叫公告提醒函數', async () => {
    const { createCloudConnection } = await import('../../miniprogram/runtime/shared-cloud-client')
    const callFunction = vi.fn()
    vi.stubGlobal('wx', { cloud: { callFunction } })
    const oldApp = createCloudConnection('wx8f961bcd8b26996a')
    await expect(oldApp.callFunction({ name: 'game-announcement-subscriptions' })).rejects.toThrow()
    expect(callFunction).not.toHaveBeenCalled()
  })

  it('點擊立即授權，僅授權且看完才登記', async () => {
    const { requestAnnouncementReminder } =
      await import('../../miniprogram/runtime/game-announcement-subscription-service')
    const callFunction = vi.fn(async () => ({
      result: { ok: true, data: { templateId, revision: 1, state: 'pending' } },
    }))
    const request = vi.fn(({ success }: NativeRequest) => success({ [templateId]: 'accept' }))
    vi.stubGlobal('wx', {
      requestSubscribeMessage: request,
      cloud: { init: vi.fn(), callFunction },
    })
    const complete = vi.fn(async () => true)
    const pending = requestAnnouncementReminder(ready, complete)
    expect(complete).not.toHaveBeenCalled()
    expect(callFunction).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledOnce()
    await expect(pending).resolves.toMatchObject({ state: 'pending', revision: 1 })
    expect(complete).toHaveBeenCalledOnce()
    expect(callFunction).toHaveBeenCalledWith({
      name: 'game-announcement-subscriptions',
      data: { action: 'subscribe', templateId, revision: 0, includeUpdates: true },
    })
  })

  it('用戶拒絕時不新增雲端登記', async () => {
    const { requestAnnouncementReminder } =
      await import('../../miniprogram/runtime/game-announcement-subscription-service')
    const callFunction = vi.fn()
    vi.stubGlobal('wx', {
      requestSubscribeMessage: ({ success }: NativeRequest) => success({ [templateId]: 'reject' }),
      cloud: { callFunction },
    })
    const watch = vi.fn(async () => true)
    await expect(requestAnnouncementReminder(ready, watch)).resolves.toBeNull()
    expect(watch).not.toHaveBeenCalled()
    expect(callFunction).not.toHaveBeenCalled()
  })
})

it('僅新待發和發送中提醒標明包含更新，不把舊授權升級', async () => {
  const { getAnnouncementReminder } =
    await import('../../miniprogram/runtime/game-announcement-subscription-service')
  const callFunction = vi.fn()
  vi.stubGlobal('wx', { cloud: { init: vi.fn(), callFunction } })
  for (const state of ['pending', 'sending', 'idle']) {
    for (const includeUpdates of [undefined, true]) {
      callFunction.mockResolvedValueOnce({
        result: { ok: true, data: { ...ready, state, includeUpdates } },
      })
      const result = await getAnnouncementReminder()
      expect(result.includeUpdates).toBe(state === 'idle' ? undefined : includeUpdates)
    }
  }
})
