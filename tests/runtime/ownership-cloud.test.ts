import { it, expect } from 'vitest'
import { createRequire } from 'node:module'
const { ownership } = createRequire(import.meta.url)(
  '../../cloudfunctions/fleet-config/ownership.js',
)
it('雲端首次建檔一次、清空不重建、衝突不寫入、錯誤不當空檔', async () => {
  let record: unknown = null
  const doc = {
    get: async () => ({ data: record }),
    update: async ({ data }: { data: object }) => {
      record = { ...(record as object), ...data }
      return { stats: { updated: 1 } }
    },
    set: async ({ data }: { data: unknown }) => {
      record = data
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  const run = (payload: object, owner = 'u') => ownership(db, owner, payload)
  expect((await run({}, '')).ok).toBe(false)
  const { data } = await run({})
  expect(data.owned.length).toBe(228)
  const save = { ...data, owned: [] }
  expect((await run(save, 'other')).ok).toBe(false)
  expect((await run({ ...save, owned: ['officer_wo_offline_calix'] })).ok).toBe(false)
  expect((await run(save)).ok).toBe(true)
  expect((await run(save)).code).toBe('conflict')
  expect((await run({})).data.owned).toEqual([])
  record = {}
  await expect(run({})).rejects.toThrow()
  doc.get = () => Promise.reject(new Error('讀取失敗'))
  await expect(run({})).rejects.toThrow()
})

it('微信附加資料不會把讀取誤判為寫入，也不會改變身分或存入持有名單', async () => {
  let stored: unknown = null
  const doc = {
    get: async () => ({ data: stored }),
    update: async ({ data }: { data: object }) => {
      stored = { ...(stored as object), ...data }
      return { stats: { updated: 1 } }
    },
    set: async ({ data }: { data: unknown }) => {
      stored = data
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  const meta = { userInfo: { openId: 'client-supplied', appId: 'unknown' } }
  const read = await ownership(db, 'trusted', meta)
  expect(read.ok).toBe(true)
  expect(read.data.owned).toHaveLength(228)
  expect((await ownership(db, 'trusted', { ...meta, owned: [] })).code).toBe('invalid-state')
  const save = await ownership(db, 'trusted', { ...read.data, owned: [], ...meta })
  expect(save.ok).toBe(true)
  expect(stored).not.toHaveProperty('userInfo')
  expect((await ownership(db, 'trusted', {})).data).toEqual({ ...read.data, version: 2, owned: [] })
  expect((await ownership(db, null, meta)).code).toBe('unauthenticated')
})

it('交易內只有明確文件不存在可建檔，其他相同錯誤碼不得當成首次讀取', async () => {
  const failure = {
    errCode: -501001,
    message: 'document.get:fail -501001 resource system error. Permission denied',
  }
  const writes: unknown[] = []
  const doc = {
    get: async () => {
      throw failure
    },
    set: async ({ data }: { data: unknown }) => {
      writes.push(data)
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  await expect(ownership(db, 'trusted', {})).rejects.toBe(failure)
  expect(writes).toHaveLength(0)
  failure.message = 'document.get:fail -501001 resource system error. Document not found'
  const result = await ownership(db, 'trusted', { userInfo: {} })
  expect(result.data.owned).toHaveLength(228)
  expect(writes).toEqual([{ ...result.data, schemaVersion: 1 }])
})

it('升級前只持有拉希德仍可讀取其他人物，不自動寫回，也不能再次跳過伊歐琳前置', async () => {
  let stored: unknown = null
  const doc = {
    get: async () => ({ data: stored }),
    update: async ({ data }: { data: object }) => {
      stored = { ...(stored as object), ...data }
      return { stats: { updated: 1 } }
    },
    set: async ({ data }: { data: unknown }) => {
      stored = data
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  const { data } = await ownership(db, 'trusted', {})
  const old = { ...data, owned: ['officer_chast089', 'officer_chasbd021'] }
  stored = old
  expect((await ownership(db, 'trusted', {})).data.owned).toEqual(['officer_chast089'])
  expect(stored).toBe(old)
  expect((await ownership(db, 'trusted', old)).code).toBe('invalid-state')
  expect(
    (await ownership(db, 'trusted', { ...old, owned: [...old.owned, 'officer_chasab012'] })).ok,
  ).toBe(true)
})

it('舊名單預設普通人物全選，接受有效取消，拒絕越界，舊版保存不會洗掉新選擇', async () => {
  let stored: unknown = null
  const doc = {
    get: async () => ({ data: stored }),
    update: async ({ data }: { data: object }) => {
      stored = { ...(stored as object), ...data }
      return { stats: { updated: 1 } }
    },
    set: async ({ data }: { data: unknown }) => {
      stored = data
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  const run = (payload: object) => ownership(db, 'trusted', payload)
  const { data } = await run({})
  const old = { key: data.key, version: data.version, known: data.known, owned: [] }
  stored = old
  const upgraded = (await run({})).data
  expect(upgraded.owned).toEqual([])
  expect(upgraded.regularExcluded).toEqual([])
  expect(stored).toBe(old)
  const id = 'officer_chacbb028'
  for (const excluded of [[id, id], ['missing'], ['officer_chast089'], null])
    expect((await run({ ...old, regularExcluded: excluded })).code).toBe('invalid-state')
  const updated = await run({ ...old, regularExcluded: [id] })
  expect(updated.data.regularExcluded).toEqual([id])
  expect((await run({ ...old, version: 2 })).data.regularExcluded).toEqual([id])
  expect((await run({})).data.regularExcluded).toEqual([id])
  expect((await run({ ...old, version: 3, regularExcluded: [] })).data.regularExcluded).toEqual([])
})
it('相容的 v1 擴充欄位只留在伺服端，舊端修改不洗掉已取消人物或其他業務資料', async () => {
  const records = new Map<string, Record<string, unknown>>()
  const patches: object[] = []
  const db = {
    runTransaction: (run: CallableFunction) =>
      run({
        collection: () => ({
          doc: (key: string) => ({
            get: async () => ({ data: records.get(key) ?? null }),
            set: async ({ data }: { data: Record<string, unknown> }) => {
              records.set(key, structuredClone(data))
            },
            update: async ({ data }: { data: object }) => {
              patches.push({ ...data })
              Object.assign(records.get(key)!, data)
              return { stats: { updated: 1 } }
            },
          }),
        }),
      }),
  }
  const a = await ownership(db, 'a', {})
  const b = await ownership(db, 'b', {})
  const row = records.get(a.data.key)!
  delete row.schemaVersion
  row.future = { flags: [1, 2] }
  row.regularExcluded = ['officer_chacbb028']
  const old = {
    key: a.data.key,
    version: 1,
    known: a.data.known,
    owned: [],
    future: { flags: [] },
    injected: 'no',
  }
  const save = await ownership(db, 'a', old)
  expect(save.data).toMatchObject({ version: 2, regularExcluded: ['officer_chacbb028'] })
  expect(save.data).not.toHaveProperty('future')
  expect(records.get(a.data.key)).toMatchObject({
    schemaVersion: 1,
    version: 2,
    future: { flags: [1, 2] },
    regularExcluded: ['officer_chacbb028'],
  })
  expect(records.get(a.data.key)).not.toHaveProperty('injected')
  expect((await ownership(db, 'a', old)).code).toBe('conflict')
  expect((await ownership(db, 'b', { ...old, version: 2 })).ok).toBe(false)
  expect((await ownership(db, 'b', {})).data).toEqual(b.data)
  expect(patches).toHaveLength(1)
  expect(Object.keys(patches[0]!).sort()).toEqual(['known', 'owned', 'schemaVersion', 'version'])
})

it('遇到較新或無效的格式版本不讀為空檔、不覆蓋，也不能由客戶端升級', async () => {
  let row: Record<string, unknown> | null = null
  let writes = 0
  const save = async ({ data }: { data: Record<string, unknown> }) => {
    writes++
    row = data
  }
  const db = {
    runTransaction: (run: CallableFunction) =>
      run({
        collection: () => ({
          doc: () => ({ get: async () => ({ data: row }), set: save, update: save }),
        }),
      }),
  }
  const { data } = await ownership(db, 'owner', {})
  for (const schemaVersion of [2, null, '1', 0]) {
    row = { ...data, schemaVersion }
    expect((await ownership(db, 'owner', {})).code).toBe('invalid-state')
    expect((await ownership(db, 'owner', data)).code).toBe('invalid-state')
    row = { ...data }
    expect((await ownership(db, 'owner', { ...data, schemaVersion })).code).toBe('invalid-state')
  }
  expect(writes).toBe(1)
})

it('交易更新數量不明或版本已達上限時不能回報成功', async () => {
  let row: Record<string, unknown> | null = null
  let result: unknown
  let patches = 0
  const db = {
    runTransaction: (run: CallableFunction) =>
      run({
        collection: () => ({
          doc: () => ({
            get: async () => ({ data: row }),
            set: async ({ data }: { data: Record<string, unknown> }) => {
              row = data
            },
            update: async () => {
              patches++
              return result
            },
          }),
        }),
      }),
  }
  const { data } = await ownership(db, 'owner', {})
  for (result of [undefined, { stats: { updated: 0 } }, { stats: { updated: 2 } }]) {
    await expect(ownership(db, 'owner', data)).rejects.toThrow('持有名單寫入結果不明')
  }
  row = { ...data, version: Number.MAX_SAFE_INTEGER }
  expect((await ownership(db, 'owner', row)).code).toBe('invalid-state')
  expect(patches).toBe(3)
})

it('手動模式只讀不建檔，第一份名單也按身分和版本競爭', async () => {
  let record: unknown = null
  const doc = {
    get: async () => ({ data: record }),
    set: async ({ data }: { data: unknown }) => {
      record = data
    },
  }
  const db = {
    runTransaction: (fn: CallableFunction) => fn({ collection: () => ({ doc: () => doc }) }),
  }
  const read = await ownership(db, 'owner', { manual: true })
  expect(record).toBeNull()
  expect(read.data.version).toBe(0)
  const write = { ...read.data, manual: true, owned: [] }
  expect((await ownership(db, 'other', write)).ok).toBe(false)
  expect((await ownership(db, 'owner', write)).data.version).toBe(1)
  expect((await ownership(db, 'owner', write)).code).toBe('conflict')
  expect((await ownership(db, 'owner', {})).data.owned).toEqual([])
})

it('未上傳的本機草稿回前台只確認同一身分，不查名單；不同身分仍讀自己的記錄', async () => {
  let reads = 0
  const db = {
    runTransaction: (fn: CallableFunction) =>
      fn({
        collection: () => ({
          doc: () => ({
            get: async () => {
              reads++
              return { data: null }
            },
          }),
        }),
      }),
  }
  const first = await ownership(db, 'a', { manual: true })
  const resume = { manual: true, resumeKey: first.data.key }
  expect(await ownership(db, 'a', resume)).toEqual({
    ok: true,
    data: { confirmedKey: first.data.key },
  })
  expect(reads).toBe(1)
  const other = await ownership(db, 'b', resume)
  expect(other.data.key).not.toBe(first.data.key)
  expect(reads).toBe(2)
  expect((await ownership(db, null, resume)).ok).toBe(false)
})
