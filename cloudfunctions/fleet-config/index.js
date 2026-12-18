const { ownership, collection } = require('./ownership')
/**
 * Fleet Config Cloud Function Entry Point
 */

const cloud = require('wx-server-sdk')
const { resolveWechatIdentity } = require('./wechat-identity')
const {
  createFleetConfigService,
  getRequestId,
  logServerError,
  createSafeServerError,
} = require('./fleet-config-service')
const { createRepository } = require('./fleet-config-repository')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database({ throwOnNotFound: false })
const repo = createRepository(db)
const service = createFleetConfigService(repo)

exports.main = async (event, context) => {
  const { action, ...payload } = event ?? {}
  const requestId = getRequestId(context)

  try {
    const wxContext = cloud.getWXContext()
    const ownerUid = resolveWechatIdentity(wxContext)?.ownerUid || null
    console.log(
      `[fleet-config] action=${action} owner=${ownerUid ? ownerUid.slice(0, 8) + '...' : 'null'}`,
    )
    if (action === 'ownership') {
      if (ownerUid) await repo.ensureCollection(collection)
      return await ownership(db, ownerUid, payload)
    }
    const result = await service.dispatch(action, payload, ownerUid)
    console.log(`[fleet-config] ${action} requestId=${requestId} result: ok=${result.ok}`)
    return result
  } catch (error) {
    logServerError(action, requestId, error)
    return createSafeServerError()
  }
}
