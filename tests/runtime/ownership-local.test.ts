import { it, expect, vi, afterEach } from 'vitest'
import { createOwnership } from '../../miniprogram/runtime/ownership-service'
import { paidIds } from '../../miniprogram/runtime/paid-store'
import { regularIds, type OwnershipRecord } from '../../miniprogram/domain/ownership'
const ids = [...paidIds],
  regular = [...regularIds]
const record: OwnershipRecord = {
  key: 'playerA',
  version: 1,
  owned: ids,
  known: ids,
  regularExcluded: [],
}
function storageFixture(storage = new Map<string, unknown>()) {
  vi.useFakeTimers()
  const hide: Array<() => void> = [],
    show: Array<() => void> = []
  vi.stubGlobal('wx', {
    getStorageSync: (k: string) => structuredClone(storage.get(k)),
    setStorageSync: (k: string, v: unknown) => storage.set(k, structuredClone(v)),
    removeStorageSync: (k: string) => storage.delete(k),
    onAppHide: (fn: () => void) => hide.push(fn),
    onAppShow: (fn: () => void) => show.push(fn),
  })
  return {
    storage,
    background: () => {
      hide.forEach((f) => f())
      show.forEach((f) => f())
    },
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('四次串行進入三頁只拉取一次名單，同一前台久置仍不查庫，返回前台重新確認', async () => {
  const { background } = storageFixture()
  const read = vi.fn().mockResolvedValue(record)
  const store = createOwnership(read)
  await store.refresh()
  await store.refresh()
  vi.advanceTimersByTime(59000)
  await store.refresh()
  await store.refresh()
  expect(read).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1000)
  await store.refresh()
  expect(read).toHaveBeenCalledTimes(1)
  background()
  expect(store.snapshot().ready).toBe(false)
  await store.refresh()
  expect(read).toHaveBeenCalledTimes(2)
  expect(store.snapshot().owned).toContain(regular[0])
})

const legacy = 'fleet-ownership-v1'
const manual = 'fleet-ownership-manual-v2:' + record.key
function pending(base: OwnershipRecord, remove: string) {
  return { base, pending: [{ add: [], remove: [remove], seen: [] }] }
}
it('離線冷啟不能展示未核身名單。B 讀取及編輯不會沖掉 A 待辦，A 再次登入仍須手動提交', async () => {
  const { storage } = storageFixture(new Map([[legacy, pending(record, regular[0])]]))
  const first = createOwnership(vi.fn().mockRejectedValue(Error('失敗')))
  expect(first.snapshot().ready).toBe(false)
  await first.refresh()
  expect(first.snapshot().ready).toBe(false)
  const b = { ...record, key: 'playerB' }
  const remote = vi
    .fn()
    .mockResolvedValueOnce(b)
    .mockImplementation(async (row) => ({ ...row, version: row.version + 1 }))
  const second = createOwnership(remote)
  await second.refresh()
  expect(second.snapshot().owned).toContain(regular[0])
  expect(remote).toHaveBeenCalledTimes(1)
  await second.edit([regular[1]], false)
  expect(remote).toHaveBeenCalledTimes(1)
  await second.save()
  expect(remote.mock.calls[1][0]).toMatchObject({ key: b.key, regularExcluded: [regular[1]] })
  const a = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockImplementation(async (row) => ({ ...row, version: row.version + 1 }))
  const restored = createOwnership(a)
  await restored.refresh()
  expect(a).toHaveBeenCalledTimes(1)
  await restored.save()
  expect(a).toHaveBeenCalledTimes(2)
  expect(a.mock.calls[1][0]).toMatchObject({ key: record.key, regularExcluded: [regular[0]] })
  expect(storage.get(manual)).toMatchObject({ base: { key: record.key }, pending: [] })
})
it('A 未完成讀取，B 已登入，遲到的 A 回包不能取代 B', async () => {
  const { background } = storageFixture()
  let resolve!: (value: OwnershipRecord) => void
  const slow = new Promise<OwnershipRecord>((r) => {
    resolve = r
  })
  const request = vi
    .fn()
    .mockReturnValueOnce(slow)
    .mockResolvedValue({ ...record, key: 'B', owned: [] })
  const store = createOwnership(request)
  const before = store.refresh()
  background()
  const after = store.refresh()
  resolve(record)
  await Promise.all([before, after])
  expect(store.snapshot().key).toBe('B')
  expect(store.snapshot().owned).not.toContain(ids[0])
})
it('撤銷時第一批仍在途，雲端回包只確認已送出的差異', async () => {
  storageFixture()
  let done!: (r: OwnershipRecord) => void
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockReturnValueOnce(
      new Promise<OwnershipRecord>((r) => {
        done = r
      }),
    )
    .mockImplementation(async (row) => ({ ...row, version: row.version + 1 }))
  const s = createOwnership(request)
  await s.refresh()
  await s.edit([regular[0]], false)
  const first = s.save()
  const second = s.edit([regular[0]], true)
  done({ ...record, version: 2, regularExcluded: [regular[0]] })
  await Promise.all([first, second])
  expect(request).toHaveBeenCalledTimes(2)
  expect(s.snapshot().dirty).toBe(true)
  await s.save()
  expect(request.mock.calls[2][0]).toMatchObject({ version: 2, regularExcluded: [] })
  await s.refresh()
  expect(request).toHaveBeenCalledTimes(3)
})
it('回包遺失後再讀，若雲端已接受原操作，就不重新送出', async () => {
  storageFixture()
  const read = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(Error('逾時'))
    .mockResolvedValue({ ...record, version: 2, regularExcluded: [regular[0]] })
  const s = createOwnership(read)
  await s.refresh()
  await s.edit([regular[0]], false)
  await s.save()
  expect(s.snapshot().syncState).toBe('retry')
  await s.refresh()
  expect(read).toHaveBeenCalledTimes(3)
  expect(s.snapshot().syncState).toBe('synced')
})
it('舊檔含未知角色時不以新資料覆寫待辦', async () => {
  const original = pending(record, '未支援角色')
  const { storage } = storageFixture(new Map([[legacy, original]]))
  const read = vi.fn().mockResolvedValue(record)
  const s = createOwnership(read)
  await s.refresh()
  expect(storage.get(legacy)).toEqual(original)
  expect(s.snapshot().status).toMatch(/更新|核對/)
  expect(read.mock.calls.some((call) => call.length > 0)).toBe(false)
})

it('回包未知而另一台已修改，保留兩邊，重試本身絕不能覆蓋雲端', async () => {
  const { storage } = storageFixture()
  const server = { ...record, version: 3, regularExcluded: [regular[1]] }
  const write = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(new Error('不明'))
    .mockResolvedValue(server)
  const a = createOwnership(write)
  await a.refresh()
  await a.edit([regular[0]], false)
  await a.save()
  const b = createOwnership(write)
  await b.refresh()
  expect(write).toHaveBeenCalledTimes(3)
  expect(b.snapshot().syncState).toBe('conflict')
  expect(storage.get(manual)).toMatchObject({ pending: [{ remove: [regular[0]] }] })
  await b.refresh()
  expect(write).toHaveBeenCalledTimes(4)
  expect(b.snapshot().status).toContain('核對')
  await b.resolve('cloud')
  expect(b.snapshot().excluded).toEqual([regular[1]])
  expect(storage.get(manual)).toMatchObject({ pending: [] })
  expect(write.mock.calls.every((c, i) => i === 1 || c.length === 0)).toBe(true)
})
it('衝突時別台剛補選的下游不可被本機取消提督連帶抹掉', async () => {
  storageFixture()
  const admiral = 'officer_chast083'
  const child = 'officer_wo_offline_calix'
  const partial = { ...record, owned: ids.filter((id) => id !== child) }
  const read = vi
    .fn()
    .mockResolvedValueOnce(partial)
    .mockRejectedValueOnce({ code: 'conflict' })
    .mockResolvedValue({ ...record, version: 2 })
  const a = createOwnership(read)
  await a.refresh()
  await a.edit([admiral], false)
  await a.save()
  expect(read).toHaveBeenCalledTimes(3)
  expect(a.snapshot().syncState).toBe('conflict')
  expect(a.conflict()?.ids).toContain(child)
})
it('另一台修改後人工核對本機差異，不還原其他裝置的無關選擇', async () => {
  storageFixture()
  const server = { ...record, version: 3, regularExcluded: [regular[1]] }
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(new Error('不明'))
    .mockResolvedValueOnce(server)
    .mockImplementation(async (data) => ({ ...data, version: data.version + 1 }))
  const a = createOwnership(request)
  await a.refresh()
  await a.edit([regular[0]], false)
  await a.save()
  await a.refresh()
  expect(a.snapshot().syncState).toBe('conflict')
  await a.resolve('local')
  expect(request).toHaveBeenCalledTimes(4)
  expect(request.mock.calls[3][0]).toMatchObject({
    version: 3,
    regularExcluded: regular.slice(0, 2),
  })
  expect(a.snapshot().syncState).toBe('saved')
})
it('明確重新整理不受 60 秒限時影響，寫入獲確認後立即可共用', async () => {
  storageFixture()
  const call = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce(record)
    .mockImplementation(async (r) => ({ ...r, version: r.version + 1 }))
  const s = createOwnership(call)
  await s.refresh()
  await s.refresh(true)
  expect(call).toHaveBeenCalledTimes(2)
  await s.edit([regular[3]], false)
  await s.save()
  await s.refresh()
  expect(call).toHaveBeenCalledTimes(3)
  expect(s.snapshot().status).toContain('已同步至雲端')
})

it('名單包含新版欄位時保留本機操作，舊版不擅自覆蓋', async () => {
  const future = { ...pending(record, regular[2]), latestOnly: true }
  const { storage } = storageFixture(new Map([[legacy, future]]))
  const req = vi.fn().mockResolvedValue(record)
  const s = createOwnership(req)
  await s.refresh()
  expect(storage.get(legacy)).toEqual(future)
  expect(req).toHaveBeenCalledTimes(1)
  expect(s.snapshot().status).toContain('核對')
})
it('網路和本機保存均失敗時顯示尚未儲存，重試保留編輯內容', async () => {
  storageFixture()
  const req = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(Error('網路'))
    .mockResolvedValueOnce(record)
    .mockImplementation(async (data) => ({ ...data, version: 2 }))
  const s = createOwnership(req)
  await s.refresh()
  const setStorage = wx.setStorageSync
  wx.setStorageSync = () => {
    throw Error('滿')
  }
  await s.edit([regular[0]], false)
  expect(s.snapshot()).toMatchObject({ unsaved: true, status: '本機儲存失敗' })
  await s.save()
  expect(req).toHaveBeenCalledTimes(1)
  wx.setStorageSync = setStorage
  await s.save()
  await s.refresh(true)
  await s.save()
  expect(s.snapshot().excluded).toEqual([regular[0]])
  expect(s.snapshot().syncState).toBe('saved')
})
it('切換身分後不讓遲到寫入覆蓋目前使用者，回原身分核對成功不重寫', async () => {
  const { background } = storageFixture()
  let done!: (value: OwnershipRecord) => void
  const saved = { ...record, version: 2, regularExcluded: [regular[2]] }
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockReturnValueOnce(
      new Promise<OwnershipRecord>((r) => {
        done = r
      }),
    )
    .mockResolvedValueOnce({ ...record, key: 'B' })
    .mockResolvedValueOnce(saved)
  const s = createOwnership(request)
  await s.refresh()
  await s.edit([regular[2]], false)
  const writing = s.save()
  background()
  await s.refresh()
  done(saved)
  await writing
  expect(s.snapshot().key).toBe('B')
  expect(s.snapshot().owned).toContain(regular[2])
  background()
  await s.refresh()
  expect(s.snapshot().key).toBe('playerA')
  expect(s.snapshot().excluded).toEqual([regular[2]])
  expect(request).toHaveBeenCalledTimes(4)
})

it('衝突改用雲端但本機寫入失敗時不能報已同步，重試完成後舊待辦不復活', async () => {
  const { storage } = storageFixture()
  const remote = { ...record, version: 3, regularExcluded: [regular[1]] }
  const req = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(Error('結果不明'))
    .mockResolvedValue(remote)
  const a = createOwnership(req)
  await a.refresh()
  await a.edit([regular[0]], false)
  await a.save()
  await a.refresh()
  expect(a.snapshot().syncState).toBe('conflict')
  const original = wx.setStorageSync
  wx.setStorageSync = () => {
    throw Error('空間不足')
  }
  await a.resolve('cloud')
  expect(a.snapshot().syncState).toBe('conflict')
  expect(a.snapshot().unsaved).toBe(true)
  wx.setStorageSync = original
  await a.resolve('cloud')
  expect(a.snapshot().syncState).toBe('synced')
  expect(storage.get(manual)).toMatchObject({ base: remote, pending: [] })
  expect(req).toHaveBeenCalledTimes(3)
})

it.each(['forbidden', 'invalid-state'])(
  '雲端拒絕名單或結構不支援 (%s)，不再允許用舊版資料編輯及寫回',
  async (code) => {
    storageFixture()
    const req = vi.fn().mockResolvedValueOnce(record).mockRejectedValue({ code })
    const o = createOwnership(req)
    await o.refresh()
    await o.refresh(true)
    expect(o.snapshot().ready).toBe(false)
    await o.edit([regular[0]], false)
    expect(req).toHaveBeenCalledTimes(2)
  },
)

it.each(['replace', 'clear', 'read-fail'])(
  '60 秒內儲存已被 %s，不能沿用上一份記憶體或顯示上一個已保存狀態',
  async (fault) => {
    const { storage } = storageFixture()
    const b = { ...record, key: 'playerB', version: 1, regularExcluded: [regular[3]] }
    const call = vi
      .fn()
      .mockResolvedValueOnce(record)
      .mockImplementationOnce(async (r) => ({ ...r, version: 2 }))
      .mockResolvedValueOnce(b)
    const app = createOwnership(call)
    await app.refresh()
    await app.edit([regular[0]], false)
    await app.save()
    expect(app.snapshot().syncState).toBe('saved')
    if (fault === 'clear') storage.clear()
    if (fault === 'replace') storage.set(manual, { base: b, pending: [] })
    if (fault === 'read-fail')
      wx.getStorageSync = () => {
        throw Error('讀取失敗')
      }
    expect(app.reusable()).toBe(false)
    expect(app.snapshot().ready).toBe(false)
    await app.refresh()
    expect(call).toHaveBeenCalledTimes(3)
    if (fault === 'read-fail') expect(app.snapshot().ready).toBe(false)
    else
      expect(app.snapshot()).toMatchObject({
        key: 'playerB',
        syncState: 'synced',
        excluded: [regular[3]],
      })
  },
)
it('同樣的識別鍵在另一頁新增待辦，不讓舊記憶體蓋過尚未送出的本機修改', async () => {
  const { storage } = storageFixture()
  const call = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce(record)
    .mockImplementationOnce(async (r) => ({ ...r, version: 2 }))
  const app = createOwnership(call)
  await app.refresh()
  storage.set(manual, pending(record, regular[0]))
  await app.refresh()
  expect(call).toHaveBeenCalledTimes(2)
  await app.save()
  expect(call).toHaveBeenCalledTimes(3)
  expect(app.snapshot().excluded).toContain(regular[0])
  expect(storage.get(manual)).toMatchObject({ base: { version: 2 }, pending: [] })
})

it('舊版無 sending 的未確認勾選，原寫入可能已成功又被另一裝置改回，不能自行蓋掉 v3', async () => {
  const old = pending(record, regular[0])
  const { storage } = storageFixture(new Map([[legacy, old]]))
  const current = { ...record, version: 3 }
  const request = vi
    .fn()
    .mockImplementation(async (v) => (v ? { ...v, version: v.version + 1 } : current))
  const owner = createOwnership(request)
  await owner.refresh()
  expect(owner.snapshot().syncState).toBe('conflict')
  expect(storage.get(legacy)).toEqual(old)
  expect(owner.conflict()?.cloud).toEqual(current)
  await owner.refresh()
  expect(request.mock.calls.some((x) => x.length > 0)).toBe(false)
})
it('舊待辦已在雲端完成，或雲端版本完全沒有前進，可直接確認或送出，不能重複提交', async () => {
  const original = pending(record, regular[0])
  const { storage } = storageFixture(new Map([[legacy, original]]))
  const done = { ...record, version: 3, regularExcluded: [regular[0]] }
  const request = vi.fn().mockResolvedValue(done)
  const owner = createOwnership(request)
  await owner.refresh()
  expect(owner.snapshot().syncState).toBe('synced')
  expect(request).toHaveBeenCalledTimes(1)
  expect(storage.get(manual)).toMatchObject({ base: done, pending: [] })
})

it.each(['缺少普通人物', '付費人物不符', '已讀不符'])(
  '寫回只推進版本但%s，保留待核對差異且不顯示已儲存',
  async (bad) => {
    const { storage } = storageFixture()
    const partial =
      bad === '已讀不符' ? { ...record, known: ids.slice(1), owned: ids.slice(1) } : record
    const request = vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce({
      key: partial.key,
      known: partial.known,
      owned: partial.owned,
      version: 2,
    })
    const own = createOwnership(request)
    await own.refresh()
    if (bad === '已讀不符') await own.replace(own.snapshot().owned, [ids[0]])
    else await own.edit([bad === '缺少普通人物' ? regular[1] : ids[0]], false)
    await own.save()
    expect(own.snapshot().status).not.toContain('已同步至雲端')
    expect(own.snapshot().syncState).toBe('retry')
    expect(storage.get(manual)).toMatchObject({
      base: { version: 1 },
      pending: [expect.any(Object)],
      sending: 1,
    })
    expect(request).toHaveBeenCalledTimes(2)
  },
)
it('伺服器只調整集合次序，仍可按送出時的批次確認保存', async () => {
  storageFixture()
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockImplementation(async (r) => ({
      ...r,
      owned: [...r.owned].reverse(),
      known: [...r.known].reverse(),
      regularExcluded: [...r.regularExcluded].reverse(),
      version: 2,
    }))
  const own = createOwnership(request)
  await own.refresh()
  await own.edit(regular.slice(0, 2), false)
  await own.save()
  expect(own.snapshot().syncState).toBe('saved')
})

it('修改、撤銷、跨頁及冷啟不暗中上傳，只有手動儲存提交一次', async () => {
  const { storage } = storageFixture()
  const call = vi.fn(async (row?: OwnershipRecord) =>
    row ? { ...row, version: row.version + 1 } : record,
  )
  const s = createOwnership(call)
  await s.refresh()
  await s.edit(regular.slice(0, 10), false)
  expect(call).toHaveBeenCalledTimes(1)
  expect(s.verified()).toBe(true)
  expect(s.snapshot().status).toContain('本機')
  await s.edit(regular.slice(0, 10), true)
  expect(s.snapshot().dirty).toBe(false)
  await s.save()
  for (const id of regular.slice(0, 50)) await s.edit([id], false)
  await s.refresh()
  expect(call).toHaveBeenCalledTimes(1)
  expect(storage.get(manual)).toMatchObject({ pending: [expect.anything()] })
  const restored = createOwnership(call)
  await restored.refresh()
  expect(restored.snapshot().excluded).toEqual(regular.slice(0, 50))
  expect(call).toHaveBeenCalledTimes(2)
  await Promise.all([restored.save(), restored.save()])
  expect(call).toHaveBeenCalledTimes(3)
  expect(restored.snapshot().dirty).toBe(false)
  await restored.save()
  expect(call).toHaveBeenCalledTimes(3)
})

it('未曾上傳的本機預設名單遇到新版人物也保留 NEW', async () => {
  const before = { ...record, version: 0, owned: ids.slice(1), known: ids.slice(1) }
  storageFixture(new Map([[manual, { base: before, pending: [] }]]))
  const s = createOwnership(async () => ({ ...record, version: 0 }))
  await s.refresh()
  expect(s.snapshot().fresh).toContain(ids[0])
  expect(s.snapshot().owned).not.toContain(ids[0])
})

it('寫入回包前更換本機區域，即使儲存 API 不變也不覆蓋新帳號', async () => {
  const { storage } = storageFixture()
  let finish!: (data: OwnershipRecord) => void
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockReturnValueOnce(
      new Promise<OwnershipRecord>((r) => {
        finish = r
      }),
    )
  const app = createOwnership(request)
  await app.refresh()
  await app.edit([regular[0]], false)
  const writing = app.save()
  const other = { base: { ...record, key: 'other' }, pending: [] }
  storage.set(manual, other)
  finish({ ...record, version: 2, regularExcluded: [regular[0]] })
  await writing
  expect(storage.get(manual)).toEqual(other)
  expect(app.snapshot().ready).toBe(false)
})
it('核對時只重讀，雲端拒絕版本後新增的選擇不隨上一筆提交', async () => {
  storageFixture()
  let finish!: (value: OwnershipRecord) => void
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce({ code: 'conflict' })
    .mockReturnValueOnce(
      new Promise<OwnershipRecord>((r) => {
        finish = r
      }),
    )
  const app = createOwnership(request)
  await app.refresh()
  await app.edit([regular[0]], false)
  const job = app.save()
  await Promise.resolve()
  await app.edit([regular[1]], false)
  finish({ ...record, version: 2, regularExcluded: [regular[2]] })
  await job
  expect(request).toHaveBeenCalledTimes(3)
  expect(app.snapshot().dirty).toBe(true)
  expect(app.snapshot().excluded).toEqual(regular.slice(0, 3))
})

it('本機空間不足後只重試本機寫入，不讀雲端或代為上傳', async () => {
  const { storage } = storageFixture()
  const call = vi.fn().mockResolvedValue(record)
  const app = createOwnership(call)
  await app.refresh()
  const save = wx.setStorageSync
  wx.setStorageSync = () => {
    throw Error('滿')
  }
  await app.edit([regular[0]], false)
  expect(app.snapshot().localFailure).toBe(true)
  wx.setStorageSync = save
  app.retryLocal()
  expect(app.snapshot()).toMatchObject({ dirty: true, localFailure: false })
  expect(call).toHaveBeenCalledTimes(1)
  expect(storage.get(manual)).toMatchObject({ pending: [{ remove: [regular[0]] }] })
})

it.each([legacy, legacy + ':' + record.key])(
  '從 %s 遷移後切回實時同步版，不能帶走手動版新增的本機變更',
  async (key) => {
    const original = { base: record, pending: [] }
    const { storage } = storageFixture(new Map([[key, original]]))
    const request = vi.fn().mockResolvedValue(record)
    const app = createOwnership(request)
    await app.refresh()
    await app.edit([regular[0]], false)
    expect(storage.get(key)).toEqual(original)
    expect(storage.get(manual)).toMatchObject({ pending: [{ remove: [regular[0]] }] })
    const next = createOwnership(request)
    await next.refresh()
    expect(next.snapshot().excluded).toEqual([regular[0]])
    expect(request).toHaveBeenCalledTimes(2)
  },
)

it.each(['沒有存檔', '切換帳號', '讀取中又編輯', '儲存不足', '讀取失敗'])(
  '主動載入時%s不能覆蓋本機修改',
  async (fault) => {
    const { storage } = storageFixture()
    const read = vi
      .fn()
      .mockResolvedValueOnce(record)
      .mockImplementation(async () => {
        if (fault === '讀取失敗') throw Error('offline')
        return {
          ...record,
          key: fault === '切換帳號' ? 'B' : record.key,
          version: fault === '沒有存檔' ? 0 : 2,
        }
      })
    const app = createOwnership(read)
    await app.refresh()
    await app.edit([regular[0]], false)
    if (fault === '儲存不足')
      wx.setStorageSync = () => {
        throw Error('滿')
      }
    const pendingRead = app.loadCloud()
    if (fault === '讀取中又編輯') await app.edit([regular[1]], false)
    await pendingRead
    expect(storage.get(manual)).toMatchObject({
      pending: [{ remove: expect.arrayContaining([regular[0]]) }],
    })
    if (fault === '讀取中又編輯') expect(app.snapshot().excluded).toEqual(regular.slice(0, 2))
    expect(read).toHaveBeenCalledTimes(2)
  },
)
