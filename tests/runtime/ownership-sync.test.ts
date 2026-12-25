import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createOwnership } from '../../miniprogram/runtime/ownership-service'
import { paidIds } from '../../miniprogram/runtime/paid-store'
import { getCatalog } from '../../miniprogram/runtime/main-data-store'
beforeEach(() => {
  const store = new Map<string, unknown>()
  vi.stubGlobal('wx', {
    getStorageSync: (key: string) => structuredClone(store.get(key)),
    setStorageSync: (key: string, value: unknown) => store.set(key, structuredClone(value)),
  })
})
afterEach(() => vi.unstubAllGlobals())
const ordinary = getCatalog()
  .map((o) => o.id)
  .filter((id) => !paidIds.has(id))
const known = [...paidIds]
const record = { key: 'me', version: 1, known, owned: known }
it('雲讀失敗不以全選初始化或寫入', async () => {
  const request = vi.fn().mockRejectedValue(new Error())
  const store = createOwnership(request)
  await store.refresh()
  expect(store.snapshot().ready).toBe(false)
  expect(store.snapshot().missing).toEqual([])
  expect(store.snapshot().excluded).toEqual([...known, ...ordinary])
  await store.edit(known, true)
  expect(request).toHaveBeenCalledTimes(1)
})
it('跨裝置衝突合併不同人物，連續操作依次寫入', async () => {
  const first = known[0],
    second = known[1]
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce({ code: 'conflict' })
    .mockResolvedValueOnce({ ...record, version: 2, owned: known.slice(1) })
    .mockImplementation(async (r) => ({ ...r, version: r.version + 1 }))
  const store = createOwnership(request)
  await store.refresh()
  await store.edit([second], false)
  await store.save()
  expect(store.snapshot().owned).not.toContain(first)
  expect(store.snapshot().owned).not.toContain(second)
  expect(request.mock.calls.slice(-1)[0]?.[0].version).toBe(2)
})

it('整組恢復寫入雲端，之後撤銷與重新載入保留原本未勾選的個別人物', async () => {
  const admiral = 'officer_chast083',
    last = 'officer_wo_offline_calix'
  let data = { ...record, owned: known.filter((id) => id !== last) }
  const request = vi.fn(async (update?: typeof record) => {
    if (update) data = { ...update, version: data.version + 1 }
    return data
  })
  const store = createOwnership(request)
  await store.refresh()
  const before = store.snapshot().owned
  await store.edit([admiral], false)
  const off = store.snapshot().owned
  await store.replace(before)
  expect(data.owned).not.toContain(last)
  await store.edit([admiral], false)
  expect(store.snapshot().owned).toEqual(off)
  await store.edit([admiral], true)
  await store.save()
  expect(data.owned).toEqual(known)
  await store.edit([last], false)
  await store.save()
  await store.refresh()
  expect(store.snapshot().owned).toEqual(before)
})

it('首次升級保留原付費清空，普通 423 位全選，取消後持久化並傳給配隊排除名單', async () => {
  let data: typeof record & { regularExcluded?: string[] } = { ...record, owned: [] }
  const request = vi.fn(async (update?: typeof data) => {
    if (update) data = { ...update, version: data.version + 1 }
    return data
  })
  const store = createOwnership(request)
  await store.refresh()
  expect(store.snapshot().owned).toEqual(ordinary)
  expect(store.snapshot().fresh).toEqual([])
  await store.edit([ordinary[0]], false)
  await store.save()
  expect(data.regularExcluded).toEqual([ordinary[0]])
  expect(data.owned).toEqual([])
  expect(data.known).toEqual(known)
  const restored = createOwnership(request)
  await restored.refresh()
  expect(restored.snapshot().excluded).toContain(ordinary[0])
  expect(restored.snapshot().owned).toHaveLength(422)
  await restored.edit(ordinary, false)
  await restored.save()
  expect(restored.snapshot().owned).toEqual([])
  await restored.edit(ordinary, true)
  await restored.save()
  expect(data.regularExcluded).toEqual([])
  expect(restored.snapshot().owned).toEqual(ordinary)
})
it('普通人物變更發生版本衝突時保留另一台裝置的選擇', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce({ code: 'conflict' })
    .mockResolvedValueOnce({ ...record, version: 2, regularExcluded: [ordinary[1]] })
    .mockImplementation(async (row) => ({ ...row, version: 3 }))
  const store = createOwnership(request)
  await store.refresh()
  await store.edit([ordinary[0]], false)
  await store.save()
  expect(store.snapshot().excluded).toEqual(ordinary.slice(0, 2))
  expect(store.snapshot().owned).toHaveLength(649)
})

it('底部只在雲端確認後顯示雲端儲存與時間，失敗保留待送並可重試', async () => {
  const saved = { ...record, version: 2, regularExcluded: [ordinary[0]] }
  let finish!: (result: typeof saved) => void
  const request = vi
    .fn()
    .mockResolvedValueOnce(record)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ ...record, version: 3, regularExcluded: [] })
  const store = createOwnership(request)
  await store.refresh()
  expect(store.snapshot()).toMatchObject({ syncState: 'synced', status: '已同步至雲端' })
  await store.edit([ordinary[0]], false)
  const saving = store.save()
  expect(store.snapshot().status).toBe('儲存中…')
  finish(saved)
  await saving
  expect(store.snapshot().status).toMatch(/^已同步至雲端 \d{2}:\d{2}$/)
  await store.edit([ordinary[0]], true)
  await store.save()
  expect(store.snapshot()).toMatchObject({ syncState: 'retry', status: '雲端結果待核對' })
  await store.refresh(true)
  expect(store.snapshot().dirty).toBe(true)
  await store.save()
  expect(store.snapshot().syncState).toBe('saved')
})

it('十二月舊名單只標記新付費人物，保留原排除並預設取得兩位普通人物', async () => {
  const marietta = 'officer_wo_offline_marietta'
  const old = known.filter((id) => id !== marietta)
  const store = createOwnership(async () => ({
    ...record,
    known: old,
    owned: [],
    regularExcluded: [ordinary[0]],
  }))
  await store.refresh()
  const snapshot = store.snapshot()
  expect(snapshot.fresh).toEqual([marietta])
  expect(snapshot.owned).not.toContain(marietta)
  expect(snapshot.owned).not.toContain(ordinary[0])
  expect(snapshot.owned).toEqual(
    expect.arrayContaining(['officer_wo_offline_cyriacus_ancona', 'officer_wo_offline_vivian']),
  )
})
