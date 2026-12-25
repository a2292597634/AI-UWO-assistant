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

import { localReadOptions, foreground, inVisit, type Visit } from './foreground'

const cacheKey = 'fleet-ownership-v1'
interface Patch {
  add: string[]
  remove: string[]
  seen: string[]
}
interface Cache {
  base: OwnershipRecord
  pending: Patch[]
  sending?: number
}
const validList = (ids: unknown): ids is string[] =>
  Array.isArray(ids) && ids.every((id) => rosterIds.has(id))
class UnreadableOwnership extends Error {}
function sameMembers(a: readonly string[], b: readonly string[]) {
  if (a.length !== b.length) return false
  const ids = new Set(a)
  return b.every((id) => ids.has(id))
}
const compatible = (base: OwnershipRecord) =>
  validRecord(base) &&
  Object.keys(base).every((k) =>
    ['key', 'version', 'owned', 'known', 'regularExcluded'].includes(k),
  )
function readCache(path: string): Cache | undefined {
  if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') return
  let value: Cache | undefined
  try {
    value = wx.getStorageSync(path)
  } catch {
    throw new UnreadableOwnership()
  }
  if (!value) return
  if (
    Object.keys(value).every((k) => ['base', 'pending', 'sending'].includes(k)) &&
    compatible(value.base) &&
    Array.isArray(value.pending) &&
    (value.sending === undefined ||
      (Number.isSafeInteger(value.sending) &&
        value.sending > 0 &&
        value.sending <= value.pending.length)) &&
    value.pending.every(
      (p) =>
        p &&
        Object.keys(p).every((k) => ['add', 'remove', 'seen'].includes(k)) &&
        validList(p.add) &&
        validList(p.remove) &&
        validList(p.seen),
    )
  )
    return value
  // 不以空記錄覆蓋可能來自新版的資料。
  throw new UnreadableOwnership()
}

// 1.1.42 仍會自動送出舊鍵的 pending。只讀取舊名單，不把手動版的草稿放回舊鍵。
function journal(owner: string) {
  const path = 'fleet-ownership-manual-v2:' + owner
  const saved = readCache(path) ?? readCache(cacheKey + ':' + owner)
  if (saved) {
    if (saved.base.key !== owner) throw new UnreadableOwnership()
    return { path, saved }
  }
  const legacy = readCache(cacheKey)
  return { path, saved: legacy?.base.key === owner ? legacy : undefined }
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
// 只比較實際涉及的人物，不能重新套用點擊提督時的「整組勾選」。
function reconcilePending(previous: Cache, base: OwnershipRecord, fromDisk: boolean) {
  const patches = previous.pending
  if (!patches.length) return { cache: { base, pending: [] } }
  if (base.key !== previous.base.key || base.version < previous.base.version)
    throw new UnreadableOwnership()
  const actual = project({ base, pending: [] })
  const old = project({ base: previous.base, pending: [] })
  const target = project(previous)
  const desired = new Set(target.owned)
  const before = new Set(old.owned)
  const current = new Set(actual.owned)
  const touched = new Set(patches.flatMap((p) => [...p.add, ...p.remove]))
  const count = previous.sending ?? 0
  let pending = patches
  if (count && base.version > previous.base.version) {
    const prefix = project({ base, pending: patches.slice(0, count) })
    if (prefix.owned.join() === actual.owned.join() && prefix.known.length === actual.known.length)
      pending = patches.slice(count)
  }
  const merged = { base, pending }
  const combined = project(merged)
  if (
    combined.owned.join() === actual.owned.join() &&
    combined.known.length === actual.known.length &&
    [...touched].every((id) => desired.has(id) === current.has(id))
  )
    return { cache: { base, pending: [] } }
  const after = new Set(combined.owned)
  const blocked = [...touched].filter((id) => desired.has(id) !== after.has(id))
  const collateral = [...rosterIds].filter(
    (id) => !touched.has(id) && current.has(id) !== after.has(id),
  )
  const repeated = [...touched].filter(
    (id) => before.has(id) !== current.has(id) && desired.has(id) !== current.has(id),
  )
  // 回應不明期間版本已前進，無法辨認是否已受理再被別台變更，必須人工核對。
  // 舊版磁碟待辦無送出標記。跨過多個版本時可能早已被受理又遭改回，不猜測重播。
  const uncertain =
    (count > 0 && pending === patches && base.version > previous.base.version) ||
    (fromDisk && !count && touched.size > 0 && base.version > previous.base.version + 1)
  if (uncertain || blocked.length || collateral.length || repeated.length) {
    const ids = [...new Set([...blocked, ...collateral, ...repeated, ...touched])]
    return { cache: previous, review: { ids, cloud: base, canApply: !blocked.length } }
  }
  return { cache: merged }
}

export function createOwnership(request = requestOwnership) {
  let cache: Cache | undefined
  const kept = new Map<string, Cache>()
  let review: { ids: string[]; cloud: OwnershipRecord; canApply: boolean } | undefined
  let path = cacheKey
  let visit: Visit | undefined
  let editSerial = 0
  let syncing: { visit: Visit; job: Promise<void> } | undefined
  let unsupported = false
  const active = () => !!visit && inVisit(visit)
  const reusable = () => localReadOptions.ownership && verified()
  const verified = () => {
    if (!active() || review || !cache) return false
    // 微信可在頁面間更換或清理儲存。記憶體與已保存的歸屬、版本及待辦必須一致。
    if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function' || storageFailed)
      return true
    try {
      const saved = readCache(path)
      if (
        saved &&
        saved.base.key === cache.base.key &&
        saved.base.version === cache.base.version &&
        JSON.stringify(saved.pending) === JSON.stringify(cache.pending) &&
        saved.sending === cache.sending
      )
        return true
    } catch {
      // 不能讀取舊記錄時不可用空資料覆寫它，下一次核對會提示重試。
    }
    visit = undefined
    syncState = 'loading'
    return false
  }
  let syncState: 'loading' | 'synced' | 'saving' | 'saved' | 'retry' | 'merged' | 'conflict' =
    'loading'
  let savedTime = ''
  function statusText() {
    if (storageFailed && active() && !review) return '本機儲存失敗'
    if (
      active() &&
      cache?.pending.length &&
      syncState !== 'saving' &&
      syncState !== 'conflict' &&
      syncState !== 'loading'
    ) {
      return cache.sending ? '雲端結果待核對' : '已存本機 · 尚未同步'
    }
    switch (syncState) {
      case 'loading':
        return '核對中…'
      case 'saving':
        return '儲存中…'
      case 'saved':
        return '已同步至雲端 ' + savedTime
      case 'merged':
        return '已合併並儲存 ' + savedTime + '，請核對'
      case 'synced':
        return cache?.base.version === 0 ? '本機預設名單' : '已同步至雲端'
      case 'conflict':
        return storageFailed ? '本機未能儲存，點此再核對' : '其他裝置已更新，點此核對'
      case 'retry':
        if (unsupported) return '名單需核對，請更新後重試'
        if (!cache || !active()) return '讀取失敗，點此重試'
        if (!cache.pending.length) return '本機快取，點此重試'
        return storageFailed ? '尚未儲存，點此重試' : '尚未同步，點此重試'
    }
  }
  let storageFailed = false
  const persist = () => {
    try {
      if (!cache) return
      kept.set(cache.base.key, cache)
      wx.setStorageSync(path, cache)
      if (
        typeof wx.getStorageSync === 'function' &&
        JSON.stringify(readCache(path)) !== JSON.stringify(cache)
      )
        throw new Error('本機儲存未確認')
      // 寫入成功後以磁碟為準，避免同帳號在別頁的修改被舊記憶體蓋掉。
      kept.delete(cache.base.key)
      storageFailed = false
    } catch {
      storageFailed = true
    }
  }
  const snapshot = () => {
    const data = cache && active() ? project(cache) : undefined
    const owned = data?.owned ?? []
    const selected = new Set(owned)
    const excluded = [...rosterIds].filter((id) => !selected.has(id))
    return {
      ready: !!data,
      editSerial,
      dirty: !!data && !!cache?.pending.length,
      localFailure: !!data && storageFailed,
      localOnly: data?.version === 0,
      needsCheck: !!data && !!cache?.sending,
      saving: syncState === 'saving' || syncState === 'loading',
      unsaved: storageFailed && !!data && !!cache?.pending.length,
      owned,
      excluded,
      missing: data ? excluded : [],
      fresh: data ? [...paidIds].filter((id) => !data.known.includes(id)) : [],
      syncState,
      status: statusText(),
      key: data?.key,
      version: data?.version,
    }
  }
  function receive(base: OwnershipRecord, previous?: Cache, fromDisk = false) {
    if (previous?.base.version === 0 && base.version === 0) base = previous.base
    const result = previous
      ? reconcilePending(previous, base, fromDisk)
      : { cache: { base, pending: [] } }
    cache = result.cache
    review = result.review
    if (review) {
      syncState = 'conflict'
      return false
    }
    compact()
    persist()
    return true
  }
  // 已送出但未確認的前綴必須原樣保留，其後的修改只保留相對差異。
  function compact() {
    if (!cache) return
    const prefix = cache.pending.slice(0, cache.sending ?? 0)
    const before = project({ base: cache.base, pending: prefix })
    const after = project(cache)
    const prior = new Set(before.owned)
    const next = new Set(after.owned)
    const known = new Set(before.known)
    const add = after.owned.filter((id) => !prior.has(id))
    const remove = before.owned.filter((id) => !next.has(id))
    const seen = after.known.filter((id) => !known.has(id))
    cache.pending =
      add.length || remove.length || seen.length ? [...prefix, { add, remove, seen }] : prefix
  }

  async function sync(read: boolean | 'load', session: Visit, resume?: OwnershipRecord) {
    const startEdit = editSerial
    let merged = false
    let wrote = false
    try {
      if (read) {
        const base = resume ? await request(undefined, resume) : await request()
        if (!inVisit(session)) return
        if (!compatible(base)) throw new UnreadableOwnership()
        if (read === 'load') {
          if (!cache || base.key !== cache.base.key || !verified()) {
            visit = undefined
            syncState = 'retry'
            return
          }
          if (base.version < cache.base.version || startEdit !== editSerial || !base.version) {
            syncState = base.version < cache.base.version ? 'retry' : 'synced'
            return
          }
          const original = cache
          cache = { base, pending: [] }
          persist()
          if (storageFailed) {
            cache = original
            kept.set(original.base.key, original)
            syncState = 'retry'
            return
          }
          unsupported = false
          syncState = 'synced'
          return
        }
        const local = journal(base.key)
        path = local.path
        const previous = kept.get(base.key) ?? local.saved
        visit = session
        unsupported = false
        if (!receive(base, previous, previous === local.saved)) return
      }
      let retries = 0
      while (!read && cache?.pending.length) {
        const batch = cache.pending.length
        try {
          cache.sending = batch
          persist()
          if (storageFailed) {
            delete cache.sending
            throw new Error('無法保存送出狀態')
          }
          const view = project(cache)
          const selected = new Set(view.owned)
          const sent = {
            ...view,
            owned: view.owned.filter((id) => paidIds.has(id)),
            regularExcluded: [...regularIds].filter((id) => !selected.has(id)),
          }
          const base = await request(sent)
          if (!inVisit(session) || !verified()) return
          // 版本推進不代表本批勾選完整寫入。用送出當下的集合比對，不能把途中新增的修改一起清掉。
          if (
            !compatible(base) ||
            base.key !== cache.base.key ||
            base.version !== cache.base.version + 1 ||
            !sameMembers(base.known, sent.known) ||
            !sameMembers(base.owned, sent.owned) ||
            !sameMembers(base.regularExcluded ?? [], sent.regularExcluded) ||
            (base.regularExcluded === undefined && !!cache.base.regularExcluded?.length)
          )
            throw new UnreadableOwnership()
          wrote = true
          cache = { base, pending: cache.pending.slice(batch) }
          compact()
          persist()
          break
        } catch (error) {
          if (!inVisit(session) || !verified()) return
          if ((error as { code?: string })?.code !== 'conflict') throw error
          delete cache.sending
          persist()
          if (retries++ >= 1) throw error
          const base = await request()
          if (!inVisit(session) || !verified()) return
          if (!compatible(base) || base.key !== cache.base.key) throw new UnreadableOwnership()
          if (!receive(base, cache)) return
          if (startEdit !== editSerial) break
          merged = true
        }
      }
      if (wrote) {
        // 只在完整回執通過核對後顯示儲存時間。
        const now = new Date()
        savedTime = [now.getHours(), now.getMinutes()]
          .map((n) => String(n).padStart(2, '0'))
          .join(':')
        syncState = merged ? 'merged' : 'saved'
      } else syncState = 'synced'
    } catch (error) {
      if (!inVisit(session)) return
      const code = (error as { code?: string })?.code
      unsupported = error instanceof UnreadableOwnership || code === 'invalid-state'
      if (unsupported || code === 'unauthenticated' || code === 'forbidden') {
        visit = undefined
      }
      if (review && active()) {
        syncState = 'conflict'
        return
      }
      syncState = 'retry'
    }
  }
  function run(read: boolean | 'load', resume?: OwnershipRecord): Promise<void> {
    const session = foreground()
    if (!session.visible) return Promise.resolve()
    if (syncing?.visit === session) return syncing.job
    syncState = read ? 'loading' : 'saving'
    const job: Promise<void> = sync(read, session, resume).finally(() => {
      if (syncing?.job !== job) return
      syncing = undefined
    })
    syncing = { visit: session, job }
    return job
  }
  function replace(owned: string[], seen: string[] = []) {
    if (!verified() || !cache) return Promise.resolve()
    const current = project(cache)
    const prior = new Set(current.owned),
      next = new Set(owned)
    const add = owned.filter((id) => !prior.has(id))
    const remove = current.owned.filter((id) => !next.has(id))
    if (!add.length && !remove.length && !seen.length) return Promise.resolve()
    editSerial++
    cache.pending.push({
      add,
      remove,
      seen: [...new Set([...seen, ...add].filter((id) => paidIds.has(id)))],
    })
    compact()
    persist()
    if (!syncing && !cache.pending.length) syncState = 'synced'
    return Promise.resolve()
  }
  function resolve(choice: 'cloud' | 'local') {
    if (!review || !cache || !active() || syncing || (choice === 'local' && !review.canApply))
      return Promise.resolve()
    const original = cache
    cache = { base: review.cloud, pending: choice === 'cloud' ? [] : cache.pending }
    persist()
    if (storageFailed) {
      // 未能更新磁碟上的待辦就不能宣稱衝突已解決，否則重開時會再次套用舊勾選。
      cache = original
      kept.set(original.base.key, original)
      return Promise.resolve()
    }
    review = undefined
    syncState = 'synced'
    if (choice === 'cloud') return Promise.resolve()
    return save()
  }
  function save() {
    if (syncing?.visit === foreground()) return syncing.job
    if (!verified() || !cache?.pending.length) return Promise.resolve()
    return run(!!cache.sending)
  }
  return {
    save,
    loadCloud() {
      if (!verified() || syncing || storageFailed || cache?.sending) return Promise.resolve()
      return run('load')
    },
    retryLocal() {
      if (storageFailed && active() && !syncing && !review) persist()
    },
    conflict: () => (active() ? review : undefined),
    resolve,
    reusable,
    verified,
    refresh: (force = false) => {
      if (syncing?.visit === foreground()) return syncing.job
      if (!force && reusable() && !cache?.sending && !storageFailed) return Promise.resolve()
      if (
        !force &&
        !active() &&
        cache?.pending.length &&
        !cache.sending &&
        !review &&
        !storageFailed
      ) {
        try {
          if (JSON.stringify(readCache(path)) === JSON.stringify(cache))
            return run(true, cache.base)
        } catch {
          // 無法核對本機原件時，正常核身並讀取雲端版本。
        }
      }
      return run(true)
    },
    snapshot,
    replace,
    edit: (ids: string[], on: boolean) => replace(changeOwned(snapshot().owned, ids, on)),
  }
}
export const ownership = createOwnership()
