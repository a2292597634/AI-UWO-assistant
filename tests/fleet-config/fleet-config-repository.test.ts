import { describe, expect, it, vi } from 'vitest'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'
import { fleetNameKey, inspectFleetInventory } from '../../tools/release/fleet-index'

/* eslint-disable @typescript-eslint/no-require-imports */
const { createFleetConfigService } =
  require('../../cloudfunctions/fleet-config/fleet-config-service') as {
    createFleetConfigService: (repo: FleetConfigRepository) => {
      dispatch(action: string, payload: object, ownerUid: string): Promise<unknown>
    }
  }
const { createRepository, getStoredScope } =
  require('../../cloudfunctions/fleet-config/fleet-config-repository') as {
    createRepository: (db: FakeDatabase) => FleetConfigRepository
    getStoredScope: (record: StoredRecord) => 'battle' | 'adventure' | 'unclassified'
  }
/* eslint-enable @typescript-eslint/no-require-imports */

interface StoredRecord {
  _id?: string
  ownerUid: string
  configId: string
  name: string
  normalizedName?: string
  scope?: 'battle' | 'adventure' | 'unclassified'
  [key: string]: unknown
}

interface QueryResult {
  data: StoredRecord[]
}

interface FakeDocument {
  get(): Promise<{ data?: StoredRecord }>
  set(options: { data: StoredRecord }): Promise<void>
  update(options: { data: Partial<StoredRecord> }): Promise<{ stats: { updated: number } }>
  remove(): Promise<{ stats: { removed: number } }>
}

interface FakeCollection {
  where(filter: Record<string, unknown>): FakeQuery
  doc(id: string): FakeDocument
  add(options: { data: StoredRecord }): Promise<{ _id: string }>
}

interface FakeQuery {
  limit(count: number): FakeQuery
  get(): Promise<QueryResult>
  count(): Promise<{ total: number }>
  update(options: { data: Partial<StoredRecord> }): Promise<{ stats: { updated: number } }>
  remove(): Promise<{ stats: { removed: number } }>
}

interface FakeTransaction {
  collection(name: string): FakeCollection
}

interface FakeDatabase {
  collection(name: string): FakeCollection
  createCollection(name: string): Promise<void>
  runTransaction<T>(callback: (transaction: FakeTransaction) => Promise<T>): Promise<T>
}

interface FleetConfigRepository {
  findByOwnerAndId(ownerUid: string, configId: string): Promise<StoredRecord | null>
  listByOwner(
    ownerUid: string,
    scope?: 'battle' | 'adventure' | 'unclassified',
  ): Promise<StoredRecord[]>
  insert(record: StoredRecord): Promise<StoredRecord>
  insertWithConstraints(
    record: StoredRecord,
    maxConfigsPerScope: number,
  ): Promise<
    { ok: true; data: StoredRecord } | { ok: false; code: 'duplicate-name' | 'limit-reached' }
  >
  renameIfVersionAndNameAvailable(
    ownerUid: string,
    configId: string,
    expectedVersion: number,
    name: string,
    normalizedName: string,
    scope: 'battle' | 'adventure',
  ): Promise<
    | { ok: true; data: StoredRecord }
    | { ok: false; code: 'not-found' | 'conflict' | 'duplicate-name' }
  >
  updateIfVersion(
    ownerUid: string,
    configId: string,
    expectedVersion: number,
    patch: Record<string, unknown>,
  ): Promise<StoredRecord | null>
  deleteByOwnerAndId(ownerUid: string, configId: string, expectedVersion: number): Promise<boolean>
  classifyIfVersionAndConstraints(
    ownerUid: string,
    configId: string,
    expectedVersion: number,
    targetScope: 'battle' | 'adventure',
    maxConfigsPerScope: number,
  ): Promise<
    | { ok: true; data: StoredRecord }
    | {
        ok: false
        code: 'not-found' | 'conflict' | 'invalid-state' | 'duplicate-name' | 'limit-reached'
      }
  >
}

function createFakeDatabase(
  options: {
    lockReadError?: unknown
    transactionOnly?: boolean
    createCollectionError?: unknown
    documentUpdateNoop?: boolean
    uniqueKeys?: readonly (readonly string[])[]
  } = {},
): FakeDatabase {
  const collections = new Map<string, Map<string, StoredRecord>>()
  let nextId = 0
  let transactionTail = Promise.resolve()

  const getCollectionData = (name: string) => {
    const existing = collections.get(name)
    if (existing) return existing
    const created = new Map<string, StoredRecord>()
    collections.set(name, created)
    return created
  }

  const createCollection = (name: string, inTransaction = false): FakeCollection => {
    const collectionData = getCollectionData(name)
    // 僅模擬這次遷移涉及的新增、改名與分類。交易內的業務判重仍由真實倉儲處理。
    const checkKeys = (candidate: StoredRecord, exceptId?: string) => {
      if (name !== 'fleet_configs') return
      for (const fields of options.uniqueKeys ?? []) {
        for (const [id, record] of collectionData) {
          if (id !== exceptId && fields.every((k) => record[k] === candidate[k]))
            throw Error('唯一鍵衝突')
        }
      }
    }
    const makeQuery = (filter: Record<string, unknown>, maxResults?: number): FakeQuery => ({
      limit(count) {
        return makeQuery(filter, count)
      },
      async get() {
        const matches = [...collectionData.values()].filter((record) =>
          Object.entries(filter).every(([field, expected]) => record[field] === expected),
        )
        return { data: maxResults === undefined ? matches : matches.slice(0, maxResults) }
      },
      async count() {
        const result = await this.get()
        return { total: result.data.length }
      },
      async update({ data: patch }) {
        const matches = [...collectionData.values()].filter((record) =>
          Object.entries(filter).every(([field, expected]) => record[field] === expected),
        )
        for (const record of matches) {
          Object.assign(record, patch)
        }
        return { stats: { updated: matches.length } }
      },
      async remove() {
        const matches = [...collectionData.values()].filter((record) =>
          Object.entries(filter).every(([field, expected]) => record[field] === expected),
        )
        for (const record of matches) {
          collectionData.delete(record._id ?? '')
        }
        return { stats: { removed: matches.length } }
      },
    })

    return {
      where(filter) {
        if (inTransaction) {
          throw new Error('CloudBase transaction does not support where()')
        }
        return makeQuery(filter)
      },
      doc(id) {
        return {
          async get() {
            if (
              name === 'fleet_config_owner_locks' &&
              !collectionData.has(id) &&
              options.lockReadError &&
              (inTransaction || !options.transactionOnly)
            )
              throw options.lockReadError
            return { data: collectionData.get(id) }
          },
          async set({ data: record }) {
            collectionData.set(id, { ...record, _id: id })
          },
          async update({ data: patch }) {
            const record = collectionData.get(id)
            if (!record) return { stats: { updated: 0 } }
            if (options.documentUpdateNoop) return { stats: { updated: 0 } }
            checkKeys({ ...record, ...patch }, id)
            Object.assign(record, patch)
            return { stats: { updated: 1 } }
          },
          async remove() {
            const removed = collectionData.delete(id)
            return { stats: { removed: removed ? 1 : 0 } }
          },
        }
      },
      async add({ data: record }) {
        checkKeys(record)
        const id = `doc_${nextId++}`
        collectionData.set(id, { ...record, _id: id })
        return { _id: id }
      },
    }
  }

  return {
    collection(name) {
      return createCollection(name)
    },
    async createCollection() {
      if (options.createCollectionError) throw options.createCollectionError
    },
    async runTransaction<T>(callback: (transaction: FakeTransaction) => Promise<T>): Promise<T> {
      const previous = transactionTail
      let release!: () => void
      transactionTail = new Promise<void>((resolve) => {
        release = resolve
      })
      await previous
      try {
        return await callback({
          collection: (name) => createCollection(name, true),
        })
      } finally {
        release()
      }
    },
  }
}

function makeRecord(
  ownerUid: string,
  configId: string,
  name: string,
  scope: 'battle' | 'adventure' = 'battle',
): StoredRecord {
  return {
    ownerUid,
    configId,
    name,
    normalizedName: name.trim(),
    scope,
    version: 1,
  }
}

describe('配隊名稱索引切換演練', () => {
  const oldKey = ['ownerUid', 'normalizedName']
  const original = makeRecord('owner', 'B', '主力', 'battle')
  const second = makeRecord('owner', 'A', '主力', 'adventure')
  it.each([false, true])(
    '舊唯一鍵仍在時，即使新約束存在也不能跨分類同名，新鍵並存=%s',
    async (dual) => {
      const repo = createRepository(
        createFakeDatabase({ uniqueKeys: dual ? [oldKey, fleetNameKey] : [oldKey] }),
      )
      await repo.insertWithConstraints(original, 10)
      await expect(repo.insertWithConstraints(second, 10)).rejects.toThrow('唯一鍵衝突')
      await repo.insertWithConstraints({ ...second, name: '備用', normalizedName: '備用' }, 10)
      await expect(
        repo.renameIfVersionAndNameAvailable('owner', 'A', 1, '主力', '主力', 'adventure'),
      ).rejects.toThrow('唯一鍵衝突')
      expect((await repo.findByOwnerAndId('owner', 'A'))?.name).toBe('備用')
    },
  )
  it('三欄唯一鍵允許跨類別同名，同類別併發只成功一次，改回舊鍵前要重查', async () => {
    const repo = createRepository(createFakeDatabase({ uniqueKeys: [fleetNameKey] }))
    const inventory = async () => {
      const rows = await repo.listByOwner('owner')
      return inspectFleetInventory({ complete: true, total: rows.length, rows })
    }
    await repo.insertWithConstraints(original, 10)
    expect((await inventory()).canRestoreOldKey).toBe(true)
    const attempts = await Promise.all([
      repo.insertWithConstraints(second, 10),
      repo.insertWithConstraints({ ...second, configId: 'A2', name: ' 主力 ' }, 10),
    ])
    expect(attempts.filter((x) => x.ok)).toHaveLength(1)
    expect(attempts.filter((x) => !x.ok)).toEqual([{ ok: false, code: 'duplicate-name' }])
    expect((await inventory()).canRestoreOldKey).toBe(false)
    expect(
      (await repo.renameIfVersionAndNameAvailable('owner', 'A', 1, '備用', '備用', 'adventure')).ok,
    ).toBe(true)
    expect((await inventory()).canRestoreOldKey).toBe(true)
    await repo.insert({ ...makeRecord('owner', 'L', '主力'), scope: undefined })
    expect((await repo.listByOwner('owner', 'unclassified')).map((row) => row.configId)).toEqual([
      'L',
    ])
    expect(await repo.classifyIfVersionAndConstraints('owner', 'L', 1, 'battle', 10)).toEqual({
      ok: false,
      code: 'duplicate-name',
    })
    expect((await repo.classifyIfVersionAndConstraints('owner', 'L', 1, 'adventure', 10)).ok).toBe(
      true,
    )
    expect((await inventory()).canRestoreOldKey).toBe(false)
  })
})

describe('Fleet config repository atomic constraints', () => {
  it.each([
    {
      transactionOnly: true,
      lockReadError: {
        errCode: -501001,
        message: 'document.get:fail -501001 resource system error. Document not found',
      },
    },
    {
      transactionOnly: false,
      lockReadError: {
        errCode: -1,
        message: 'document.get:fail document with _id owner_new-user does not exist',
      },
    },
  ])('首次保存缺少配置鎖時可建立並重讀，後續仍限制重名 %j', async (options) => {
    const repo = createRepository(createFakeDatabase(options))
    const record = makeRecord('new-user', 'first', '六船聯算')
    await expect(repo.insertWithConstraints(record, 10)).resolves.toMatchObject({ ok: true })
    await expect(repo.listByOwner('new-user', 'battle')).resolves.toMatchObject([record])
    await expect(repo.insertWithConstraints({ ...record, configId: 'next' }, 10)).resolves.toEqual({
      ok: false,
      code: 'duplicate-name',
    })
  })

  it.each([
    { errCode: -501001, message: 'document.get:fail -501001 resource system error. Access denied' },
    { errCode: -1, message: 'document.get:fail document with _id owner_other does not exist' },
  ])('不可略過其他配置鎖讀取錯誤 %j', async (lockReadError) => {
    const repo = createRepository(createFakeDatabase({ lockReadError, transactionOnly: true }))
    await expect(
      repo.insertWithConstraints(makeRecord('new-user', 'first', '六船聯算'), 10),
    ).rejects.toBe(lockReadError)
    await expect(repo.listByOwner('new-user')).resolves.toEqual([])
  })

  it.each([
    { code: 'ResourceUnavailable.ResourceExist' },
    { errCode: 'ResourceUnavailable.ResourceExist' },
    { code: 'UNKNOWN', errCode: 'DATABASE_COLLECTION_ALREADY_EXIST' },
    { code: 'UNKNOWN', errCode: 'DATABASE_COLLECTION_ALREADY_EXISTS' },
    { code: 'UNKNOWN', errCode: 'ResourceUnavailable.ResourceExist' },
    {
      errCode: -501001,
      message:
        'createCollection:fail -501001 resource system error. Table exist. Please check your request, but if the problem cannot be solved, contact us.',
    },
  ])('建立集合時任一欄位命中精確已存在碼就繼續查詢：%j', async (error) => {
    const repo = createRepository(createFakeDatabase({ createCollectionError: error }))
    await expect(repo.listByOwner('owner_a', 'battle')).resolves.toEqual([])
  })

  it.each([
    { code: 'PERMISSION_DENIED', errCode: -1 },
    { errCode: -1, message: 'collection already exists' },
    { code: 'ResourceUnavailable.Other' },
    {
      errCode: -501001,
      message: 'createCollection:fail -501001 resource system error. Access denied.',
    },
  ])('建立集合時未命中精確碼必須保留失敗：%j', async (error) => {
    const repo = createRepository(createFakeDatabase({ createCollectionError: error }))
    await expect(repo.listByOwner('owner_a', 'battle')).rejects.toBe(error)
  })

  it('忽略 CloudBase 已存在集合的數值 errCode 並繼續查詢', async () => {
    const repo = createRepository(
      createFakeDatabase({
        createCollectionError: {
          errCode: -1,
          code: 'DATABASE_COLLECTION_ALREADY_EXIST',
        },
      }),
    )

    await expect(repo.listByOwner('owner_a', 'battle')).resolves.toEqual([])
  })

  it('缺少 scope 的舊記錄視為 unclassified', () => {
    const legacy = makeRecord('owner_a', 'cfg_legacy', '舊配置')
    delete legacy.scope
    expect(getStoredScope(legacy)).toBe('unclassified')
  })

  it('allows only one concurrent insert with the same owner and name', async () => {
    const repo = createRepository(createFakeDatabase())

    const results = await Promise.all([
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '並發同名'), 10),
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_2', '  並發同名  '), 10),
    ])

    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, code: 'duplicate-name' }])
  })

  it('enforces normalized-name uniqueness and owner isolation', async () => {
    const repo = createRepository(createFakeDatabase())

    const first = await repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '主力艦隊'), 10)
    const duplicate = await repo.insertWithConstraints(
      makeRecord('owner_a', 'cfg_2', '  主力艦隊  '),
      10,
    )
    const otherOwner = await repo.insertWithConstraints(
      makeRecord('owner_b', 'cfg_3', '主力艦隊'),
      10,
    )

    expect(first.ok).toBe(true)
    expect(duplicate).toEqual({ ok: false, code: 'duplicate-name' })
    expect(otherOwner.ok).toBe(true)
  })

  it('不同 scope 可以使用相同名稱，但同 scope 仍拒絕重名', async () => {
    const repo = createRepository(createFakeDatabase())

    const battle = await repo.insertWithConstraints(
      makeRecord('owner_a', 'cfg_battle', '主力艦隊', 'battle'),
      10,
    )
    const adventure = await repo.insertWithConstraints(
      makeRecord('owner_a', 'cfg_adventure', '主力艦隊', 'adventure'),
      10,
    )
    const duplicate = await repo.insertWithConstraints(
      makeRecord('owner_a', 'cfg_duplicate', '主力艦隊', 'battle'),
      10,
    )

    expect(battle.ok).toBe(true)
    expect(adventure.ok).toBe(true)
    expect(duplicate).toEqual({ ok: false, code: 'duplicate-name' })
  })

  it('enforces the 10-record limit independently for each scope', async () => {
    const repo = createRepository(createFakeDatabase({ uniqueKeys: [fleetNameKey] }))
    for (let i = 0; i < 10; i++) {
      const result = await repo.insertWithConstraints(
        makeRecord('owner_a', `cfg_${i}`, `配置${i}`),
        10,
      )
      expect(result.ok).toBe(true)
    }

    for (let i = 0; i < 10; i++) {
      const result = await repo.insertWithConstraints(
        makeRecord('owner_a', `adventure_${i}`, `冒險${i}`, 'adventure'),
        10,
      )
      expect(result.ok).toBe(true)
    }

    const results = await Promise.all([
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_20', '第11個'), 10),
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_21', '第12個'), 10),
    ])

    expect(results).toEqual([
      { ok: false, code: 'limit-reached' },
      { ok: false, code: 'limit-reached' },
    ])

    const adventureOverflow = await repo.insertWithConstraints(
      makeRecord('owner_a', 'adventure_10', '冒險11', 'adventure'),
      10,
    )
    expect(adventureOverflow).toEqual({ ok: false, code: 'limit-reached' })
  })

  it('protects rename uniqueness inside the owner transaction', async () => {
    const repo = createRepository(createFakeDatabase())
    await repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '配置A'), 10)
    await repo.insertWithConstraints(makeRecord('owner_a', 'cfg_2', '配置B'), 10)

    const result = await repo.renameIfVersionAndNameAvailable(
      'owner_a',
      'cfg_2',
      1,
      '配置A',
      '配置A',
      'battle',
    )

    expect(result).toEqual({ ok: false, code: 'duplicate-name' })
  })
})

describe('配置摘要隔離', () => {
  const stamp = '2020-01-01T00:00:00.000Z'
  const row = (id: string, patch: Partial<StoredRecord> = {}) => ({
    ...makeRecord('owner_a', id, '配置' + id),
    lastUsedAt: stamp,
    updatedAt: stamp,
    ...patch,
  })

  async function prepare(records: StoredRecord[]) {
    const db = createFakeDatabase()
    const configs = db.collection('fleet_configs')
    for (const [index, data] of records.entries()) await configs.doc(String(index)).set({ data })
    const repo = createRepository(db)
    const service = createFleetConfigService(repo)
    const list = (scope: string) =>
      scope === 'unclassified'
        ? service.dispatch('listUnclassifiedConfigs', {}, 'owner_a')
        : service.dispatch('listMyConfigs', { scope }, 'owner_a')
    return { configs, repo, list }
  }

  it.each(['battle', 'adventure', 'unclassified'] as const)(
    '%s 只隔離無法顯示的摘要，保留可見順序、原始存檔和其他分類',
    async (scope) => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const stored = scope === 'unclassified' ? undefined : scope
      const other = scope === 'battle' ? 'adventure' : 'battle'
      const recent = '2026-01-01T00:00:00.000Z'
      const { configs, list } = await prepare([
        row('舊', { scope: stored, schemaVersion: 2 }),
        row('壞時間', { scope: stored, updatedAt: 123 }),
        row('壞版本', { scope: stored, version: 0 }),
        row('空時間', { scope: stored, updatedAt: '' }),
        row('缺時間', { scope: stored, lastUsedAt: undefined }),
        row('無名稱', { scope: stored, name: '' }),
        row('無編號', { scope: stored, configId: '' }),
        row('新', { scope: stored, updatedAt: recent, version: 3 }),
        row('別類', { scope: other }),
        row('別人', { scope: stored, ownerUid: 'owner_b' }),
      ])
      const before = structuredClone(await configs.where({}).get())
      await expect(list(scope)).resolves.toEqual({
        ok: true,
        data: [
          {
            configId: '新',
            name: '配置新',
            scope,
            version: 3,
            updatedAt: recent,
            lastUsedAt: stamp,
          },
          {
            configId: '舊',
            name: '配置舊',
            scope,
            version: 1,
            updatedAt: stamp,
            lastUsedAt: stamp,
          },
        ],
      })
      expect(warning.mock.calls).toEqual([
        ['[fleet-config] invalid-summary', { scope, skipped: 6 }],
      ])
      await expect(list(other)).resolves.toMatchObject({ ok: true, data: [{ configId: '別類' }] })
      expect(await configs.where({}).get()).toEqual(before)
    },
  )

  it('分類全壞時回報錯誤，未分類全壞也不阻斷另一分類', async () => {
    const { list } = await prepare([
      row('壞', { version: 0 }),
      row('舊', { scope: undefined, lastUsedAt: 1 }),
      row('好', { scope: 'adventure' }),
    ])
    await expect(list('battle')).resolves.toMatchObject({ ok: false, code: 'invalid-state' })
    await expect(list('adventure')).resolves.toMatchObject({ ok: true, data: [{ configId: '好' }] })
    await expect(list('unclassified')).resolves.toEqual({ ok: true, data: [] })
  })

  it('當前分類全壞也須保留未分類舊檔的入口', async () => {
    const { list } = await prepare([row('壞', { version: 0 }), row('舊', { scope: undefined })])
    await expect(list('battle')).resolves.toEqual({ ok: true, data: [] })
    await expect(list('unclassified')).resolves.toMatchObject({
      ok: true,
      data: [{ configId: '舊' }],
    })
  })

  it('只有損壞的未分類記錄時，不能把清單當成從未保存', async () => {
    const { list } = await prepare([row('舊', { scope: undefined, version: 0 })])
    await expect(list('adventure')).resolves.toMatchObject({ ok: false, code: 'invalid-state' })
  })

  it('摘要隱藏不解除同名約束，也不釋放配置名額', async () => {
    const { repo, list } = await prepare([
      row('壞', { version: 0 }),
      ...Array.from({ length: 8 }, (_, i) => row(String(i))),
    ])
    await list('battle')
    await expect(
      repo.insertWithConstraints(row('新', { name: '配置壞', normalizedName: '配置壞' }), 10),
    ).resolves.toEqual({ ok: false, code: 'duplicate-name' })
    await expect(repo.insertWithConstraints(row('新'), 10)).resolves.toMatchObject({ ok: true })
    await expect(repo.insertWithConstraints(row('超額'), 10)).resolves.toEqual({
      ok: false,
      code: 'limit-reached',
    })
  })
})

describe.each(['loadConfig', 'setLastUsedConfig'])('%s 最近使用時間', (action) => {
  const stamp = '2020-01-01T00:00:00.000Z'

  async function prepare(patch: Partial<StoredRecord> = {}) {
    const db = createFakeDatabase()
    const repo = createRepository(db)
    const doc = db.collection('fleet_configs').doc('A')
    const record = {
      ...makeRecord('owner_a', 'cfg_1', '配置A'),
      schemaVersion: 1,
      fleetState: createFleetState(),
      createdAt: stamp,
      updatedAt: stamp,
      lastUsedAt: stamp,
      ...patch,
    }
    await doc.set({ data: record })
    const service = createFleetConfigService(repo)
    const open = (scope = 'battle') =>
      service.dispatch(action, { scope, configId: 'cfg_1' }, 'owner_a')
    return { repo, doc, record, open }
  }

  it.each(['battle', 'adventure'] as const)(
    '%s 只更新使用時間，舊檔可缺少標準名稱',
    async (scope) => {
      const { doc, record, open } = await prepare({ scope, version: 3, normalizedName: undefined })
      const result = await open(scope)
      const saved = (await doc.get()).data!
      expect(saved.lastUsedAt).not.toBe(stamp)
      expect(saved).toEqual({ ...record, _id: 'A', lastUsedAt: saved.lastUsedAt })
      expect(result).toMatchObject({
        ok: true,
        data:
          action === 'loadConfig'
            ? { lastUsedAt: saved.lastUsedAt, version: 3 }
            : { updated: true },
      })
    },
  )

  it.each([
    { schemaVersion: 2 },
    { fleetState: { ships: [], bannedOfficerIds: [] } },
    { version: 0 },
    { normalizedName: '另一配置' },
    { createdAt: '失效' },
    { updatedAt: '' },
    { lastUsedAt: 1 },
    { extra: '客戶端不支援的欄位' },
  ])('壞檔 %j 不得提升為最近使用', async (patch) => {
    const { doc, record, open } = await prepare(patch)
    const result = await open()
    expect((await doc.get()).data).toEqual({ ...record, _id: 'A' })
    expect(result).toMatchObject({ ok: false, code: 'invalid-state' })
  })

  it('未分類舊檔不能直接設為最近使用', async () => {
    const { doc, open } = await prepare({ scope: undefined })
    await expect(open()).resolves.toMatchObject({ ok: false, code: 'not-found' })
    expect((await doc.get()).data?.lastUsedAt).toBe(stamp)
  })

  it.each([null, { version: 2 }, { scope: 'adventure' }, { ownerUid: 'owner_b' }] as const)(
    '讀取後刪除或改成 %j 不得更新或回傳舊版',
    async (patch) => {
      const { repo, doc, record, open } = await prepare()
      const find = repo.findByOwnerAndId
      repo.findByOwnerAndId = async (...args) => {
        const snapshot = await find(...args)
        if (patch) await doc.set({ data: { ...record, ...patch } })
        else await doc.remove()
        return snapshot
      }
      const result = await open()
      expect((await doc.get()).data?.lastUsedAt).toBe(patch ? stamp : undefined)
      expect(result).toMatchObject({ ok: false, code: 'conflict' })
    },
  )
})

describe('Fleet config repository optimistic locking', () => {
  it('returns exactly one update success for two callers using the same version', async () => {
    const db = createFakeDatabase()
    const repo = createRepository(db)
    await repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '配置A'), 10)

    const results = await Promise.all([
      repo.updateIfVersion('owner_a', 'cfg_1', 1, { name: '更新A' }),
      repo.updateIfVersion('owner_a', 'cfg_1', 1, { name: '更新B' }),
    ])

    expect(results.filter((result) => result !== null)).toHaveLength(1)
    expect(results.filter((result) => result === null)).toHaveLength(1)
  })

  it('rejects deleting a stale version', async () => {
    const db = createFakeDatabase()
    const repo = createRepository(db)
    await repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '配置A'), 20)
    await repo.updateIfVersion('owner_a', 'cfg_1', 1, { name: '更新后' })

    await expect(repo.deleteByOwnerAndId('owner_a', 'cfg_1', 1)).resolves.toBe(false)
  })

  it('removes deleted names from the owner lock index', async () => {
    const repo = createRepository(createFakeDatabase())
    await expect(
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_1', '可重用名稱'), 10),
    ).resolves.toMatchObject({ ok: true })

    await expect(repo.deleteByOwnerAndId('owner_a', 'cfg_1', 1)).resolves.toBe(true)
    await expect(
      repo.insertWithConstraints(makeRecord('owner_a', 'cfg_2', '可重用名稱'), 10),
    ).resolves.toMatchObject({ ok: true })
  })

  it('條件更新影響零筆時回報 conflict 而不是成功', async () => {
    const repo = createRepository(createFakeDatabase({ documentUpdateNoop: true }))
    await repo.insert(makeRecord('owner_a', 'cfg_1', '配置A'))

    await expect(
      repo.renameIfVersionAndNameAvailable('owner_a', 'cfg_1', 1, '配置B', '配置B', 'battle'),
    ).resolves.toEqual({ ok: false, code: 'conflict' })
  })

  it('分類舊記錄時檢查版本、scope 上限與名稱唯一性', async () => {
    const db = createFakeDatabase()
    const repo = createRepository(db)
    const legacy = {
      ...makeRecord('owner_a', 'legacy', '主力艦隊'),
      fleetState: { preserved: true },
    }
    delete legacy.scope
    await repo.insert(legacy)

    const result = await repo.classifyIfVersionAndConstraints(
      'owner_a',
      'legacy',
      1,
      'adventure',
      10,
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.scope).toBe('adventure')
      expect(result.data.version).toBe(2)
      expect(result.data.fleetState).toEqual({ preserved: true })
    }
  })

  it('不能將已分類記錄再次分類', async () => {
    const repo = createRepository(createFakeDatabase())
    await repo.insert(makeRecord('owner_a', 'cfg_1', '配置A', 'battle'))

    await expect(
      repo.classifyIfVersionAndConstraints('owner_a', 'cfg_1', 1, 'adventure', 10),
    ).resolves.toEqual({ ok: false, code: 'invalid-state' })
  })
})
