import {
  COUPON_PROFILE_STORAGE_KEY,
  GAME_SERVERS,
  MAX_COUPON_PROFILES,
  MAX_COUPON_USER_NAME_LENGTH,
  type CouponProfile,
  type CouponProfileInput,
  type CouponProfileStore,
  type GameServerId,
} from '../contracts/coupon-redemption'

export interface SyncStorage {
  getStorageInfoSync?(): { keys: string[] }
  getStorageSync(key: string): unknown
  setStorageSync(key: string, value: unknown): void
}

export interface ProfileSnapshot {
  readonly status: 'missing' | 'ready' | 'damaged' | 'unavailable'
  readonly store: CouponProfileStore
  readonly invalidCount: number
  // 只供頁面實例核對，不進入 setData、日誌或任何請求。
  readonly original: string
}

export interface CouponProfileStoreService {
  inspect(): ProfileSnapshot
  recover(snapshot: ProfileSnapshot): CouponProfileStore
  load(): CouponProfileStore
  saveProfile(input: CouponProfileInput): CouponProfileStore
  updateProfile(id: string, input: CouponProfileInput): CouponProfileStore
  deleteProfile(id: string): CouponProfileStore
  setActiveProfile(id: string): CouponProfileStore
}

export class CouponProfileStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CouponProfileStoreError'
  }
}

const validServerIds = new Set<string>(GAME_SERVERS.map(({ id }) => id))

const emptyStore = (): CouponProfileStore => ({ profiles: [], activeProfileId: null })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && [...value.trim()].length <= maxLength

const isValidServerId = (value: unknown): value is GameServerId =>
  typeof value === 'string' && validServerIds.has(value)

const isValidProfile = (value: unknown): value is CouponProfile => {
  if (!isRecord(value)) return false
  return (
    isNonEmptyString(value.id, 100) &&
    isValidServerId(value.gameServerId) &&
    isNonEmptyString(value.userNo, MAX_COUPON_USER_NAME_LENGTH)
  )
}

const snapshotKey = (raw: unknown) => JSON.stringify([typeof raw, raw])

function readValue(storage: SyncStorage, key: string) {
  const raw = storage.getStorageSync(key)
  if (raw !== undefined && raw !== '') return raw
  if (storage.getStorageInfoSync?.().keys.includes(key)) throw new Error('無法讀取本機設定')
  return undefined
}

function parseStore(raw: unknown): ProfileSnapshot {
  if (raw === undefined)
    return { status: 'missing', store: emptyStore(), invalidCount: 0, original: '' }
  const original = snapshotKey(raw)
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      value = null
    }
  }
  if (!isRecord(value) || !Array.isArray(value.profiles)) {
    return { status: 'damaged', store: emptyStore(), invalidCount: 1, original }
  }
  const profiles: CouponProfile[] = []
  const ids = new Set<string>()
  for (const item of value.profiles) {
    if (!isValidProfile(item) || ids.has(item.id) || profiles.length >= MAX_COUPON_PROFILES)
      continue
    ids.add(item.id)
    profiles.push({
      id: item.id,
      name: item.userNo.trim(),
      gameServerId: item.gameServerId,
      userNo: item.userNo.trim(),
    })
  }
  const invalidCount = value.profiles.length - profiles.length
  const active = value.activeProfileId
  const ready =
    invalidCount === 0 && (active === null || (typeof active === 'string' && ids.has(active)))
  return {
    status: ready ? 'ready' : 'damaged',
    store: { profiles, activeProfileId: ready ? active : null },
    invalidCount,
    original,
  }
}

const serialize = (store: CouponProfileStore): string => JSON.stringify(store)

const normalizeInput = (input: CouponProfileInput): CouponProfileInput => {
  const userNo = typeof input.userNo === 'string' ? input.userNo.trim() : ''
  if (!isValidServerId(input.gameServerId)) {
    throw new CouponProfileStoreError('請選擇有效的伺服器。')
  }
  if (!isNonEmptyString(userNo, MAX_COUPON_USER_NAME_LENGTH)) {
    throw new CouponProfileStoreError('遊戲內暱稱不可為空，且不得超過 100 個字元。')
  }
  return { gameServerId: input.gameServerId, userNo }
}

const createProfileId = (): string =>
  `coupon-profile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export const createCouponProfileStore = (storage: SyncStorage): CouponProfileStoreService => {
  const inspect = (): ProfileSnapshot => {
    try {
      return parseStore(readValue(storage, COUPON_PROFILE_STORAGE_KEY))
    } catch {
      return { status: 'unavailable', store: emptyStore(), invalidCount: 0, original: '' }
    }
  }
  const writable = () => {
    const current = inspect()
    if (current.status === 'unavailable')
      throw new CouponProfileStoreError('無法讀取玩家設定，請重新載入。')
    if (current.status === 'damaged') throw new CouponProfileStoreError('請先備份並復原玩家設定。')
    return current.store
  }
  const persist = (store: CouponProfileStore): CouponProfileStore => {
    try {
      const value = serialize(store)
      storage.setStorageSync(COUPON_PROFILE_STORAGE_KEY, value)
      if (storage.getStorageSync(COUPON_PROFILE_STORAGE_KEY) === value) return store
    } catch {
      /* 不顯示可能含本機資料的原始錯誤。 */
    }
    throw new CouponProfileStoreError('無法確認保存結果，請重新載入。')
  }
  const recover = (snapshot: ProfileSnapshot) => {
    const fresh = inspect()
    if (
      fresh.status !== 'damaged' ||
      snapshot.status !== 'damaged' ||
      fresh.original !== snapshot.original
    )
      throw new CouponProfileStoreError('玩家設定已變更，請重新核對。')
    try {
      const raw = readValue(storage, COUPON_PROFILE_STORAGE_KEY)
      if (snapshotKey(raw) !== fresh.original) throw new Error()
      const key = COUPON_PROFILE_STORAGE_KEY + '_backup_' + createProfileId()
      if (readValue(storage, key) !== undefined) throw new Error()
      storage.setStorageSync(key, raw)
      if (snapshotKey(storage.getStorageSync(key)) !== fresh.original) throw new Error()
    } catch {
      throw new CouponProfileStoreError('備份失敗，已保留玩家設定原件。')
    }
    if (inspect().original !== fresh.original)
      throw new CouponProfileStoreError('玩家設定已變更，請重新核對。')
    return persist(fresh.store)
  }

  return {
    inspect,
    recover,
    load: () => inspect().store,

    saveProfile(input: CouponProfileInput): CouponProfileStore {
      const current = writable()
      if (current.profiles.length >= MAX_COUPON_PROFILES) {
        throw new CouponProfileStoreError(`最多保存 ${MAX_COUPON_PROFILES} 組玩家設定。`)
      }
      const normalized = normalizeInput(input)
      const profile: CouponProfile = {
        id: createProfileId(),
        name: normalized.userNo,
        ...normalized,
      }
      return persist({
        profiles: [...current.profiles, profile],
        activeProfileId: current.activeProfileId ?? profile.id,
      })
    },

    updateProfile(id: string, input: CouponProfileInput): CouponProfileStore {
      const current = writable()
      if (!current.profiles.some((profile) => profile.id === id)) {
        throw new CouponProfileStoreError('找不到要編輯的玩家設定。')
      }
      const normalized = normalizeInput(input)
      return persist({
        profiles: current.profiles.map((profile) =>
          profile.id === id ? { id, name: normalized.userNo, ...normalized } : profile,
        ),
        activeProfileId: current.activeProfileId,
      })
    },

    deleteProfile(id: string): CouponProfileStore {
      const current = writable()
      const profiles = current.profiles.filter((profile) => profile.id !== id)
      if (profiles.length === current.profiles.length) {
        throw new CouponProfileStoreError('找不到要刪除的玩家設定。')
      }
      const activeProfileId =
        current.activeProfileId === id ? (profiles[0]?.id ?? null) : current.activeProfileId
      return persist({ profiles, activeProfileId })
    },

    setActiveProfile(id: string): CouponProfileStore {
      const current = writable()
      if (!current.profiles.some((profile) => profile.id === id)) {
        throw new CouponProfileStoreError('找不到要使用的玩家設定。')
      }
      return persist({ ...current, activeProfileId: id })
    },
  }
}
