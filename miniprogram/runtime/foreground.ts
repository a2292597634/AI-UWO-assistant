// 隨版本逐項回退。停用仍保留個人草稿、待確認操作及原本的雲端核對。
export const localReadOptions = {
  persistNews: true,
  useContentRevision: true,
  fleetCodes: true,
  shareReportRead: true,
  newsStatus: true,
  ownership: true,
  fleetSummaries: true,
  reminderTemplates: true,
} as const

/** 前台使用期間只共享已驗證的個人讀取。一般頁面跳轉不換代。 */
export interface Visit {
  readonly id: object
  readonly visible: boolean
}
const initial: Visit = { id: {}, visible: true }
const visits = new WeakMap<object, { current: Visit; storage: unknown }>()
// 同一 wx 物件可以重新綁定本機資料區。比較已登記的存取方法，不呼叫 getter 或讀取使用者資料。
export function storageAdapter() {
  try {
    const d = Object.getOwnPropertyDescriptor(wx, 'getStorageSync')
    return d?.get ?? d?.value
  } catch {
    return undefined
  }
}

export function foreground(): Visit {
  if (typeof wx === 'undefined' || (!wx.onAppHide && !wx.getAccountInfoSync && !wx.getStorageSync))
    return initial
  const storage = storageAdapter()
  let app = visits.get(wx)
  if (!app) {
    const state = { storage, current: { id: {}, visible: true } }
    visits.set(wx, state)
    wx.onAppHide?.(() => {
      state.current = { id: {}, visible: false }
    })
    wx.onAppShow?.(() => {
      if (!state.current.visible) state.current = { id: {}, visible: true }
    })
    app = state
  } else if (app.storage !== storage) {
    app.storage = storage
    app.current = { id: {}, visible: app.current.visible }
  }
  return app.current
}
export function inVisit(visit: Visit) {
  return visit.visible && visit === foreground()
}
export function isRecent(checkedAt: number, ms: number, now = Date.now()) {
  const age = now - checkedAt
  return age >= 0 && age < ms
}

let editSequence = 0
// 只核對這次操作能否在原本的微信本機儲存區接續。記號不含身分、票據或業務內容，
// 不能用於登入或直接送出操作。跨前台還必須由對應雲端業務重新驗證當前資料。
export function markLocalOperation(
  kind:
    | 'news-ad'
    | 'news-write'
    | 'event-ad'
    | 'fleet-ad'
    | 'fleet-calculation'
    | 'report-edit'
    | 'report-new'
    | 'report-supplement'
    | 'coupon-profiles'
    | 'coupon-redeem',
) {
  const marker = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  // 同類編輯頁可以同時在導覽堆疊中，廣告和訂閱仍沿用單一標記。
  const suffix =
    kind.startsWith('report-') || kind.startsWith('coupon-')
      ? '-' + marker + '-' + ++editSequence
      : ''
  const key = 'uwo-operation-marker-v1-' + kind + suffix
  try {
    if (typeof wx.getStorageSync !== 'function' || typeof wx.removeStorageSync !== 'function')
      return
    wx.setStorageSync(key, marker)
    if (wx.getStorageSync(key) !== marker) return
  } catch {
    return
  }
  const status = (): 'same' | 'different' | 'unavailable' => {
    try {
      const value = wx.getStorageSync(key)
      if ((value === '' || value === undefined) && wx.getStorageInfoSync?.().keys.includes(key))
        return 'unavailable'
      return value === marker ? 'same' : 'different'
    } catch {
      return 'unavailable'
    }
  }
  const matches = () => status() === 'same'
  return {
    matches,
    status,
    release() {
      if (!matches()) return
      try {
        wx.removeStorageSync(key)
      } catch {
        // 孤立字串不代表任何操作；沒有同一頁記憶體中的完成回調就無法使用。
      }
    },
  }
}
