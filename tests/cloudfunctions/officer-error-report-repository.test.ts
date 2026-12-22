import { describe, expect, it } from 'vitest'

/* eslint-disable @typescript-eslint/no-require-imports */
const { createErrorReportRepository } =
  require('../../cloudfunctions/officer-maintenance/error-report-repository') as {
    createErrorReportRepository: (db: FakeDatabase) => ErrorReportRepository
  }
/* eslint-enable @typescript-eslint/no-require-imports */

interface RecordShape {
  _id?: string
  reportId: string
  ownerOpenId: string
  status: string
  revision: number
  updatedAt: string
  [key: string]: unknown
}

interface Query {
  orderBy(name: string, direction: string): Query
  field(keys: Record<string, boolean>): Query
  count(): Promise<{ total: number }>
  skip(count: number): Query
  limit(count: number): Query
  get(): Promise<{ data: RecordShape[] }>
  update(options: { data: Record<string, unknown> }): Promise<{ stats: { updated: number } }>
}

type Cursor = { id: string; updatedAt: string }
interface FakeDatabase {
  command: {
    gt: (s: string) => object
    lt: (s: string) => object
    or: (values: object[]) => object
  }
  readonly reads: {
    order: string
    limit: number
    offset: number
    fields?: Record<string, boolean>
  }[]
  afterRead?: (records: RecordShape[]) => void
  collection(name: string): {
    where(filter: Record<string, unknown>): Query
    add(options: { data: RecordShape }): Promise<{ _id: string }>
  }
  createCollection(name: string): Promise<void>
}

interface ErrorReportRepository {
  insert(record: RecordShape): Promise<RecordShape>
  insertOnce(documentId: string, record: RecordShape): Promise<RecordShape>
  findByReportId(reportId: string): Promise<RecordShape | null>
  listByOwner(ownerOpenId: string): Promise<RecordShape[]>
  readPage(
    filter: Record<string, string>,
    after: Cursor | null,
    limit: number,
  ): Promise<{ items: RecordShape[]; after: Cursor | null }>
  countPending(): Promise<number>
  listByStatus(status: string): Promise<RecordShape[]>
  updateIfCurrent(
    reportId: string,
    revision: number,
    updatedAt: string,
    patch: Record<string, unknown>,
  ): Promise<RecordShape | null>
}

const createFakeDatabase = (seed: RecordShape[] = []): FakeDatabase => {
  const records = seed.map((item) => ({ ...item }))
  const database: FakeDatabase = {
    reads: [],
    command: {
      gt: (value) => ({ gt: value }),
      lt: (value) => ({ lt: value }),
      or: (values) => ({ or: values }),
    },
    async createCollection() {},
    collection() {
      return {
        where(filter) {
          const matches = () =>
            records.filter((record) => {
              const compare = (filter: Record<string, unknown>) =>
                Object.entries(filter).every(([key, value]) => {
                  if (value && typeof value === 'object' && 'gt' in value)
                    return String(record[key]) > String(value.gt)
                  if (value && typeof value === 'object' && 'lt' in value)
                    return String(record[key]) < String(value.lt)
                  return record[key] === value
                })
              return Array.isArray(filter.or) ? filter.or.some(compare) : compare(filter)
            })
          let order = ''
          let fields: Record<string, boolean> | undefined
          const query = (offset = 0, limit = 100): Query => ({
            orderBy(name, dir) {
              order += name + ':' + dir
              return query(offset, limit)
            },
            field(keys) {
              fields = keys
              return query(offset, limit)
            },
            async count() {
              return { total: matches().length }
            },
            skip(count) {
              return query(count, limit)
            },
            limit(count) {
              return query(offset, count)
            },
            async get() {
              database.reads.push({ order, offset, limit, fields })
              const rows = matches()
              if (order === '_id:asc') rows.sort((a, b) => (a._id! < b._id! ? -1 : 1))
              if (order === 'updatedAt:desc_id:asc')
                rows.sort(
                  (a, b) => b.updatedAt.localeCompare(a.updatedAt) || (a._id! < b._id! ? -1 : 1),
                )
              const data = rows
                .slice(offset, offset + limit)
                .map((row) =>
                  fields
                    ? (Object.fromEntries(
                        Object.entries(row).filter(([key]) => fields?.[key]),
                      ) as RecordShape)
                    : { ...row },
                )
              database.afterRead?.(records)
              return { data }
            },
            async update({ data }) {
              const found = matches()
              found.forEach((item) => Object.assign(item, structuredClone(data)))
              return { stats: { updated: found.length } }
            },
          })
          return query()
        },
        async add({ data }) {
          const _id = `doc_${records.length + 1}`
          records.push({ ...structuredClone(data), _id })
          return { _id }
        },
      }
    },
  }
  return database
}

const report = (overrides: Partial<RecordShape> = {}): RecordShape => ({
  _id: 'doc_1',
  reportId: 'report_1',
  ownerOpenId: 'owner_1',
  status: 'pending',
  revision: 1,
  updatedAt: '2026-09-13T00:00:00.000Z',
  ...overrides,
})

describe('錯誤回報儲存庫', () => {
  const numbered = (n: number) =>
    report({
      _id: 'doc_' + String(n).padStart(4, '0'),
      reportId: 'report_' + n,
      description: '完整說明',
      reviewReply: '內文',
      history: [{}],
      supplements: [{}],
      screenshotFileIds: ['file'],
      errorTypes: ['text'],
      officerId: 'a',
    })
  const setup = (size: number) =>
    createFakeDatabase(Array.from({ length: size }, (_, i) => numbered(i + 1)))

  it.each([99, 100, 101, 302])(
    '舊清單 %i 筆同時更新，第一頁首筆移出後未變更回報不漏不重',
    async (size) => {
      const db = setup(size)
      db.afterRead = (rows) => {
        if (db.reads.length === 1) rows[0]!.status = 'accepted'
      }
      const repo = createErrorReportRepository(db)
      const result = await repo.listByStatus('pending')
      expect(new Set(result.map((r) => r.reportId)).size).toBe(size)
      expect(result).toHaveLength(size)
      expect(db.reads.every((r) => r.order === '_id:asc' && !r.offset && r.limit <= 100)).toBe(true)
    },
  )

  it('摘要以唯一鍵翻頁，插入游標前後與移出不影響尚未變動的記錄，無正文、附件及歷史', async () => {
    const db = setup(101)
    const repo = createErrorReportRepository(db)
    db.afterRead = (rows) => {
      if (db.reads.length !== 1) return
      rows[0]!.status = 'fixed'
      rows.unshift(numbered(0))
      rows.push(numbered(105), { ...numbered(106), status: 'accepted' })
    }
    const items: RecordShape[] = []
    let after: Cursor | null = null
    do {
      const page = await repo.readPage({ status: 'pending' }, after, 20)
      expect(page.items.length).toBeLessThanOrEqual(20)
      items.push(...page.items)
      after = page.after
      expect(db.reads.length).toBeLessThanOrEqual(6)
    } while (after)
    expect(items.map((r) => r.reportId)).toEqual([
      ...Array.from({ length: 101 }, (_, i) => 'report_' + (i + 1)),
      'report_105',
    ])
    expect(
      db.reads.every((q) => q.limit === 21 && q.fields?._id && q.order === 'updatedAt:desc_id:asc'),
    ).toBe(true)
    for (const key of [
      'ownerOpenId',
      'description',
      'reviewReply',
      'supplements',
      'history',
      'screenshotFileIds',
    ]) {
      expect(items[0]).not.toHaveProperty(key)
    }
  })

  it('待審沿用更新倒序，同時更新以唯一鍵排序，前頁最後一筆移除後仍能銜接', async () => {
    const db = createFakeDatabase(
      Array.from({ length: 25 }, (_, n) => ({
        ...numbered(n),
        updatedAt:
          n > 20
            ? '2026-12-22T01:02:03.000Z'
            : n < 2
              ? '2026-01-01T00:00:00.000Z'
              : '2026-12-01T00:00:00.000Z',
      })),
    )
    db.afterRead = (rows) => {
      if (db.reads.length === 1) {
        rows[17]!.status = 'accepted'
        rows[23]!.updatedAt = '2026-12-22T01:10:00.000Z'
      }
    }
    const repo = createErrorReportRepository(db)
    const first = await repo.readPage({ status: 'pending' }, null, 20)
    expect(first.items.slice(0, 4).map((r) => r.reportId)).toEqual([
      'report_21',
      'report_22',
      'report_23',
      'report_24',
    ])
    const second = await repo.readPage({ status: 'pending' }, first.after, 20)
    expect(second.items.map((r) => r.reportId)).toEqual([
      'report_18',
      'report_19',
      'report_20',
      'report_0',
      'report_1',
    ])
    expect(second.after).toBeNull()
  })

  it('入口計數僅走 count，查單只讀一筆', async () => {
    const db = setup(101)
    const repo = createErrorReportRepository(db)
    expect(await repo.countPending()).toBe(101)
    expect(db.reads).toHaveLength(0)
    expect(await repo.findByReportId('report_101')).toMatchObject({ reportId: 'report_101' })
    expect(db.reads).toMatchObject([{ limit: 1 }])
  })
  it('按擁有者與狀態隔離並以更新時間倒序排列', async () => {
    const repo = createErrorReportRepository(
      createFakeDatabase([
        report(),
        report({ _id: 'doc_2', reportId: 'report_2', updatedAt: '2026-09-14T00:00:00.000Z' }),
        report({ _id: 'doc_3', reportId: 'report_3', ownerOpenId: 'owner_2' }),
      ]),
    )

    await expect(repo.listByOwner('owner_1')).resolves.toMatchObject([
      { reportId: 'report_2' },
      { reportId: 'report_1' },
    ])
    await expect(repo.listByStatus('pending')).resolves.toHaveLength(3)
  })

  it('交易首次建單相容空資料與兩種缺文件訊息；其他錯誤不能寫入', async () => {
    const id = '0123456789abcdef0123456789abcdef'
    const notFound = (code: number, message: string) =>
      Object.assign(new Error(message), { errCode: code })
    const pg = 'document.get:fail -501001 resource system error. Document not found'
    for (const initial of [
      null,
      notFound(-501001, pg),
      notFound(-1, `document.get:fail document with _id ${id} does not exist`),
      notFound(-501001, pg + '; permission denied'),
    ]) {
      let row: RecordShape | undefined
      let writes = 0
      const document = {
        get: async () => {
          if (!row && initial) throw initial
          return { data: row ?? null }
        },
        set: async ({ data }: { data: RecordShape }) => {
          writes++
          row = data
        },
      }
      const tx = { collection: () => ({ doc: () => document }) }
      const db = {
        ...createFakeDatabase(),
        runTransaction: (work: (value: typeof tx) => unknown) => work(tx),
      }
      const repo = createErrorReportRepository(db)
      if (initial?.message.endsWith('permission denied')) {
        await expect(repo.insertOnce(id, report())).rejects.toBe(initial)
        expect(writes).toBe(0)
      } else {
        await expect(repo.insertOnce(id, report())).resolves.toMatchObject({ reportId: 'report_1' })
        await expect(repo.insertOnce(id, report({ reportId: 'another' }))).resolves.toMatchObject({
          reportId: 'report_1',
        })
        expect(writes).toBe(1)
      }
    }
  })

  it('只在 reportId、revision 與 updatedAt 同時匹配時更新', async () => {
    const repo = createErrorReportRepository(createFakeDatabase([report()]))

    await expect(
      repo.updateIfCurrent('report_1', 1, 'stale', { status: 'accepted' }),
    ).resolves.toBeNull()
    await expect(
      repo.updateIfCurrent('report_1', 1, '2026-09-13T00:00:00.000Z', {
        status: 'accepted',
      }),
    ).resolves.toMatchObject({ status: 'accepted', revision: 2 })
  })
})
