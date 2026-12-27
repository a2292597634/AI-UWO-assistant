import { CLOUDBASE_ENV_ID } from '../runtime/cloudbase-config'
import { isRecent, localReadOptions } from '../runtime/foreground'

// 只管理本功能可重新取得的公開內容。禁止清除微信的整個本機儲存。
const appId = 'wxd0bc7afdc9cd334a'
const prefix = 'uwo-news-v1:' + appId + ':' + CLOUDBASE_ENV_ID + ':'
const blockedKey = prefix + 'quarantine'
const maxAge = 7 * 24 * 3600 * 1000
export const retained = (at: number) => isRecent(at, maxAge)
const bytesLimit = 2 * 1024 * 1024
const itemLimit = 256 * 1024
interface Slot {
  key: string
  at: number
  bytes: number
  disk?: string
  data?: string
}
export interface Snapshot<T> {
  at: number
  value: T
}
function size(text: string) {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)!
    bytes += code <= 127 ? 1 : code <= 2047 ? 2 : code <= 65535 ? 3 : 4
    if (bytes > itemLimit) break
  }
  return bytes
}
function erase(path: string) {
  try {
    wx.removeStorageSync(path)
    if (!wx.getStorageSync(path)) return true
  } catch {
    // 微信部分儲存故障仍可清空該值。
  }
  try {
    wx.setStorageSync(path, '')
    return !wx.getStorageSync(path)
  } catch {
    return false
  }
}
function canPersist() {
  try {
    return wx.getAccountInfoSync().miniProgram.appId === appId
  } catch {
    return false
  }
}
function hasSpace(bytes: number) {
  try {
    const { currentSize, limitSize } = wx.getStorageInfoSync()
    return limitSize - currentSize >= 1024 + Math.ceil(bytes / 1024)
  } catch {
    return false
  }
}

export function createShelf() {
  const entries = new Map<string, Slot>()
  let disk = localReadOptions.persistNews && canPersist()
  function remove(path: string) {
    if (erase(path)) return
    // 連清空單筆也做不到時，在獨立鍵留下隔離記號。下次啟動先清理，絕不信任殘留的副本。
    disk = false
    quarantineIfUnavailable()
  }
  function quarantineIfUnavailable() {
    // 未能取得磁碟目錄或隨版關閉落盤時，記憶體看不見舊檔，仍須記下已確認的撤稿。
    if (disk || !canPersist()) return
    try {
      wx.setStorageSync(blockedKey, 1)
    } catch {
      // 裝置全面拒寫時只能保證本次使用已失效。
    }
  }
  function drop(key: string) {
    const old = entries.get(key)
    entries.delete(key)
    if (old?.disk) remove(old.disk)
  }
  function prune() {
    let bytes = 0,
      articles = 0,
      lists = 0
    for (const row of [...entries.values()].reverse()) {
      if (
        !retained(row.at) ||
        bytes + row.bytes > bytesLimit ||
        (row.key.startsWith('a') ? ++articles > 30 : ++lists > 5)
      ) {
        drop(row.key)
      } else bytes += row.bytes
    }
  }
  // 檔名只包含公告 ID 或公開游標。從檔名恢復目錄，按需讀單篇，避免啟動時反序列化所有正文。
  if (disk) {
    try {
      const files: Slot[] = []
      const paths = wx.getStorageInfoSync().keys.filter((path) => path.startsWith(prefix))
      if (paths.includes(blockedKey)) {
        const clean = paths.filter((path) => path !== blockedKey).every(erase)
        disk = clean && erase(blockedKey)
        paths.length = 0
      }
      for (const path of paths) {
        const match = /^(a\d{19}|p(?:\d{1,13}-\d{19})?)\.(\d{1,15})\.(\d{1,6})$/.exec(
          path.slice(prefix.length),
        )
        if (!match || Number(match[3]) > itemLimit) {
          remove(path)
          continue
        }
        files.push({ key: match[1], at: Number(match[2]), bytes: Number(match[3]), disk: path })
      }
      for (const row of files.sort((a, b) => a.at - b.at)) {
        drop(row.key)
        entries.set(row.key, row)
      }
      prune()
    } catch {
      disk = false
    }
  }
  function get<T>(key: string, decode: (raw: unknown) => T): Snapshot<T> | undefined {
    const row = entries.get(key)
    if (!row) return
    try {
      const data: unknown = row.data ?? (row.disk && wx.getStorageSync(row.disk))
      if (
        !retained(row.at) ||
        typeof data !== 'string' ||
        data.length > itemLimit ||
        size(data) !== row.bytes
      )
        throw Error('副本已失效')
      const record = JSON.parse(data)
      if (record.key !== key || record.at !== row.at) throw Error('副本不匹配')
      const value = decode(record.value)
      entries.delete(key)
      entries.set(key, row)
      return { value, at: row.at }
    } catch {
      drop(key)
      return
    }
  }
  function put<T>(key: string, snapshot: Snapshot<T>) {
    let data: string
    try {
      data = JSON.stringify({ key, ...snapshot })
    } catch {
      drop(key)
      return
    }
    const bytes = size(data)
    if (bytes > itemLimit) {
      drop(key)
      return
    }
    const slot: Slot = { key, at: snapshot.at, bytes, data }
    const old = entries.get(key)
    entries.delete(key)
    entries.set(key, slot)
    prune()
    if (disk && entries.has(key) && !key.startsWith('s') && hasSpace(bytes)) {
      const path = prefix + key + '.' + snapshot.at + '.' + bytes
      try {
        wx.setStorageSync(path, data)
        if (wx.getStorageSync(path) !== data) throw Error('寫入未確認')
        slot.disk = path
      } catch {
        disk = false
        remove(path)
      }
    }
    if (old?.disk && old.disk !== slot.disk) remove(old.disk)
  }
  function clearPages(startsWith = '', except?: string) {
    for (const key of entries.keys())
      if (!key.startsWith('a') && key !== except && key.startsWith(startsWith)) drop(key)
  }
  return {
    get,
    put,
    drop,
    keys: () => [...entries.keys()],
    clearPages,
    quarantineIfUnavailable,
    clear: () => {
      for (const key of entries.keys()) drop(key)
    },
  }
}
