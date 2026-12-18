import { it, expect } from 'vitest'
import { createRequire } from 'node:module'
const { ownership } = createRequire(import.meta.url)(
  '../../cloudfunctions/fleet-config/ownership.js',
)
it('雲端首次建檔一次、清空不重建、衝突不寫入、錯誤不當空檔', async () => {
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
  expect(writes).toEqual([result.data])
})

it('升級前只持有拉希德仍可讀取其他人物，不自動寫回，也不能再次跳過伊歐琳前置', async () => {
  let stored: unknown = null
  const doc = {
    get: async () => ({ data: stored }),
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
