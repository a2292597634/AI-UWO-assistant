const https = require('node:https')
const { URLSearchParams } = require('node:url')

const OFFICIAL_HOST = 'coupon-front.line.games'
const OFFICIAL_PAGE_PATH = '/sbc/UWOGL'
const OFFICIAL_PATH = '/sbc/UWOGL/useGameCoupon'
const OFFICIAL_REFERER = 'https://coupon-front.line.games/sbc/UWOGL'
const OFFICIAL_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
const DEFAULT_TIMEOUT_MS = 5000

const requestHttps = (options, requestFactory = https.request) =>
  new Promise((resolve) => {
    let settled = false
    let request
    let timeoutHandle
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timeoutHandle)
      resolve(result)
    }

    timeoutHandle = setTimeout(() => {
      request?.destroy()
      finish({ kind: 'timeout' })
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

    request = requestFactory(
      {
        method: options.method,
        hostname: options.hostname,
        path: options.path,
        headers: options.headers,
      },
      (response) => {
        const chunks = []
        response.on('aborted', () => finish({ kind: 'network' }))
        response.on('error', () => finish({ kind: 'network' }))
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        response.on('end', () => {
          if (response.complete === false) return finish({ kind: 'network' })
          finish({
            kind: 'response',
            statusCode: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )

    request.on('error', () => finish({ kind: 'network' }))
    if (typeof options.body === 'string' && options.body.length > 0) request.write(options.body)
    request.end()
  })

const getCookieHeader = (headers) => {
  const setCookie = headers?.['set-cookie'] ?? headers?.['Set-Cookie']
  const values = Array.isArray(setCookie)
    ? setCookie
    : typeof setCookie === 'string'
      ? [setCookie]
      : []
  return values
    .map((cookie) => cookie.split(';', 1)[0].trim())
    .filter(Boolean)
    .join('; ')
}

const getRemainingTimeoutMs = (deadline) => Math.max(0, deadline - Date.now())

// 只有能確認尚未進入 POST 的錯誤可直接重試，其他異常一律交由使用者核對。
const prepare = async (request, options) => {
  try {
    const page = await request(options)
    if (page?.kind === 'timeout') return { kind: 'timeout', stage: 'prepare' }
    if (
      page?.kind === 'response' &&
      Number.isInteger(page.statusCode) &&
      page.statusCode >= 200 &&
      page.statusCode < 300
    ) {
      const cookie = getCookieHeader(page.headers)
      if (cookie) return { cookie }
    }
  } catch {
    // 尚未送出兌換，不回傳網站原始錯誤。
  }
  return { kind: 'network', stage: 'prepare' }
}

const createLineGamesClient = ({
  request = requestHttps,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) => ({
  async redeem(input) {
    const deadline = Date.now() + timeoutMs
    const pageTimeoutMs = getRemainingTimeoutMs(deadline)
    if (pageTimeoutMs <= 0) return { kind: 'timeout', stage: 'prepare' }

    const page = await prepare(request, {
      method: 'GET',
      hostname: OFFICIAL_HOST,
      path: OFFICIAL_PAGE_PATH,
      timeoutMs: pageTimeoutMs,
      headers: {
        accept: 'text/html,application/xhtml+xml',
        referer: OFFICIAL_REFERER,
        'user-agent': OFFICIAL_USER_AGENT,
      },
    })

    if (!page.cookie) return page

    const body = new URLSearchParams({
      gameServerId: input.gameServerId,
      userNo: input.userNo,
      couponNo: input.couponNo,
      os: '',
      appStoreCd: '',
    }).toString()

    const postTimeoutMs = getRemainingTimeoutMs(deadline)
    if (postTimeoutMs <= 0) return { kind: 'timeout', stage: 'prepare' }

    const result = await request({
      method: 'POST',
      hostname: OFFICIAL_HOST,
      path: OFFICIAL_PATH,
      timeoutMs: postTimeoutMs,
      headers: {
        accept: 'application/json, text/javascript, */*; q=0.01',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: 'https://coupon-front.line.games',
        referer: OFFICIAL_REFERER,
        'content-length': Buffer.byteLength(body),
        'user-agent': OFFICIAL_USER_AGENT,
        'x-requested-with': 'XMLHttpRequest',
        cookie: page.cookie,
      },
      body,
    })
    return { ...result, stage: 'submitted' }
  },
})

module.exports = {
  createLineGamesClient,
  requestHttps,
  OFFICIAL_HOST,
  OFFICIAL_PAGE_PATH,
  OFFICIAL_PATH,
  OFFICIAL_REFERER,
  OFFICIAL_USER_AGENT,
}
