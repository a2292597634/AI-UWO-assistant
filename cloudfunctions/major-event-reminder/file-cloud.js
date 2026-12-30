// 只使用既有環境的函數角色。小程序不能指定路徑、管理權限或接收者。
const { createHash, createHmac } = require('node:crypto')
const { createRequire } = require('node:module')
const { check, validPath, metadata, bodyPath: body } = require('./file-records')
const { createFileStore } = require('./file-store')
const environment = 'uwo-staging-d4guwh8hyd3932655'
const host = '7577-uwo-staging-d4guwh8hyd3932655-1540784995.cos.ap-shanghai.myqcloud.com'
const sign = (key, value) => createHmac('sha1', key).update(value).digest('hex')
function storageMode(env) {
  const mode = env.MAJOR_REMINDER_STORE ?? 'database'
  return ['database', 'files-v1'].includes(mode) ? mode : 'frozen'
}
async function direct(path, role) {
  const { secretId, secretKey, sessionToken } = role
  const now = Math.floor(Date.now() / 1000)
  const range = [now - 60, now + 180].join(';')
  const digest = createHash('sha1')
    .update(['get', '/' + path, '', 'host=' + host, ''].join('\n'))
    .digest('hex')
  const signature = sign(sign(secretKey, range), ['sha1', range, digest, ''].join('\n'))
  const authorization =
    'q-sign-algorithm=sha1&q-ak=' +
    secretId +
    '&q-sign-time=' +
    range +
    '&q-key-time=' +
    range +
    '&q-header-list=host&q-url-param-list=&q-signature=' +
    signature
  const response = await globalThis.fetch('https://' + host + '/' + path, {
    redirect: 'error',
    cache: 'no-store',
    headers: { authorization, 'x-cos-security-token': sessionToken },
    signal: globalThis.AbortSignal.timeout(1800),
  })
  if (response.status !== 200 || Number(response.headers.get('content-length')) > 1500000) {
    await response.body?.cancel()
    throw Error('提醒檔案未能直讀')
  }
  return response.text()
}
function adapter(client, namespace, read) {
  check(/^[a-f0-9]{32}$/.test(namespace))
  const root = 'major-reminder-private/v1/' + namespace + '/'
  function path(k) {
    check(validPath(k))
    return root + k
  }
  async function upload(k, text, upsert) {
    const result = await client.upload(path(k), text, {
      contentType: 'application/json',
      upsert,
      cacheControl: '0',
    })
    if (
      !upsert &&
      result.error?.status === 409 &&
      result.error.statusCode === 'STORAGE_KEY_ALREADY_EXISTS'
    )
      return false
    check(!result.error && result.data)
    return true
  }
  return {
    read: async (k) => read(path(k)),
    async managed(k) {
      const result = await client.download(path(k))
      if (result.error?.status === 404) return null
      check(!result.error && result.data)
      return result.data.text()
    },
    create: (k, text) => upload(k, text, false),
    async replace(k, text) {
      check(metadata.test(k))
      await upload(k, text, true)
    },
    async list() {
      const names = new Set(),
        cursors = new Set()
      let cursor
      const prefix = root + 'body/'
      for (let page = 0; page < 100; page++) {
        const { data, error } = await client.list(prefix, {
          limit: 100,
          withDelimiter: false,
          cursor,
        })
        check(!error && Array.isArray(data?.objects) && typeof data.hasNext === 'boolean')
        for (const entry of data.objects) {
          const name = entry.name ?? entry.key
          check(typeof name === 'string')
          const item = name.startsWith(prefix) ? name.slice(root.length) : 'body/' + name
          check(body.test(item) && !names.has(item))
          names.add(item)
        }
        if (!data.hasNext) return [...names]
        cursor = data.nextCursor
        check(typeof cursor === 'string' && cursor.length > 0 && !cursors.has(cursor))
        cursors.add(cursor)
      }
      throw Error('提醒清理清單超限')
    },
    async remove(k) {
      check(body.test(k))
      const result = await client.remove([path(k)])
      check(!result.error)
    },
  }
}
// 僅快取同一執行角色最近一次的 SDK 連線，憑證輪換後重建；不共用使用者、清單或正文。
let cached
function managedBucket(bucket, role) {
  if (
    cached?.bucket === bucket &&
    cached.role.secretId === role.secretId &&
    cached.role.secretKey === role.secretKey &&
    cached.role.sessionToken === role.sessionToken
  )
    return cached.client
  // wx-server-sdk 固定依賴的 Node SDK 才有 PG storage.from；不經會丟失條件標頭的 uploadFile。
  const fromWechat = createRequire(require.resolve('wx-server-sdk'))
  const sdk = fromWechat('@cloudbase/node-sdk')
  const app = sdk.init({ env: environment, ...role })
  const client = app.storage.from(bucket)
  cached = { bucket, role, client }
  return client
}
function openFileStore(env, now = () => Math.floor(Date.now() / 1000), deadline = now() + 14) {
  const namespace = env.MAJOR_REMINDER_FILE_SET
  const bucket = env.MAJOR_REMINDER_FILE_BUCKET
  const secret = env.MAJOR_REMINDER_FILE_KEY
  const base = env.MAJOR_REMINDER_FILE_COS_PREFIX
  check(storageMode(env) === 'files-v1' && env.MAJOR_REMINDER_FILE_VERIFIED === namespace)
  check(typeof bucket === 'string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
  check(base === 'root' || base === 'bucket')
  const role = {
    secretId: env.TENCENTCLOUD_SECRETID,
    secretKey: env.TENCENTCLOUD_SECRETKEY,
    sessionToken: env.TENCENTCLOUD_SESSIONTOKEN,
  }
  check(role.secretId && role.secretKey && role.sessionToken)
  // 冷啟動的空輪只需要帶簽名 GET，勿為此建立受管 SDK 或通訊埠。
  const client = () => managedBucket(bucket, role)
  const gateway = {
    upload: (...args) => client().upload(...args),
    download: (...args) => client().download(...args),
    list: (...args) => client().list(...args),
    remove: (...args) => client().remove(...args),
  }
  const io = adapter(gateway, namespace, (path) =>
    direct((base === 'bucket' ? bucket + '/' : '') + path, role),
  )
  return createFileStore(io, { namespace, secret, now, deadline })
}
module.exports = { openFileStore, storageMode, adapter }
