import { beforeEach, describe, expect, it } from 'vitest'
import {
  createCouponProfileStore,
  type SyncStorage,
} from '../../miniprogram/runtime/coupon-profile-store'

const profileInput = (userNo: string) => ({
  gameServerId: 'UWOGL-US-01' as const,
  userNo,
})

const createMemoryStorage = (): SyncStorage & { value: unknown } => ({
  value: undefined,
  getStorageSync() {
    return this.value
  },
  setStorageSync(_key, value) {
    this.value = value
  },
})

describe('本機兌換設定儲存', () => {
  const key = 'coupon_profiles_v1'
  const one = { id: 'a', ...profileInput('甲') }
  const bad = { id: 'b', ...profileInput('乙'), gameServerId: 'old' }
  const restoreCase = (raw: unknown) => {
    const values = new Map<string, unknown>([[key, raw]])
    const storage: SyncStorage = {
      getStorageSync: (k) => values.get(k),
      setStorageSync: (k, v) => {
        values.set(k, v)
      },
    }
    return { values, storage, store: createCouponProfileStore(storage) }
  }

  it.each([
    [{ profiles: [one, bad], activeProfileId: 'a' }, 1],
    [JSON.stringify({ profiles: [one], activeProfileId: 'lost' }), 0],
    [{ profiles: [one, one], activeProfileId: 'a' }, 1],
    ['{', 1],
  ] as const)('資料異常保留原件，檢閱後才可備份復原與重新選用 %#', (raw, invalidCount) => {
    const { values, store, storage } = restoreCase(raw)
    for (const write of [
      () => store.saveProfile(profileInput('丙')),
      () => store.updateProfile('a', profileInput('丙')),
      () => store.deleteProfile('a'),
      () => store.setActiveProfile('a'),
    ])
      expect(write).toThrow(/復原/)
    expect(values.size).toBe(1)
    expect(values.get(key)).toBe(raw)
    const before = store.inspect()
    expect(before).toMatchObject({
      status: 'damaged',
      invalidCount,
      store: { activeProfileId: null },
    })
    expect(before.store.profiles).toHaveLength(raw === '{' ? 0 : 1)
    store.recover(before)
    expect([...values.entries()].filter(([k]) => k !== key).map(([, v]) => v)).toEqual([raw])
    const again = createCouponProfileStore(storage)
    expect(again.inspect()).toMatchObject({ status: 'ready', store: before.store })
    if (raw !== '{') {
      again.setActiveProfile('a')
      expect(again.saveProfile(profileInput('丙')).profiles.map((p) => p.userNo)).toEqual([
        '甲',
        '丙',
      ])
    }
  })

  it('四筆玩家只遺失目前選擇時全部可復原，未選用前不預選', () => {
    const profiles = ['甲', '乙', '丙', '丁'].map((userNo, i) => ({
      ...profileInput(userNo),
      id: String(i),
    }))
    const { store } = restoreCase({ profiles, activeProfileId: 'gone' })
    expect(store.recover(store.inspect())).toMatchObject({ profiles, activeProfileId: null })
  })

  it('讀取失敗、回讀不一致或備份失敗時不能覆寫，舊備份也不可覆寫', () => {
    const raw = JSON.stringify({ profiles: [one, bad], activeProfileId: 'a' })
    const { store, storage, values } = restoreCase(raw)
    const initial = store.inspect()
    const read = storage.getStorageSync
    storage.getStorageSync = () => {
      throw Error('private')
    }
    expect(store.inspect().status).toBe('unavailable')
    expect(() => store.saveProfile(profileInput('丙'))).toThrow(/讀取/)
    storage.getStorageSync = read
    storage.setStorageSync = () => {
      throw Error('private')
    }
    expect(() => store.recover(initial)).toThrow(/備份/)
    storage.setStorageSync = () => {}
    expect(() => store.recover(initial)).toThrow(/備份/)
    expect(values.get(key)).toEqual(raw)
    storage.setStorageSync = (k, v) => {
      values.set(k, v)
    }
    store.recover(initial)
    const next = raw + ' '
    values.set(key, next)
    expect(() => store.recover(initial)).toThrow(/變更/)
    expect(values.get(key)).toBe(next)
    store.recover(store.inspect())
    expect([...values.values()]).toEqual(expect.arrayContaining([raw, next]))
  })

  it('區分空白新裝置與已有同名項目卻讀成空字串，並拒絕假成功', () => {
    const { store, storage } = restoreCase('')
    expect(store.inspect().status).toBe('missing')
    Object.assign(storage, { getStorageInfoSync: () => ({ keys: [key] }) })
    expect(store.inspect().status).toBe('unavailable')
    Object.assign(storage, { getStorageInfoSync: () => ({ keys: [] }) })
    storage.setStorageSync = () => {}
    expect(() => store.saveProfile(profileInput('乙'))).toThrow(/保存/)
  })
  let memoryStorage: ReturnType<typeof createMemoryStorage>

  beforeEach(() => {
    memoryStorage = createMemoryStorage()
  })

  it('新增第 21 組設定時拒絕且不覆寫既有設定', () => {
    const store = createCouponProfileStore(memoryStorage)
    for (let index = 0; index < 20; index += 1) {
      store.saveProfile(profileInput(`設定${index}`))
    }

    expect(() => store.saveProfile(profileInput('超額'))).toThrow('最多保存 20 組')
    expect(store.load().profiles).toHaveLength(20)
  })

  it('刪除目前設定時改選第一組剩餘設定', () => {
    const store = createCouponProfileStore(memoryStorage)
    const first = store.saveProfile(profileInput('第一組')).profiles[0]!
    const second = store.saveProfile(profileInput('第二組')).profiles[1]!

    store.setActiveProfile(second.id)

    expect(store.deleteProfile(second.id).activeProfileId).toBe(first.id)
  })

  it('編輯既有設定時保留 ID 並只更新設定欄位', () => {
    const store = createCouponProfileStore(memoryStorage)
    const saved = store.saveProfile(profileInput('舊暱稱')).profiles[0]!

    const updated = store.updateProfile(saved.id, profileInput('新暱稱'))

    expect(updated.profiles).toEqual([
      expect.objectContaining({ id: saved.id, name: '新暱稱', userNo: '新暱稱' }),
    ])
  })

  it('保存設定時以修剪後的暱稱作為顯示名稱', () => {
    const profile = createCouponProfileStore(memoryStorage).saveProfile({
      gameServerId: 'UWOGL-US-01',
      userNo: '  航海家小明  ',
    }).profiles[0]!

    expect(profile).toMatchObject({ name: '航海家小明', userNo: '航海家小明' })
  })

  it('載入舊資料時忽略舊設定名稱並以暱稱顯示', () => {
    memoryStorage.value = JSON.stringify({
      profiles: [
        {
          id: 'old',
          name: '主力商會',
          gameServerId: 'UWOGL-US-01',
          userNo: '航海家小明',
        },
      ],
      activeProfileId: 'old',
    })

    expect(createCouponProfileStore(memoryStorage).load().profiles[0]).toMatchObject({
      name: '航海家小明',
      userNo: '航海家小明',
    })
  })

  it('遇到破損的本機資料時回復為空設定', () => {
    memoryStorage.value = { profiles: [{ id: 42 }], activeProfileId: 'bad' }

    expect(createCouponProfileStore(memoryStorage).load()).toEqual({
      profiles: [],
      activeProfileId: null,
    })
  })
})
