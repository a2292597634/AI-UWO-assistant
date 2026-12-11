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

export const createCloudConnection = (appId: string): CloudConnection => {
  if (appId !== RESOURCE_APP_ID && appId !== CONSUMER_APP_ID) {
    throw unavailable()
  }
  const env = appId === CONSUMER_APP_ID ? CLOUDBASE_ENV_ID : LEGACY_CLOUDBASE_ENV_ID
  let ready: Promise<void> | undefined
  let initialized = false
  const init = (): Promise<void> => {
    // 保留失敗的初始化結果，禁止切換環境或自動重送業務寫入。
    if (!ready) {
      try {
        const pending: void | Promise<void> = wx.cloud.init({ env })
        initialized = pending === undefined
        ready = Promise.resolve(pending).then(() => {
          initialized = true
        })
      } catch (error) {
        ready = Promise.reject(error)
      }
    }
    return ready
  }
  return {
    init,
    async callFunction({ name, data }) {
      const isNewAppAnnouncement =
        appId === CONSUMER_APP_ID &&
        (name === 'game-announcements' || name === 'game-announcement-subscriptions')
      if (!functions.has(name) && !isNewAppAnnouncement) throw unavailable()
      if (appId === CONSUMER_APP_ID && !ready) init()
      if (ready && !initialized) await ready
      return wx.cloud.callFunction({ name, data })
    },
    async uploadFile({ cloudPath, filePath }) {
      if (!/^officer-error-reports\/\d+-[0-2]\.(png|jpg)$/.test(cloudPath)) {
        throw unavailable()
      }
      if (appId === CONSUMER_APP_ID && !ready) init()
      if (ready && !initialized) await ready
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
