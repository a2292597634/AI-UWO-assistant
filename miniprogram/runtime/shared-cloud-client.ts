import { foreground, inVisit } from './foreground'
import { CLOUDBASE_ENV_ID, LEGACY_CLOUDBASE_ENV_ID } from './cloudbase-config'

interface FunctionInput {
  name: string
  data?: object
}
interface UploadInput {
  cloudPath: string
  filePath: string
}
export interface CloudConnection {
  init(): Promise<void>
  retryInitialization(): Promise<void>
  callFunction(input: FunctionInput): Promise<ICloud.CallFunctionResult>
  uploadFile(input: UploadInput): Promise<ICloud.UploadFileResult>
}
const RESOURCE_APP_ID = 'wx8f961bcd8b26996a'
const CONSUMER_APP_ID = 'wxd0bc7afdc9cd334a'
const unavailable = () => new Error('雲端連線設定無效')
const functions = new Set([
  'fleet-config',
  'officer-custom',
  'officer-maintenance',
  'coupon-redemption',
  'message-board',
  'major-event-reminder',
])

function temporaryFailure(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const { code, errCode, errMsg } = error as { code?: unknown; errCode?: unknown; errMsg?: unknown }
  if (errCode !== undefined) return false
  if (code !== undefined)
    return (
      typeof code === 'string' &&
      ['ETIMEDOUT', 'ECONNRESET', 'ENETUNREACH', 'ENETDOWN', 'EAI_AGAIN'].includes(code)
    )
  return (
    typeof errMsg === 'string' &&
    /^cloud\.init:fail (?:timeout|network (?:timeout|unavailable))$/i.test(errMsg)
  )
}

export const createCloudConnection = (appId: string): CloudConnection => {
  if (appId !== RESOURCE_APP_ID && appId !== CONSUMER_APP_ID) {
    throw unavailable()
  }
  const env = appId === CONSUMER_APP_ID ? CLOUDBASE_ENV_ID : LEGACY_CLOUDBASE_ENV_ID
  let ready: Promise<void> | undefined
  let initialized = false
  let retryable = false
  let recovering = false
  const runtime = wx
  let bound = typeof runtime.getAccountInfoSync === 'function'
  const sameApp = () => {
    if (runtime !== wx) return false
    if (typeof wx.getAccountInfoSync !== 'function') return !bound
    bound = true
    return wx.getAccountInfoSync().miniProgram.appId === appId
  }
  const init = (): Promise<void> => {
    // 一般呼叫永遠沿用既有結果。只有使用者點選重試，且已確認是短暫故障時才重新初始化。
    if (!ready) {
      try {
        if (!sameApp()) throw unavailable()
        const pending: void | Promise<void> = wx.cloud.init({ env })
        initialized = pending === undefined
        ready = Promise.resolve(pending).then(() => {
          initialized = true
        })
      } catch (error) {
        ready = Promise.reject(error)
      }
      void ready.then(
        () => {
          recovering = false
        },
        (error: unknown) => {
          retryable = temporaryFailure(error)
          recovering = false
        },
      )
    }
    return ready
  }
  return {
    init,
    async retryInitialization() {
      if (!sameApp()) throw unavailable()
      if (!retryable || appId !== CONSUMER_APP_ID) return ready
      ready = undefined
      retryable = false
      recovering = true
      return init()
    },
    async callFunction({ name, data }) {
      const isNewAppAnnouncement =
        appId === CONSUMER_APP_ID &&
        (name === 'game-announcements' || name === 'game-announcement-subscriptions')
      if (!functions.has(name) && !isNewAppAnnouncement) throw unavailable()
      if (recovering || !sameApp()) throw unavailable()
      if (!initialized) {
        const visit = foreground()
        if (appId === CONSUMER_APP_ID && !ready) init()
        if (ready && !initialized) await ready
        if (!sameApp() || !inVisit(visit)) throw unavailable()
      }
      return wx.cloud.callFunction({ name, data })
    },
    async uploadFile({ cloudPath, filePath }) {
      if (!/^officer-error-reports\/\d+-[0-2]\.(png|jpg)$/.test(cloudPath)) {
        throw unavailable()
      }
      if (recovering || !sameApp()) throw unavailable()
      if (!initialized) {
        const visit = foreground()
        if (appId === CONSUMER_APP_ID && !ready) init()
        if (ready && !initialized) await ready
        if (!sameApp() || !inVisit(visit)) throw unavailable()
      }
      return wx.cloud.uploadFile({ cloudPath, filePath })
    },
  }
}

const connections = new WeakMap<object, CloudConnection>()
const currentConnection = (): CloudConnection => {
  let connection = connections.get(wx)
  if (!connection) {
    // 本工程的預設 AppID 為新端；平台提供帳號時必須命中明確的允許清單。
    const appId =
      typeof wx.getAccountInfoSync === 'function'
        ? wx.getAccountInfoSync().miniProgram.appId
        : CONSUMER_APP_ID
    connection = createCloudConnection(appId)
    connections.set(wx, connection)
  }
  return connection
}

export const initializeCloudConnection = async (): Promise<void> => currentConnection().init()
// 僅供明確點按「重試」的讀取入口。此處不接收任何業務 payload。
export async function retryCloudInitialization() {
  await connections.get(wx)?.retryInitialization()
}
export const callSharedCloudFunction = (
  input: FunctionInput,
): Promise<ICloud.CallFunctionResult> => {
  // SDK 缺失時同步失敗，讓呼叫端在建立等待計時器前進入既有錯誤流程。
  if (wx.cloud) return currentConnection().callFunction(input)
  throw unavailable()
}
export const uploadSharedCloudFile = (input: UploadInput): Promise<ICloud.UploadFileResult> => {
  if (wx.cloud) return currentConnection().uploadFile(input)
  throw unavailable()
}
