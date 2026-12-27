// 兩個公告函數以相同版本部署。只以本次執行角色的短時憑據讀取既有環境，
// 不走 PG 儲存簽名下載，也不允許使用者指定儲存桶、查詢參數或網址。
const { createHash, createHmac } = require('node:crypto')
const host = '7577-uwo-staging-d4guwh8hyd3932655-1540784995.cos.ap-shanghai.myqcloud.com'
const allowed =
  /^announcements\/v1\/(?:version(?:\.previous)?|(?:list|search)-[a-f0-9]{64}|articles\/\d{19}-[a-f0-9]{64})\.json$/
const mac = (key, message) => createHmac('sha1', key).update(message).digest('hex')
async function readObject(path, privateState = false) {
  if (
    typeof path !== 'string' ||
    !(allowed.test(path) || (privateState === true && path === 'announcement-private/state.json'))
  )
    throw Error('公告路徑無效')
  const {
    TENCENTCLOUD_SECRETID: id,
    TENCENTCLOUD_SECRETKEY: secret,
    TENCENTCLOUD_SESSIONTOKEN: token,
  } = process.env
  if (!id || !secret || !token) throw Error('公告讀取角色未就緒')
  // COS GET Object 的官方 Authorization 格式，無查詢參數，簽入固定 Host。
  const now = Math.floor(Date.now() / 1000)
  const period = [now - 60, now + 180].join(';')
  const canonical = ['get', '/' + path, '', 'host=' + host, ''].join('\n')
  const digest = createHash('sha1').update(canonical).digest('hex')
  const signature = mac(mac(secret, period), ['sha1', period, digest, ''].join('\n'))
  const authorization =
    'q-sign-algorithm=sha1&q-ak=' +
    id +
    '&q-sign-time=' +
    period +
    '&q-key-time=' +
    period +
    '&q-header-list=host&q-url-param-list=&q-signature=' +
    signature
  const response = await globalThis.fetch('https://' + host + '/' + path, {
    redirect: 'error',
    headers: { authorization, 'x-cos-security-token': token },
    signal: globalThis.AbortSignal.timeout(6500),
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403)
      throw Object.assign(Error('公告讀取遭拒'), { code: 'COS_DENIED' })
    throw Error('公告檔案讀取失敗 ' + response.status)
  }
  return response.json()
}
module.exports = { readObject }
