import {
  announcementRevision,
  announcementWithdrawn,
  subscribeAnnouncementWithdrawals,
  subscribeAnnouncementCatalog,
  type AnnouncementSummary,
  decodeArticle,
  decodeList,
  getAnnouncement,
  listAnnouncements,
  NewsReadError,
  type AnnouncementCursor,
  type AnnouncementDetail,
} from '../runtime/game-announcements-service'
import { isRecent, localReadOptions, storageAdapter } from '../runtime/foreground'
import { createShelf, type Snapshot } from './shelf'
import { freshAt } from './time'

export type NewsList = Awaited<ReturnType<typeof listAnnouncements>>
export type Display<T> = Snapshot<T> & { hint: string }
type RequestState = { force: boolean; job: Promise<Display<unknown>> }

export function unavailable(error: unknown): error is NewsReadError {
  return error instanceof NewsReadError && (error.reason === 'missing' || error.reason === 'denied')
}
export function isOffline() {
  if (typeof wx.getNetworkType !== 'function') return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    const finish = (offline: boolean) => {
      clearTimeout(timer)
      resolve(offline)
    }
    const timer = setTimeout(() => finish(false), 1200)
    try {
      wx.getNetworkType({
        success: (res) => finish(res.networkType === 'none'),
        fail: () => finish(false),
      })
    } catch {
      finish(false)
    }
  })
}
export function hint(at: number) {
  const local = new Date(at)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (
    '上次更新 ' +
    (local.getMonth() + 1) +
    '/' +
    local.getDate() +
    ' ' +
    pad(local.getHours()) +
    ':' +
    pad(local.getMinutes())
  )
}

type Listener = (id: string) => void
const readers = new WeakMap<
  object,
  {
    storage: unknown
    stop: () => void
    reader: ReturnType<typeof createReader>
    listeners: Set<Listener>
  }
>()
export function announcements() {
  const runtime = wx
  const storage = storageAdapter()
  const previous = readers.get(runtime)
  if (previous && previous.storage === storage) return previous.reader
  // 同一個微信實例可更換本機資料區。新區不沿用先前的記憶體清單、重試冷卻和未完成請求。
  const listeners = previous?.listeners ?? new Set<Listener>()
  const active = (): boolean =>
    typeof wx !== 'undefined' &&
    runtime === wx &&
    readers.get(runtime)?.reader === reader &&
    storageAdapter() === storage
  const reader = createReader(
    active,
    listeners,
    previous ? Math.max(previous.reader.listEpoch, previous.reader.articleEpoch) + 1 : 0,
  )
  previous?.stop()
  const stopWithdrawals = subscribeAnnouncementWithdrawals(reader.withdraw)
  const stopCatalog = subscribeAnnouncementCatalog(reader.reconcile)
  const stop = () => {
    stopWithdrawals()
    stopCatalog()
  }
  readers.set(runtime, { storage, reader, listeners, stop })
  return reader
}

function createReader(active: () => boolean, listeners: Set<Listener>, epoch: number) {
  const shelf = createShelf()
  const pending = new Map<string, RequestState>()
  const failed = new Map<string, number>()
  let listEpoch = epoch
  let articleEpoch = epoch
  function resetLists() {
    listEpoch++
    shelf.clearPages()
    for (const key of pending.keys()) if (!key.startsWith('a')) pending.delete(key)
    for (const key of failed.keys()) if (!key.startsWith('a')) failed.delete(key)
  }
  function dropArticle(id: string) {
    articleEpoch++
    for (const notify of listeners) notify(id)
    const key = 'a' + id
    shelf.drop(key)
    pending.delete(key)
    failed.delete(key)
  }
  function invalidate(id: string, error: NewsReadError) {
    if (!active()) return
    shelf.quarantineIfUnavailable()
    if (error.reason === 'denied') {
      pending.clear()
      failed.clear()
      shelf.clear()
      articleEpoch++
      for (const listener of listeners) listener('')
    } else if (id) dropArticle(id)
    resetLists()
  }
  function withdraw(ids: string[]) {
    if (!active() || !ids.length) return
    shelf.quarantineIfUnavailable()
    shelf.clearPages()
    listEpoch++
    for (const id of ids) dropArticle(id)
  }
  function reconcile(rows: AnnouncementSummary[]) {
    if (!active()) return
    const current = new Map(rows.map((item) => [item.id, item.contentRevision]))
    const changed = new Set<string>()
    // 目錄覆蓋所有公開公告，搜尋結果只含命中項。核對限量副本時只解碼摘要，
    // 不改動本輪仍在途的正文及列表請求，也不替同版舊稿延長效期。
    for (const key of shelf.keys()) {
      const article = key.startsWith('a')
      const page = shelf.get(key, (raw) =>
        decodeList(article ? { items: [raw], nextCursor: null } : raw),
      )
      if (!page) continue
      for (const item of page.value.items) {
        const revision = current.get(item.id)
        if (revision && revision !== item.contentRevision) {
          changed.add(item.id)
          shelf.drop(key)
          failed.delete(key)
        }
      }
    }
    if (changed.size) listEpoch++
    for (const id of changed) for (const notify of listeners) notify(id)
  }
  function obsolete(item: { id: string; contentRevision?: string }) {
    const revision = announcementRevision(item.id)
    return announcementWithdrawn(item.id) || (!!revision && revision !== item.contentRevision)
  }
  function outdated(value: NewsList | AnnouncementDetail) {
    return 'items' in value ? value.items.some(obsolete) : obsolete(value)
  }
  function read<T extends NewsList | AnnouncementDetail>(
    key: string,
    decode: (raw: unknown) => T,
    fetch: () => Promise<T>,
    force: boolean,
    preview: ((old: Display<T>) => void) | undefined,
    accept: (value: T, started: number, old?: T) => void,
  ) {
    if (!active()) return Promise.reject(new Error('公告請求已失效'))
    const running = pending.get(key)
    if (running && (!force || running.force)) return running.job as Promise<Display<T>>
    let cached = shelf.get(key, decode)
    if (cached) {
      const old = cached.value
      if (outdated(old)) {
        if ('items' in old) shelf.drop(key)
        else dropArticle(old.id)
        cached = undefined
      }
    }
    const usable = cached && !force && freshAt(cached.at)
    if (!force && cached && !usable) preview?.({ ...cached, hint: hint(cached.at) + ' · 更新中' })
    const started = Date.now()
    const state: RequestState = { force, job: run() }
    pending.set(key, state)
    return state.job as Promise<Display<T>>
    async function run(): Promise<Display<T>> {
      // 先註冊共用請求，再開始讀取。比對同一鍵的代次，防止舊回包復活。
      await Promise.resolve()
      const ensureCurrent = () => {
        if (!active() || pending.get(key) !== state) throw Error('公告請求已失效')
      }
      try {
        ensureCurrent()
        if (cached && !force) {
          const offline = await isOffline()
          ensureCurrent()
          if (outdated(cached.value)) throw Error('公告已更新')
          if (offline) return { ...cached, hint: hint(cached.at) + ' · 離線閱讀' }
          if (usable && freshAt(cached.at)) return { ...cached, hint: '' }
        }
        const failure = failed.get(key)
        if (!force && failure !== undefined && isRecent(failure, 30_000))
          throw Error('暫時無法更新')
        const value = await fetch()
        ensureCurrent()
        failed.delete(key)
        if (
          'items' in value
            ? value.items.some((item) => announcementWithdrawn(item.id))
            : announcementWithdrawn(value.id)
        )
          throw new NewsReadError('missing')
        if (value.staleAt !== undefined) {
          if (force) throw new NewsReadError('unavailable')
          return { value, at: value.staleAt, hint: hint(value.staleAt) + ' · 暫時顯示上一版' }
        }
        const at = Math.min(started, value.checkedAt ?? started)
        accept(value, at, cached?.value)
        const result = { value, at }
        shelf.put(key, result)
        return { ...result, hint: '' }
      } catch (error) {
        if (active() && key.startsWith('a') && announcementWithdrawn(key.slice(1)))
          throw new NewsReadError('missing')
        ensureCurrent()
        if (unavailable(error)) {
          invalidate(key.startsWith('a') ? key.slice(1) : '', error)
        } else {
          if (!failed.has(key) || force || !isRecent(failed.get(key)!, 30_000)) {
            failed.set(key, Date.now())
            if (failed.size > 40) failed.delete(failed.keys().next().value!)
          }
          if (cached && preview && (await isOffline())) {
            if (outdated(cached.value)) throw error
            ensureCurrent()
            return { ...cached, hint: hint(cached.at) + ' · 離線閱讀' }
          }
        }
        throw error
      } finally {
        if (pending.get(key) === state) pending.delete(key)
      }
    }
  }
  return {
    isCurrent: active,
    withdraw,
    reconcile,
    invalidate,
    watch(listener: (id: string) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get listEpoch() {
      return listEpoch
    },
    get articleEpoch() {
      return articleEpoch
    },
    list(
      keyword: string,
      cursor: AnnouncementCursor | null,
      force = false,
      preview?: (old: Display<NewsList>) => void,
    ) {
      const normalized = keyword.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
      const key = normalized
        ? 's' + JSON.stringify([normalized, cursor?.publishedAt, cursor?.id])
        : cursor
          ? 'p' + cursor.publishedAt + '-' + cursor.id
          : 'p'
      return read(
        key,
        decodeList,
        () => listAnnouncements(keyword, cursor, force),
        force,
        preview,
        (page, started) => {
          if (!cursor) {
            // 首頁更新使同一查詢的舊分頁失效。搜尋不得清除非搜尋的第一頁。
            const prefix = normalized ? 's' + JSON.stringify([normalized]).slice(0, -1) + ',' : 'p'
            shelf.clearPages(prefix, key)
            for (const other of pending.keys())
              if (other !== key && other.startsWith(prefix)) pending.delete(other)
          }
          for (const item of page.items) {
            const article = shelf.get('a' + item.id, (raw) => decodeArticle(item.id, raw))
            if (!article || article.at > started) continue
            const current = article.value
            if (
              current.title !== item.title ||
              current.publishedAt !== item.publishedAt ||
              current.updatedAt !== item.updatedAt ||
              (item.contentRevision && item.contentRevision !== current.contentRevision)
            ) {
              dropArticle(item.id)
            } else if (
              localReadOptions.useContentRevision &&
              item.contentRevision &&
              !freshAt(article.at, started)
            ) {
              // 僅剛從雲端取得的同版公開摘要可以核實舊正文，本機翻頁不續期。
              shelf.put('a' + item.id, { at: started, value: current })
            }
          }
        },
      )
    },
    detail(
      id: string,
      force = false,
      preview?: (old: Display<AnnouncementDetail>) => void,
      exporting = false,
    ) {
      if (announcementWithdrawn(id)) {
        const error = new NewsReadError('missing')
        invalidate(id, error)
        return Promise.reject(error)
      }
      return read(
        'a' + id,
        (raw) => decodeArticle(id, raw),
        () => getAnnouncement(id, force),
        force,
        preview,
        (article, _started, old) => {
          if (
            (force && !exporting) ||
            (old &&
              (old.title !== article.title ||
                old.publishedAt !== article.publishedAt ||
                old.updatedAt !== article.updatedAt ||
                old.contentRevision !== article.contentRevision))
          )
            resetLists()
        },
      )
    },
  }
}
