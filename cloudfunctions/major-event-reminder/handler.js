const { createService } = require('./service')
const { openFileStore, storageMode } = require('./file-cloud')
const { createRepository } = require('./repository')
const { configFromEnvironment, resolveOwnerProfile } = require('./config')
const generated = require('./reference-data.json')
const { resolveWechatIdentity } = require('./wechat-identity')
function createHandler(cloud, env = process.env, open = openFileStore) {
  const config = configFromEnvironment(env)
  const mode = storageMode(env)
  const dbRepo = mode === 'database' ? createRepository(cloud.database()) : null
  return async (event) => {
    // 必須在每次呼叫時取得微信上下文，不接受 payload 的 owner、收件者或訊息正文。
    const current = cloud.getWXContext()
    const identity = resolveWechatIdentity(current)
    const owner = identity?.ownerUid || null
    // 微信平台會附加 userInfo、tcbContext；僅剝離這兩個欄位，身分仍只取可信上下文。
    const {
      action,
      userInfo: _platformUserInfo,
      tcbContext: _platformTcbContext,
      ...input
    } = event || {}
    if (
      (current.FROM_APPID ||
        current.APPID === 'wxd0bc7afdc9cd334a' ||
        current.ENV === 'uwo-staging-d4guwh8hyd3932655') &&
      !identity
    )
      return { ok: false, code: 'unauthorized', message: '無法確認小程序身分' }
    if (mode === 'frozen')
      return { ok: false, code: 'network', message: '提醒資料維護中，請稍後重試' }
    const dispatch = async (shared) => {
      // 只有驗證過的上下文能選擇帳號。配置讀取不開檔案，也不允許用事件切換來源。
      try {
        const repo = dbRepo ?? { transaction: (fn) => open(env).repo(owner).transaction(fn) }
        return await createService(repo, {
          ...generated,
          config: shared ? config.sharedApp || {} : config,
          allowDirect: shared ? !!config.sharedApp : env.MAJOR_REMINDER_ALLOW_DIRECT === 'true',
        }).dispatch(action, input, owner)
      } catch {
        return { ok: false, code: 'network', message: '無法確認提醒狀態，請稍後重試' }
      }
    }
    if (identity?.appId === 'wxd0bc7afdc9cd334a') {
      const reason = '新小程序提醒服務尚未完成設定'
      if (!resolveOwnerProfile(config, owner)) {
        if (action === 'getConfig')
          return { ok: true, data: { enabled: false, reason, templateId: '', adUnitId: '' } }
        if (action === 'getBatchConfig')
          return { ok: true, data: { enabled: false, reason, templates: [], adUnitId: '' } }
        if (!['list', 'cancel'].includes(action))
          return { ok: false, code: 'disabled', message: reason }
      }
      if (
        ![
          'getConfig',
          'getBatchConfig',
          'list',
          'cancel',
          'subscribeBatch',
          'prepareBatch',
          'authorizeBatch',
          'activateAuthorized',
        ].includes(action)
      )
        return { ok: false, code: 'disabled', message: reason }
      return dispatch(true)
    }
    if (action === 'subscribeBatch')
      return { ok: false, code: 'disabled', message: '此操作僅供新小程序使用' }
    if (
      action === 'activateAuthorized' &&
      (current.APPID !== 'wx8f961bcd8b26996a' ||
        [current.FROM_APPID, current.FROM_OPENID].some(
          (value) => value !== undefined && value !== '',
        ))
    ) {
      console.warn(
        'major-reminder-direct-rejected ' +
          JSON.stringify({
            oldAppIdMatches: current.APPID === 'wx8f961bcd8b26996a',
            hasAppId: typeof current.APPID === 'string' && current.APPID.length > 0,
            fromAppIdPresent: Object.hasOwn(current, 'FROM_APPID'),
            fromAppIdEmpty: current.FROM_APPID === '',
            fromOpenIdPresent: Object.hasOwn(current, 'FROM_OPENID'),
            fromOpenIdEmpty: current.FROM_OPENID === '',
            sourceClient: current.SOURCE === 'wx_client',
            sourceDevtools: current.SOURCE === 'wx_devtools',
          }),
      )
      return { ok: false, code: 'unauthorized', message: '請從舊版小程序直接操作提醒' }
    }
    return dispatch(false)
  }
}
module.exports = { createHandler }
