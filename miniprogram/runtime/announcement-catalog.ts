import { isRecent, storageAdapter } from './foreground'
import type { AnnouncementSummary } from './game-announcements-service'

type Row = AnnouncementSummary & { contentRevision: string }
type Index = { version: string; items: Row[]; search?: Map<string, string> }
type Head = {
  current: string
  previous: string | null
  previousAt?: number
  at: number
  withdrawn: string[]
}
type Snapshot = { head: Head; index: Index; at: number; staleAt?: number }
type Session = {
  catalogs: Set<(rows: AnnouncementSummary[]) => void>
  removed: Set<string>
  listeners: Set<(ids: string[]) => void>
  highest: number
  storage: unknown
  last?: Snapshot
  epoch: number
  pending?: Promise<Snapshot>
}
type FetchFile = (path: string) => Promise<unknown>
const sessions = new WeakMap<object, Session>()
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const validId = (v: unknown): v is string => typeof v === 'string' && /^\d{19}$/.test(v)
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
function head(value: unknown): Head {
  if (
    !record(value) ||
    value.schema !== 1 ||
    !hash(value.current) ||
    !(value.previous === null || hash(value.previous)) ||
    !Array.isArray(value.withdrawn) ||
    !value.withdrawn.every(validId) ||
    typeof value.at !== 'number' ||
    !Number.isSafeInteger(value.at) ||
    value.at <= 0
  )
    throw Error('公告版本無效')
  return {
    previousAt:
      typeof value.previousAt === 'number' && Number.isSafeInteger(value.previousAt)
        ? value.previousAt
        : undefined,
    current: value.current,
    previous: value.previous,
    at: value.at,
    withdrawn: value.withdrawn,
  }
}
function session() {
  const storage = storageAdapter()
  let state = sessions.get(wx)
  if (!state || state.storage !== storage) {
    state = {
      storage,
      epoch: 0,
      highest: 0,
      listeners: new Set(),
      catalogs: new Set(),
      removed: new Set(),
    }
    sessions.set(wx, state)
  }
  return state
}
function uniqueRows(raw: unknown, version: string, valid: (v: unknown) => boolean) {
  if (!record(raw) || raw.version !== version || !Array.isArray(raw.items))
    throw Error('公告索引無效')
  const seen = new Set<string>()
  for (const item of raw.items) {
    if (!record(item) || !validId(item.id) || seen.has(item.id) || !valid(item))
      throw Error('公告資料無效')
    seen.add(item.id)
  }
  return raw.items
}
function denied(error: unknown) {
  return record(error) && error.reason === 'denied'
}
async function load(
  fetch: FetchFile,
  state: Session,
  epoch: number,
  strict: boolean,
  at: number,
): Promise<Snapshot> {
  const last = state.last
  let header: Head, staleAt: number | undefined
  try {
    header = head(await fetch('version.json?t=' + at))
    if (header.at < state.highest) throw Error('公告版本回退')
  } catch (error) {
    if (strict || denied(error)) throw error
    header = head(await fetch('version.previous.json?t=' + at))
    staleAt = header.at
  }
  if (session() !== state || epoch !== state.epoch) throw Error('公告請求已失效')
  if (!staleAt) state.highest = header.at
  const removed = state.removed
  const withdrawn = header.withdrawn.filter((id) => !removed.has(id))
  if (withdrawn.length) {
    withdrawn.forEach((id) => removed.add(id))
    state.last = undefined
    for (const notify of state.listeners) notify(withdrawn)
  }
  if (last && last.head.current !== header.current) state.last = undefined
  const index = async (version: string): Promise<Index> => {
    if (last?.index.version === version) return last.index
    const items = uniqueRows(
      await fetch('list-' + version + '.json'),
      version,
      (value) =>
        record(value) &&
        typeof value.title === 'string' &&
        !!value.title.trim() &&
        typeof value.publishedAt === 'number' &&
        Number.isSafeInteger(value.publishedAt) &&
        value.publishedAt > 0 &&
        value.publishedAt < 8_000_000_000_000 &&
        hash(value.contentRevision),
    ) as Row[]
    return { version, items }
  }
  let result: Index
  try {
    result = await index(header.current)
  } catch (error) {
    if (strict || denied(error) || !header.previous) throw error
    result = await index(header.previous)
    staleAt = header.previousAt ?? header.at
  }
  if (removed.size)
    result = { ...result, items: result.items.filter((row) => !removed.has(row.id)) }
  return { head: { ...header, withdrawn: [...removed] }, index: result, at, staleAt }
}
export async function readCatalog(fetch: FetchFile, force: boolean) {
  const state = session()
  if (!force) {
    if (state.pending) return state.pending
    if (state.last && !state.last.staleAt && isRecent(state.last.at, 900000)) return state.last
  }
  const epoch = ++state.epoch
  const job = load(fetch, state, epoch, force, Date.now())
    .then((snapshot) => {
      if (session() !== state || epoch !== state.epoch) throw Error('公告請求已失效')
      const changed =
        state.last?.index.version !== snapshot.index.version || state.last?.staleAt !== undefined
      state.last = snapshot
      if (!snapshot.staleAt && changed)
        for (const notify of state.catalogs) notify(snapshot.index.items)
      return snapshot
    })
    .catch((error) => {
      if (epoch === state.epoch && denied(error)) state.last = undefined
      throw error
    })
    .finally(() => {
      if (state.pending === job) state.pending = undefined
    })
  state.pending = job
  return job
}
export function ensureCurrentCatalog(index: Index) {
  if (session().last?.index !== index) throw Error('公告目錄已更新')
}
export function announcementWithdrawn(id: string) {
  return session().removed.has(id)
}
export function announcementRevision(id: string) {
  const data = session().last
  if (!data || data.staleAt) return
  return data.index.items.find((row) => row.id === id)?.contentRevision
}
export function subscribeAnnouncementWithdrawals(callback: (ids: string[]) => void): () => void {
  const { listeners } = session()
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}
export async function searchCatalog(fetch: FetchFile, index: Index, keyword: string) {
  if (!index.search) {
    const rows = uniqueRows(
      await fetch('search-' + index.version + '.json'),
      index.version,
      (value) => record(value) && typeof value.text === 'string',
    ) as { id: string; text: string }[]
    const mapped = new Map(rows.map((row) => [row.id, row.text]))
    if (index.items.some((row) => !mapped.has(row.id))) throw Error('公告搜尋索引不完整')
    index.search = mapped
  }
  const search = index.search
  return index.items.filter((item) => search.get(item.id)?.includes(keyword))
}

export function subscribeAnnouncementCatalog(
  callback: (rows: AnnouncementSummary[]) => void,
): () => void {
  const { catalogs } = session()
  catalogs.add(callback)
  return () => {
    catalogs.delete(callback)
  }
}

// 制碼確認撤回時，CDN 仍可能回傳上一版。使已在途的頭檔與正文同步失效。
export function captureInvalidation(id: string) {
  const current = session()
  return (missing: boolean) => {
    if (session() !== current) return
    current.epoch++
    current.last = undefined
    current.pending = undefined
    if (missing && !current.removed.has(id)) {
      current.removed.add(id)
      for (const notify of current.listeners) notify([id])
    }
  }
}
