import { afterEach, it, vi, expect } from 'vitest'
import { getShareCode, fleetCode } from '../../miniprogram/runtime/game-announcements-service'

const id = '1796885370428028800'
const encoded = '/9j/4AAB/9k='
function platform() {
  let onHide = () => {},
    onShow = () => {}
  let version = 'develop'
  const call = vi.fn(async (): Promise<unknown> => ({
    result: { ok: true, data: { base64: encoded } },
  }))
  const save = vi.fn()
  vi.stubGlobal('wx', {
    onAppHide: (f: () => void) => {
      onHide = f
    },
    onAppShow: (f: () => void) => {
      onShow = f
    },
    getAccountInfoSync: () => ({
      miniProgram: { appId: 'wxd0bc7afdc9cd334a', envVersion: version, version: '1.1.37' },
    }),
    setStorageSync: save,
    cloud: { init: vi.fn(), callFunction: call },
  })
  return {
    call,
    save,
    back: () => {
      onHide()
      onShow()
    },
    setVersion: (v: string) => {
      version = v
    },
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('兩個固定入口分開計數，畫布載入成功才共用，僅限該次前台和該版本', async () => {
  const p = platform()
  const first = await fleetCode('battle')
  expect(first.src).toMatch(/^data:image/)
  const next = await fleetCode('battle')
  expect(p.call).toHaveBeenCalledTimes(2)
  next.drawn(true)
  first.drawn(false)
  const hit = await fleetCode('battle')
  expect(hit.src).toBe(first.src)
  expect(p.call).toHaveBeenCalledTimes(2)
  hit.drawn(false)
  const retry = await fleetCode('battle')
  retry.drawn(true)
  const adventure = await fleetCode('adventure')
  adventure.drawn(true)
  expect(p.call).toHaveBeenCalledTimes(4)
  await fleetCode('battle')
  await fleetCode('adventure')
  expect(p.call).toHaveBeenCalledTimes(4)
  p.back()
  const back = await fleetCode('adventure')
  back.drawn(true)
  p.setVersion('trial')
  await fleetCode('adventure')
  expect(p.call).toHaveBeenCalledTimes(6)
  expect(p.save).not.toHaveBeenCalled()
})
it('無碼、舊服務、超時與無效碼都不記作成功或永久失敗，逾時回包不污染下一次', async () => {
  const { call } = platform()
  vi.useFakeTimers()
  let reply!: (v: unknown) => void
  call
    .mockResolvedValueOnce({ result: { ok: false, code: 'INVALID_INPUT' } })
    .mockResolvedValueOnce({ result: { ok: true, data: { base64: 'bad!' } } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          reply = resolve
        }),
    )
  for (let i = 0; i < 2; i++) {
    const r = await fleetCode('adventure')
    expect(r.src).toBe('')
    r.drawn(true)
  }
  const wait = fleetCode('adventure')
  await vi.advanceTimersByTimeAsync(4001)
  expect((await wait).src).toBe('')
  const confirmed = await fleetCode('adventure')
  confirmed.drawn(true)
  reply({ result: { ok: true, data: { base64: 'iVBORw0KGgo=' } } })
  expect((await fleetCode('adventure')).src).toBe(confirmed.src)
  expect(call).toHaveBeenCalledTimes(4)
})
it('只合併相同請求，同一前台兩個固定碼合計超出 512 KiB 時淘汰最舊項', async () => {
  const { call } = platform()
  call.mockResolvedValue({ result: { ok: true, data: { base64: '/9j/' + 'A'.repeat(299996) } } })
  const [first, second] = await Promise.all([fleetCode('battle'), fleetCode('battle')])
  first.drawn(true)
  second.drawn(true)
  expect(call).toHaveBeenCalledTimes(1)
  ;(await fleetCode('adventure')).drawn(true)
  await fleetCode('adventure')
  expect(call).toHaveBeenCalledTimes(2)
  await fleetCode('battle')
  expect(call).toHaveBeenCalledTimes(3)
})
it('公告碼每次均重新校驗文章存在，伺服器拒絕不能降級成繼續分享', async () => {
  const { call } = platform()
  await getShareCode({ target: 'announcement', id })
  call.mockResolvedValueOnce({ result: { ok: false, code: 'NOT_FOUND' } })
  await expect(getShareCode({ target: 'announcement', id })).rejects.toMatchObject({
    reason: 'missing',
  })
  call.mockResolvedValueOnce({ result: { ok: false, code: 'FORBIDDEN' } })
  await expect(getShareCode({ target: 'announcement', id })).rejects.toMatchObject({
    reason: 'denied',
  })
  expect(call).toHaveBeenCalledTimes(3)
})
