import {
  applyOwnershipDelta,
  regularIds,
  rosterIds,
  changeOwned,
  validRecord,
  type OwnershipRecord,
} from '../domain/ownership'
import { paidIds } from './paid-store'
import { requestOwnership } from './fleet-config-service'

const cacheKey = 'fleet-ownership-v1'
interface Patch {
  add: string[]
  remove: string[]
  seen: string[]
}
interface Cache {
  base: OwnershipRecord
  pending: Patch[]
}
const validList = (ids: unknown): ids is string[] =>
  Array.isArray(ids) && ids.every((id) => rosterIds.has(id))
function readCache(): Cache | undefined {
  try {
    const cache = wx.getStorageSync(cacheKey) as Cache
    if (
      validRecord(cache?.base) &&
      Array.isArray(cache.pending) &&
      cache.pending.every((p) => validList(p.add) && validList(p.remove) && validList(p.seen))
    )
      return cache
  } catch {
    /* 無可用快取時等待雲端確認 */
  }
}
function project({ base, pending }: Cache) {
  const omitted = new Set(base.regularExcluded)
  let owned = applyOwnershipDelta(
    base.owned,
    [],
    [...regularIds].filter((id) => !omitted.has(id)),
  )
  const known = new Set(base.known)
  for (const patch of pending) {
    owned = applyOwnershipDelta(owned, patch.remove, patch.add)
    patch.seen.filter((id) => paidIds.has(id)).forEach((id) => known.add(id))
  }
  return { key: base.key, version: base.version, owned, known: [...known] }
}
export function createOwnership(request = requestOwnership) {
  let cache = readCache()
  let syncing: Promise<void> | undefined
  let syncState: 'loading' | 'synced' | 'saving' | 'saved' | 'retry' | 'merged' = 'loading'
  let savedTime = ''
  function statusText() {
    switch (syncState) {
      case 'loading':
        return cache?.pending.length ? '儲存中…' : '同步中…'
      case 'saving':
        return '儲存中…'
      case 'saved':
        return '已自動儲存 ' + savedTime
      case 'merged':
        return '已合併並儲存 ' + savedTime + '，請核對'
      case 'synced':
        return '自動儲存 · 已同步'
      case 'retry':
        if (!cache) return '讀取失敗，點此重試'
        if (!cache.pending.length) return '本機快取，點此重試'
        return storageFailed ? '尚未儲存，點此重試' : '尚未同步，點此重試'
    }
  }
  let storageFailed = false
  const persist = () => {
    try {
      wx.setStorageSync(cacheKey, cache)
      storageFailed = false
    } catch {
      storageFailed = true
    }
  }
  const snapshot = () => {
    const data = cache && project(cache)
    const owned = data?.owned ?? []
    const selected = new Set(owned)
    const excluded = [...rosterIds].filter((id) => !selected.has(id))
    return {
      ready: !!data,
      owned,
      excluded,
      missing: data ? excluded : [],
      fresh: data ? [...paidIds].filter((id) => !data.known.includes(id)) : [],
      syncState,
      status: statusText(),
      key: data?.key,
    }
  }
  // 只重播尚未確認的差異。請求在途時新增的操作留給下一次寫入。
  async function sync(read: boolean) {
    let merged = false
    let wrote = false
    try {
      if (read) {
        const base = await request()
        cache = { base, pending: cache?.base.key === base.key ? cache.pending : [] }
        persist()
      }
      let retries = 0
      while (cache?.pending.length) {
        const batch = cache.pending.length
        try {
          const view = project(cache)
          const selected = new Set(view.owned)
          const base = await request({
            ...view,
            owned: view.owned.filter((id) => paidIds.has(id)),
            regularExcluded: [...regularIds].filter((id) => !selected.has(id)),
          })
          wrote = true
          cache = { base, pending: cache.pending.slice(batch) }
          persist()
        } catch (error) {
          if ((error as { code?: string })?.code !== 'conflict' || retries++ >= 2) throw error
          const base = await request()
          if (base.key !== cache.base.key) throw error
          cache.base = base
          merged = true
          persist()
        }
      }
      if (wrote) {
        // 僅記錄本次寫入獲得雲端確認的本機時間。重新讀取不冒充一次儲存。
        const now = new Date()
        savedTime = [now.getHours(), now.getMinutes()]
          .map((n) => String(n).padStart(2, '0'))
          .join(':')
        syncState = merged ? 'merged' : 'saved'
      } else syncState = 'synced'
    } catch {
      syncState = 'retry'
    }
  }
  function run(read: boolean) {
    if (!syncing) {
      syncState = read ? 'loading' : 'saving'
      syncing = sync(read).finally(() => {
        syncing = undefined
      })
    }
    return syncing
  }
  function replace(owned: string[], seen: string[] = []) {
    if (!cache) return Promise.resolve()
    const current = project(cache)
    const prior = new Set(current.owned),
      next = new Set(owned)
    const add = owned.filter((id) => !prior.has(id))
    const remove = current.owned.filter((id) => !next.has(id))
    if (!add.length && !remove.length && !seen.length) return Promise.resolve()
    cache.pending.push({
      add,
      remove,
      seen: [...new Set([...seen, ...add].filter((id) => paidIds.has(id)))],
    })
    persist()
    return run(false)
  }
  return {
    refresh: () => run(true),
    snapshot,
    replace,
    edit: (ids: string[], on: boolean) => replace(changeOwned(snapshot().owned, ids, on)),
  }
}
export const ownership = createOwnership()
