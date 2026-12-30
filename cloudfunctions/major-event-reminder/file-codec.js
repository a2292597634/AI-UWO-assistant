const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto')
const { check } = require('./file-records')
// 路徑和資料集都經認證，錯誤密鑰、損壞、調包一律失敗。只交給 SDK 字串。
function codec({ secret, namespace }) {
  check(
    typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && /^[a-f0-9]{32}$/.test(namespace),
  )
  const key = Buffer.from(secret, 'hex')
  const aad = (path) => Buffer.from('reminder-v1/' + namespace + '/' + path)
  function encode(path, value) {
    const nonce = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', key, nonce)
    c.setAAD(aad(path))
    const body = Buffer.concat([
      nonce,
      c.update(JSON.stringify(value), 'utf8'),
      c.final(),
      c.getAuthTag(),
    ])
    check(body.length <= 1024 * 1024)
    return JSON.stringify({ v: 1, data: body.toString('base64') })
  }
  function decode(path, text) {
    check(typeof text === 'string' && text.length <= 1500000)
    const value = JSON.parse(text)
    check(value.v === 1 && typeof value.data === 'string')
    const body = Buffer.from(value.data, 'base64')
    check(body.length > 28 && body.toString('base64') === value.data)
    const c = createDecipheriv('aes-256-gcm', key, body.subarray(0, 12))
    c.setAAD(aad(path))
    c.setAuthTag(body.subarray(-16))
    return JSON.parse(Buffer.concat([c.update(body.subarray(12, -16)), c.final()]).toString('utf8'))
  }
  return { encode, decode }
}
module.exports = { codec }
