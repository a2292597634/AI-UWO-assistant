import { describe, it, expect, vi, afterEach } from 'vitest'
import { getShareCode } from '../../miniprogram/runtime/game-announcements-service'

afterEach(() => vi.unstubAllGlobals())
describe('专用小程序码', () => {
  it('只发送页面类型和公告 ID，拒绝非图片数据，制码不可用时保留图片分享', async () => {
    const callFunction = vi
      .fn()
      .mockResolvedValueOnce({ result: { ok: true, data: { base64: '/9j/4AAB/9k=' } } })
      .mockResolvedValueOnce({ result: { ok: true, data: { base64: 'broken' } } })
      .mockRejectedValueOnce(new Error())
    vi.stubGlobal('wx', { cloud: { init: vi.fn(), callFunction } })
    expect(await getShareCode({ target: 'announcement', id: '1796885370428028800' })).toBe(
      'data:image/jpeg;base64,/9j/4AAB/9k=',
    )
    expect(callFunction).toHaveBeenCalledWith({
      name: 'game-announcements',
      data: { action: 'shareCode', target: 'announcement', id: '1796885370428028800' },
    })
    expect(await getShareCode({ target: 'battle' })).toBe('')
    expect(await getShareCode({ target: 'adventure' })).toBe('')
    expect(callFunction).toHaveBeenLastCalledWith({
      name: 'game-announcements',
      data: { action: 'shareCode', target: 'adventure' },
    })
  })
})
