import { describe, expect, it, vi } from 'vitest'

/* eslint-disable @typescript-eslint/no-require-imports */
const {
  createLineGamesClient,
  requestHttps,
} = require('../../cloudfunctions/coupon-redemption/line-games-client')

const validInput = {
  gameServerId: 'UWOGL-US-01',
  userNo: '航海家',
  couponNo: 'UWO-1',
}

describe('LINE Games 兌換 HTTP client', () => {
  const {
    createCouponRedemptionService,
  } = require('../../cloudfunctions/coupon-redemption/coupon-redemption-service')
  const session = { kind: 'response', statusCode: 200, headers: { 'set-cookie': ['sid=fake'] } }
  const success = { kind: 'response', statusCode: 200, body: JSON.stringify({ isSuccess: true }) }
  const dispatch = (request: ReturnType<typeof vi.fn>) =>
    createCouponRedemptionService({
      client: createLineGamesClient({ request }),
    })

  it.each([
    ['斷線', { kind: 'network' }],
    [
      '宣稱成功又回覆拒絕',
      { ...success, body: JSON.stringify({ isSuccess: true, errorCdStr: 'NOT_EXIST_USER' }) },
    ],
    [
      '無法確認發獎',
      { ...success, body: JSON.stringify({ isSuccess: false, errorCdStr: 'FAIL_GIVE_ITEM_API' }) },
    ],
    ['逾時', { kind: 'timeout' }],
    ['502', { ...success, statusCode: 502 }],
    ['不完整回應', { kind: 'response', body: success.body }],
    ['沒有可核對的答覆', { ...success, body: '???' }],
    [
      '非業務代碼',
      { ...success, body: JSON.stringify({ isSuccess: false, errorCdStr: 'constructor' }) },
    ],
  ])('POST 後%s只提示核對，且不重送', async (_name, response) => {
    const request = vi.fn().mockResolvedValueOnce(session).mockResolvedValueOnce(response)
    await expect(dispatch(request).dispatch(validInput, 'a')).resolves.toMatchObject({
      ok: false,
      code: 'unknown',
      message: expect.stringContaining('先到官方'),
    })
    expect(request.mock.calls.map(([input]) => input.method)).toEqual(['GET', 'POST'])
  })

  it.each([
    { kind: 'network' },
    { kind: 'timeout' },
    { ...session, statusCode: 502 },
    { ...session, headers: {} },
    new Error('offline'),
  ])('GET 未建好工作階段即可提示重試 %#', async (response) => {
    const request = vi.fn(async () => {
      if (response instanceof Error) throw response
      return response
    })
    await expect(dispatch(request).dispatch(validInput, 'a')).resolves.toMatchObject({
      ok: false,
      code: 'retry-later',
      message: '兌換請求尚未送出，請稍後再試。',
    })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('同批保留成功與失聯的個別結果且每人只送一次', async () => {
    const request = vi.fn(async (input: { method: string; body: string }) =>
      input.method === 'GET'
        ? session
        : new URLSearchParams(input.body).get('userNo') === '甲'
          ? success
          : { kind: 'network' },
    )
    const players = ['甲', '乙'].map((userNo) => ({ ...validInput, userNo }))
    await expect(
      dispatch(request).dispatch(
        { action: 'redeemBatch', players, couponNo: validInput.couponNo },
        'a',
        true,
      ),
    ).resolves.toMatchObject({ ok: true, data: [{ code: 'success' }, { code: 'unknown' }] })
    expect(request).toHaveBeenCalledTimes(4)
  })

  it.each(['aborted', 'error'])('接收回應中途 %s 即收束，不認領截斷的成功內容', async (event) => {
    const { EventEmitter } = await import('node:events')
    const response = new EventEmitter()
    const request = new EventEmitter()
    const result = requestHttps(
      { method: 'POST' },
      (_options: unknown, accept: (value: unknown) => void) => {
        accept(response)
        return Object.assign(request, { end: vi.fn() })
      },
    )
    response.emit('data', Buffer.from(success.body))
    // 未處理的 error 會令雲函數拋錯。
    response.emit(event)
    response.emit('end')
    await expect(result).resolves.toEqual({ kind: 'network' })
  })
  it('HTTP 請求使用絕對 timeout，而非只限制 socket 閒置時間', async () => {
    vi.useFakeTimers()
    const handlers = new Map<string, () => void>()
    const request = {
      on: vi.fn((event: string, handler: () => void) => {
        handlers.set(event, handler)
        return request
      }),
      setTimeout: vi.fn(),
      destroy: vi.fn(),
      write: vi.fn(),
      end: vi.fn(),
    }
    const requestFactory = vi.fn(() => request as never)

    try {
      const pending = requestHttps(
        {
          method: 'GET',
          hostname: 'coupon-front.line.games',
          path: '/sbc/UWOGL',
          timeoutMs: 1000,
        },
        requestFactory,
      )
      await vi.advanceTimersByTimeAsync(1000)

      await expect(pending).resolves.toEqual({ kind: 'timeout' })
      expect(request.destroy).toHaveBeenCalledTimes(1)
      expect(handlers.has('error')).toBe(true)
      expect(requestFactory).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('以 URL encoded POST、官方 endpoint 與 Referer 提交', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'response',
        statusCode: 200,
        headers: { 'set-cookie': ['JSESSIONID=session-123; Path=/; HttpOnly'] },
        body: '',
      })
      .mockResolvedValueOnce({
        kind: 'response',
        statusCode: 200,
        body: JSON.stringify({ isSuccess: true }),
      })

    const result = await createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput)

    const [options] = request.mock.calls[1]
    expect(result).toMatchObject({ kind: 'response', statusCode: 200 })
    expect(options).toMatchObject({
      method: 'POST',
      hostname: 'coupon-front.line.games',
      path: '/sbc/UWOGL/useGameCoupon',
      headers: expect.objectContaining({
        referer: 'https://coupon-front.line.games/sbc/UWOGL',
        accept: 'application/json, text/javascript, */*; q=0.01',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: 'https://coupon-front.line.games',
        'user-agent': expect.stringContaining('Mozilla/5.0'),
        'x-requested-with': 'XMLHttpRequest',
      }),
    })
    expect(new URLSearchParams(options.body)).toEqual(
      new URLSearchParams({
        gameServerId: 'UWOGL-US-01',
        userNo: '航海家',
        couponNo: 'UWO-1',
        os: '',
        appStoreCd: '',
      }),
    )
  })

  it('先建立官方頁面 session，再將 Set-Cookie 帶入兌換請求', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'response',
        statusCode: 200,
        headers: { 'set-cookie': ['JSESSIONID=session-123; Path=/; HttpOnly'] },
        body: '',
      })
      .mockResolvedValueOnce({
        kind: 'response',
        statusCode: 200,
        body: JSON.stringify({ isSuccess: true }),
      })

    const result = await createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput)

    expect(request).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ kind: 'response', statusCode: 200 })
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'GET',
      hostname: 'coupon-front.line.games',
      path: '/sbc/UWOGL',
      headers: expect.objectContaining({
        'user-agent': expect.stringContaining('Mozilla/5.0'),
      }),
    })
    expect(request.mock.calls[1][0]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({ cookie: 'JSESSIONID=session-123' }),
    })
  })

  it('官方頁面沒有建立 session 時不提交兌換碼', async () => {
    const request = vi.fn().mockResolvedValueOnce({
      kind: 'response',
      statusCode: 200,
      headers: {},
      body: '',
    })

    await expect(
      createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput),
    ).resolves.toEqual({ kind: 'network', stage: 'prepare' })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('POST 逾時時回傳 timeout', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'response',
        statusCode: 200,
        headers: { 'set-cookie': ['JSESSIONID=session-123; Path=/; HttpOnly'] },
        body: '',
      })
      .mockResolvedValueOnce({ kind: 'timeout' })

    await expect(
      createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput),
    ).resolves.toEqual({ kind: 'timeout', stage: 'submitted' })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('GET 與 POST 共用同一個 timeout 預算', async () => {
    let currentTime = 1000
    const now = vi.spyOn(Date, 'now').mockImplementation(() => currentTime)
    const request = vi
      .fn()
      .mockImplementationOnce(async (options) => {
        expect(options.timeoutMs).toBe(3000)
        currentTime = 2500
        return {
          kind: 'response',
          statusCode: 200,
          headers: { 'set-cookie': ['JSESSIONID=session-123; Path=/; HttpOnly'] },
          body: '',
        }
      })
      .mockImplementationOnce(async (options) => {
        expect(options.timeoutMs).toBe(1500)
        return { kind: 'response', statusCode: 200, body: '{}' }
      })

    try {
      await createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput)
    } finally {
      now.mockRestore()
    }
  })

  it('逾時時只請求一次並回傳 timeout', async () => {
    const request = vi.fn().mockResolvedValue({ kind: 'timeout' })

    await expect(
      createLineGamesClient({ request, timeoutMs: 3000 }).redeem(validInput),
    ).resolves.toEqual({ kind: 'timeout', stage: 'prepare' })
    expect(request).toHaveBeenCalledTimes(1)
  })
})
