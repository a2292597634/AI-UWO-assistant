import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { localReferences } from '../../tools/release/officer-references'

/* eslint-disable @typescript-eslint/no-require-imports */
const { createErrorReportService } =
  require('../../cloudfunctions/officer-maintenance/error-report-service') as {
    createErrorReportService: (
      repo: ReturnType<typeof createMemoryRepo>,
      options: { cloud?: object; adminOpenIds: Set<string>; officerIds: Set<string> },
    ) => {
      dispatch(
        action: string,
        payload: Record<string, unknown>,
        openid: string | null,
      ): Promise<Result>
    }
  }
/* eslint-enable @typescript-eslint/no-require-imports */

interface StoredRecord extends Record<string, unknown> {
  reportId: string
  ownerOpenId: string
  status: string
  revision: number
  updatedAt: string
}

interface Result {
  ok: boolean
  code?: string
  data?: StoredRecord | StoredRecord[]
}

function createMemoryRepo() {
  const records: StoredRecord[] = []
  return {
    records,
    async insert(record: StoredRecord) {
      records.push(structuredClone(record))
      return structuredClone(record)
    },
    async insertOnce(documentId: string, record: StoredRecord) {
      const match = records.find((item) => item._id === documentId)
      if (match) return structuredClone(match)
      return this.insert({ ...record, _id: documentId })
    },
    async findByReportId(reportId: string) {
      const value = records.find((item) => item.reportId === reportId)
      return value ? structuredClone(value) : null
    },
    async readPage(
      filter: Record<string, string>,
      after: { id: string; updatedAt: string },
      limit: number,
    ) {
      const candidates = records
        .filter(
          (r) =>
            Object.entries(filter).every(([k, v]) => r[k] === v) &&
            (!after ||
              r.updatedAt < after.updatedAt ||
              (r.updatedAt === after.updatedAt && String(r._id) > after.id)),
        )
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || (String(a._id) < String(b._id) ? -1 : 1),
        )
      return {
        items: candidates.slice(0, limit),
        after:
          candidates.length > limit
            ? { id: candidates[limit - 1]!._id, updatedAt: candidates[limit - 1]!.updatedAt }
            : null,
      }
    },
    async countPending() {
      return records.filter((r) => r.status === 'pending').length
    },
    async listByOwner(ownerOpenId: string) {
      return records
        .filter((item) => item.ownerOpenId === ownerOpenId)
        .map((item) => structuredClone(item))
    },
    async listByStatus(status: string) {
      return records.filter((item) => item.status === status).map((item) => structuredClone(item))
    },
    async updateIfCurrent(
      reportId: string,
      revision: number,
      updatedAt: string,
      patch: Record<string, unknown>,
    ) {
      const value = records.find(
        (item) =>
          item.reportId === reportId && item.revision === revision && item.updatedAt === updatedAt,
      )
      if (!value) return null
      Object.assign(value, structuredClone(patch), {
        revision: revision + 1,
        updatedAt: `2026-09-13T00:00:0${revision}.000Z`,
      })
      return structuredClone(value)
    },
  }
}

const draft = {
  officerId: 'officer_1',
  errorTypes: ['skill'],
  description: '技能等級錯誤',
  suggestedCorrection: '應為 Lv.2',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
}

describe('錯誤回報服務', () => {
  it('補充成功回包遺失，重試只回傳同一筆，換內容或套用他人回報均拒絕', async () => {
    const base = await needsInfo()
    const input = {
      ...version(base),
      text: '補上',
      screenshotFileIds: ['cloud://a'],
      operationId: 'op-append',
    }
    const submit = (payload: object, owner = 'owner') =>
      service.dispatch('appendReportSupplement', { ...payload }, owner)
    const first = await submit(input)
    expect(first.ok).toBe(true)
    expect(await submit(input)).toEqual(first)
    expect(await submit({ ...input, text: '修改後' })).toMatchObject({ code: 'conflict' })
    expect(await submit(input, 'other')).toMatchObject({ code: 'not-found' })
    expect(await submit({ ...input, operationId: 7 })).toMatchObject({ code: 'invalid-data' })
    const returned = await service.dispatch('getMyReport', { reportId: base.reportId }, 'owner')
    expect(returned).toEqual(first)
    expect(JSON.stringify(returned)).not.toMatch(
      /operationId|op-append|supplementReceipts|creationDigest/,
    )
    expect(repo.records[0]?.supplements).toHaveLength(1)
    expect(repo.records[0]?.revision).toBe(3)
  })

  it('兩位管理員同時改同一份回覆，第二份舊版拒絕，重讀採用新版本方可寫入', async () => {
    const original = await needsInfo()
    const save = (row: StoredRecord, reply: string) =>
      service.dispatch('requestReportInfo', { ...version(row), reply }, 'admin')
    const first = await save(original, '乙的新回覆')
    expect(await save(original, '甲的舊回覆')).toMatchObject({ code: 'conflict' })
    expect(repo.records[0]?.reviewReply).toBe('乙的新回覆')
    expect(await save(first.data as StoredRecord, '甲合併兩人的建議')).toMatchObject({
      ok: true,
      data: { revision: 4 },
    })
  })
  it('名冊全部航海士可提交回報，未知 ID 在入庫前拒絕', async () => {
    const { catalog, maintenance } = localReferences()
    const records = createMemoryRepo()
    const reports = createErrorReportService(records, {
      adminOpenIds: new Set(),
      officerIds: new Set(maintenance.officerIds),
    })
    expect(catalog).toEqual(
      expect.arrayContaining([
        'officer_chast089',
        'officer_wo_offline_cyriacus_ancona',
        'officer_wo_offline_marietta',
        'officer_wo_offline_vivian',
      ]),
    )
    for (const [i, officerId] of catalog.entries()) {
      const outcome = await reports.dispatch(
        'createReport',
        { ...draft, officerId, operationId: 'check-' + i },
        'fixture',
      )
      expect(outcome, officerId).toMatchObject({ ok: true, data: { officerId } })
    }
    expect(
      await reports.dispatch(
        'createReport',
        { ...draft, officerId: 'officer_not_in_master', operationId: 'unknown-id' },
        'fixture',
      ),
    ).toMatchObject({ ok: false, code: 'invalid-data' })
    expect(records.records).toHaveLength(catalog.length)
  })

  let repo: ReturnType<typeof createMemoryRepo>
  let service: ReturnType<typeof createErrorReportService>

  beforeEach(() => {
    repo = createMemoryRepo()
    service = createErrorReportService(repo, {
      adminOpenIds: new Set(['admin']),
      officerIds: new Set(['officer_1']),
    })
  })

  const version = (record: StoredRecord) => ({
    reportId: record.reportId,
    revision: record.revision,
    updatedAt: record.updatedAt,
  })

  it('同一位使用者重試同一操作時回傳既有回報，另一位使用者的編號獨立', async () => {
    const payload = { ...draft, operationId: 'report-operation-1' }
    const first = await service.dispatch('createReport', payload, 'owner')
    const retry = await service.dispatch('createReport', payload, 'owner')
    const other = await service.dispatch('createReport', payload, 'other')
    expect(retry.data).toEqual(first.data)
    expect(other.data).not.toEqual(first.data)
    expect(repo.records).toHaveLength(2)
    expect(
      await service.dispatch('createReport', { ...payload, description: '新內容' }, 'owner'),
    ).toMatchObject({ ok: false, code: 'conflict' })
  })

  it('入口計數不讀資料清單，摘要和詳情都重驗身分與可見範圍', async () => {
    const created = await service.dispatch(
      'createReport',
      { ...draft, operationId: 'op1' },
      'owner',
    )
    const id = (created.data as StoredRecord).reportId
    await service.dispatch('createReport', { ...draft, operationId: 'op2' }, 'other')
    repo.listByOwner = repo.listByStatus = async () => {
      throw Error('不得拉取完整清單')
    }
    for (const action of ['countPendingReports', 'pageReportsForAdmin', 'getReportForAdmin']) {
      expect(
        await service.dispatch(action, { status: 'pending', reportId: id, isAdmin: true }, 'owner'),
      ).toMatchObject({ code: 'forbidden' })
      expect(
        await service.dispatch(action, { status: 'pending', reportId: id }, null),
      ).toMatchObject({ code: 'unauthenticated' })
    }
    expect(await service.dispatch('countPendingReports', { status: 'fixed' }, 'admin')).toEqual({
      ok: true,
      data: { count: 2 },
    })
    expect(
      await service.dispatch('getMyReport', { reportId: id, ownerOpenId: 'owner' }, 'other'),
    ).toMatchObject({ code: 'not-found' })
    for (const [action, caller] of [
      ['getMyReport', 'owner'],
      ['getReportForAdmin', 'admin'],
    ] as const) {
      expect(await service.dispatch(action, { reportId: id }, caller)).toEqual(created)
    }
    expect(
      await service.dispatch('pageReportsForAdmin', { status: 'not-a-status' }, 'admin'),
    ).toMatchObject({ code: 'invalid-status' })
    const page = await service.dispatch('pageMyReports', { ownerOpenId: 'other' }, 'owner')
    expect(page).toMatchObject({
      ok: true,
      data: { items: [{ reportId: id, revision: 1, status: 'pending' }], nextCursor: null },
    })
    for (const field of [
      'description',
      'supplements',
      'history',
      'reviewReply',
      '_id',
      'ownerOpenId',
      'creationDigest',
      'screenshotFileIds',
    ])
      expect(JSON.stringify(page.data)).not.toContain('"' + field + '"')
  })

  it('每次最多二十筆，游標不帶身分與欄位原文，換人、換列表或損壞時明確拒絕', async () => {
    for (let i = 0; i < 41; i++)
      await service.dispatch('createReport', { ...draft, operationId: 'test-' + i }, 'owner')
    const read = async (cursor?: string) =>
      (await service.dispatch('pageMyReports', { cursor, limit: 9999 }, 'owner'))
        .data as unknown as { items: StoredRecord[]; nextCursor: string | null }
    const first = await read()
    expect(first.items).toHaveLength(20)
    const cursor = first.nextCursor!
    expect(cursor).toBeTruthy()
    expect(cursor).not.toContain('owner')
    const middle = await read(cursor)
    const last = await read(middle.nextCursor!)
    expect(last.nextCursor).toBeNull()
    expect(
      new Set([...first.items, ...middle.items, ...last.items].map((row) => row.reportId)).size,
    ).toBe(41)
    expect(await service.dispatch('pageMyReports', { cursor }, 'other')).toMatchObject({
      code: 'invalid-data',
    })
    expect(
      await service.dispatch('pageReportsForAdmin', { cursor, status: 'pending' }, 'admin'),
    ).toMatchObject({ code: 'invalid-data' })
    const adminPage = await service.dispatch('pageReportsForAdmin', { status: 'pending' }, 'admin')
    expect(adminPage).toMatchObject({ ok: true, data: { nextCursor: expect.any(String) } })
    expect(
      await service.dispatch(
        'pageReportsForAdmin',
        { status: 'fixed', cursor: (adminPage.data as StoredRecord).nextCursor },
        'admin',
      ),
    ).toMatchObject({ code: 'invalid-data' })
    for (const bad of [cursor + '!', cursor + 'z', {}, true, 'x'.repeat(500)]) {
      expect(await service.dispatch('pageMyReports', { cursor: bad }, 'owner')).toMatchObject({
        code: 'invalid-data',
      })
    }
  })

  const needsInfo = async () => {
    const created = await service.dispatch(
      'createReport',
      { ...draft, supplement: '原始補充' },
      'owner',
    )
    const result = await service.dispatch(
      'requestReportInfo',
      { ...version(created.data as StoredRecord), reply: '請提供截圖' },
      'admin',
    )
    return result.data as StoredRecord
  }

  it.each([
    { text: '文字', sourceUrl: '', screenshotFileIds: [] },
    { text: '', sourceUrl: 'https://example.invalid/source', screenshotFileIds: [] },
    { text: '', sourceUrl: '', screenshotFileIds: ['cloud://evidence'] },
  ])(
    '三類單一補充皆成功回 pending 並保留原始證據：$text $sourceUrl $screenshotFileIds',
    async (content) => {
      const record = await needsInfo()
      const before = structuredClone(record)
      const result = await service.dispatch(
        'appendReportSupplement',
        { ...version(record), ...content },
        'owner',
      )
      expect(result).toMatchObject({
        ok: true,
        data: {
          status: 'pending',
          revision: 3,
          description: draft.description,
          supplement: '原始補充',
          supplements: [content],
        },
      })
      const updated = result.data as StoredRecord
      expect(updated.history).toEqual([
        ...(before.history as unknown[]),
        expect.objectContaining({ action: 'supplemented', actorRole: 'owner' }),
      ])
    },
  )

  it.each([
    { text: '  ', sourceUrl: '  ', screenshotFileIds: [] },
    { text: '文字', sourceUrl: 'not-a-url', screenshotFileIds: [] },
    { text: '', sourceUrl: 'ftp://example.invalid/a', screenshotFileIds: [] },
    { text: '文字', sourceUrl: '', screenshotFileIds: ['a', 'b', 'c', 'd'] },
    { text: '文字', sourceUrl: '', screenshotFileIds: [''] },
  ])(
    '空內容、無效URL或附件均拒絕並保持完整記錄：$sourceUrl $screenshotFileIds',
    async (content) => {
      const record = await needsInfo()
      const before = structuredClone(repo.records)
      await expect(
        service.dispatch('appendReportSupplement', { ...version(record), ...content }, 'owner'),
      ).resolves.toMatchObject({ ok: false, code: 'invalid-data' })
      expect(repo.records).toEqual(before)
    },
  )

  it('非擁有者不得只以截圖補充，舊版本和 CAS 競爭均不覆寫紀錄', async () => {
    const record = await needsInfo()
    const content = {
      ...version(record),
      text: '',
      sourceUrl: '',
      screenshotFileIds: ['cloud://evidence'],
    }
    const before = structuredClone(repo.records)
    await expect(
      service.dispatch('appendReportSupplement', content, 'other'),
    ).resolves.toMatchObject({ ok: false, code: 'not-found' })
    await expect(
      service.dispatch('appendReportSupplement', { ...content, revision: 1 }, 'owner'),
    ).resolves.toMatchObject({ ok: false, code: 'conflict' })
    expect(repo.records).toEqual(before)
    const update = repo.updateIfCurrent.bind(repo)
    repo.updateIfCurrent = async (...args) => {
      repo.records[0]!.revision += 1
      return update(...args)
    }
    await expect(
      service.dispatch('appendReportSupplement', content, 'owner'),
    ).resolves.toMatchObject({ ok: false, code: 'conflict' })
    expect(repo.records[0]?.supplements).toEqual([])
    expect(repo.records[0]?.history).toEqual(before[0]?.history)
  })

  it('needsInfo 再次要求補充追加歷史與版本但原始回報和補充不變', async () => {
    const record = await needsInfo()
    const extra = [
      { text: '先前補充', sourceUrl: '', screenshotFileIds: ['cloud://old'], createdAt: 't0' },
    ]
    repo.records[0]!.supplements = extra
    const before = structuredClone(repo.records[0]!)
    const result = await service.dispatch(
      'requestReportInfo',
      { ...version(record), reply: '請補上完整畫面' },
      'admin',
    )
    expect(result).toMatchObject({
      ok: true,
      data: {
        status: 'needsInfo',
        reviewReply: '請補上完整畫面',
        revision: 3,
        supplements: extra,
        description: before.description,
        supplement: before.supplement,
      },
    })
    const updated = result.data as StoredRecord
    expect(updated.history).toEqual([
      ...(before.history as unknown[]),
      expect.objectContaining({
        action: 'infoRequested',
        reason: '請補上完整畫面',
        actorRole: 'admin',
      }),
    ])
    expect(updated.updatedAt).not.toBe(before.updatedAt)
  })

  it('再次要求補充的無回覆、非管理員、舊版本及 CAS 競爭均拒絕且不倒退', async () => {
    const record = await needsInfo()
    const input = { ...version(record), reply: '新要求' }
    const before = structuredClone(repo.records)
    await expect(
      service.dispatch('requestReportInfo', { ...input, reply: ' ' }, 'admin'),
    ).resolves.toMatchObject({ ok: false, code: 'review-reply-required' })
    await expect(service.dispatch('requestReportInfo', input, 'owner')).resolves.toMatchObject({
      ok: false,
      code: 'forbidden',
    })
    await expect(
      service.dispatch('requestReportInfo', { ...input, revision: 1 }, 'admin'),
    ).resolves.toMatchObject({ ok: false, code: 'conflict' })
    expect(repo.records).toEqual(before)
    const update = repo.updateIfCurrent.bind(repo)
    repo.updateIfCurrent = async (...args) => {
      repo.records[0]!.revision += 1
      return update(...args)
    }
    await expect(service.dispatch('requestReportInfo', input, 'admin')).resolves.toMatchObject({
      ok: false,
      code: 'conflict',
    })
    expect(repo.records[0]?.history).toEqual(before[0]?.history)
    expect(repo.records[0]?.reviewReply).toBe('請提供截圖')
  })

  it.each(['fixed', 'rejected'])('終態 %s 維持拒絕再次要求補充且保留證據', async (status) => {
    const record = await needsInfo()
    repo.records[0]!.status = status
    const before = structuredClone(repo.records)
    await expect(
      service.dispatch('requestReportInfo', { ...version(record), reply: '新要求' }, 'admin'),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-state' })
    expect(repo.records).toEqual(before)
  })

  it('要求登入、忽略客戶端身份並拒絕未知航海士', async () => {
    await expect(service.dispatch('createReport', draft, null)).resolves.toMatchObject({
      ok: false,
      code: 'unauthenticated',
    })
    await service.dispatch('createReport', { ...draft, ownerOpenId: 'forged' }, 'owner')
    expect(repo.records[0]?.ownerOpenId).toBe('owner')
    await expect(
      service.dispatch('createReport', { ...draft, officerId: 'missing' }, 'owner'),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-data' })
  })

  it('只向使用者返回自己的報告且移除 ownerOpenId', async () => {
    await service.dispatch('createReport', draft, 'owner')
    await service.dispatch('createReport', draft, 'other')

    const result = await service.dispatch('listMyReports', {}, 'owner')
    expect(result.ok).toBe(true)
    const reports = result.data as StoredRecord[]
    expect(reports).toHaveLength(1)
    expect(reports[0]).not.toHaveProperty('ownerOpenId')
  })

  it('非管理員不能審核', async () => {
    await expect(
      service.dispatch('listReportsForAdmin', { status: 'pending' }, 'owner'),
    ).resolves.toMatchObject({
      ok: false,
      code: 'forbidden',
    })
  })

  it('要求補充與拒絕必須有回覆，標記已修正必須有資料版本', async () => {
    const created = await service.dispatch('createReport', draft, 'owner')
    const record = created.data as StoredRecord
    const current = {
      reportId: record.reportId,
      revision: record.revision,
      updatedAt: record.updatedAt,
    }

    await expect(service.dispatch('requestReportInfo', current, 'admin')).resolves.toMatchObject({
      ok: false,
      code: 'review-reply-required',
    })
    await expect(service.dispatch('rejectReport', current, 'admin')).resolves.toMatchObject({
      ok: false,
      code: 'review-reply-required',
    })
    const accepted = await service.dispatch(
      'acceptReport',
      { ...current, reply: '已確認' },
      'admin',
    )
    const acceptedRecord = accepted.data as StoredRecord
    await expect(
      service.dispatch(
        'markReportFixed',
        {
          reportId: acceptedRecord.reportId,
          revision: acceptedRecord.revision,
          updatedAt: acceptedRecord.updatedAt,
        },
        'admin',
      ),
    ).resolves.toMatchObject({ ok: false, code: 'dataset-version-required' })
  })

  it('只有擁有者能在要求補充狀態追加內容', async () => {
    const created = await service.dispatch('createReport', draft, 'owner')
    const record = created.data as StoredRecord
    const requested = await service.dispatch(
      'requestReportInfo',
      {
        reportId: record.reportId,
        revision: 1,
        updatedAt: record.updatedAt,
        reply: '請補充畫面文字',
      },
      'admin',
    )
    const pending = requested.data as StoredRecord

    await expect(
      service.dispatch(
        'appendReportSupplement',
        {
          reportId: pending.reportId,
          revision: pending.revision,
          updatedAt: pending.updatedAt,
          text: '補充內容',
        },
        'other',
      ),
    ).resolves.toMatchObject({ ok: false, code: 'not-found' })
    await expect(
      service.dispatch(
        'appendReportSupplement',
        {
          reportId: pending.reportId,
          revision: pending.revision,
          updatedAt: pending.updatedAt,
          text: '補充內容',
        },
        'owner',
      ),
    ).resolves.toMatchObject({ ok: true, data: { status: 'pending' } })
  })
})

it('雲端只按本人操作與內容派生路徑，重試核實實物，拒絕跨帳號、錯圖與未知讀取錯誤', async () => {
  const bytes = Buffer.from('image')
  const input = {
    operationId: 'op',
    nonce: '1'.repeat(48),
    size: 5,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    index: 1,
    suffix: 'jpg',
  }
  let stored = '',
    content = bytes,
    blocked = false
  const cloud = {
    getWXContext: () => ({ ENV: 'env' }),
    getTempFileURL: async ({ fileList }: { fileList: string[] }) => ({
      fileList: fileList.map((fileID) => ({ fileID, status: fileID === stored ? 0 : -503003 })),
    }),
    downloadFile: async ({ fileID }: { fileID: string }) => {
      if (blocked) throw Error('網路')
      if (fileID !== stored) throw Object.assign(Error(), { errCode: -1 })
      return { fileContent: content }
    },
  }
  const service = createErrorReportService(createMemoryRepo(), {
    cloud,
    adminOpenIds: new Set(),
    officerIds: new Set(),
  })
  const send = (owner = 'owner', extra = {}) =>
    service.dispatch('prepareReportScreenshot', { ...input, ...extra }, owner)
  const first = await send()
  expect(first).toMatchObject({
    ok: true,
    data: {
      cloudPath: expect.stringMatching(/^officer-error-reports\/\d{96}-1\.jpg$/),
      fileID: null,
    },
  })
  stored = 'cloud://env/' + (first.data as StoredRecord).cloudPath
  const recover = { recover: true, cloudPath: 'wrong' }
  expect(await send('owner', recover)).toMatchObject({ data: { fileID: stored } })
  expect(await send('other', { ...recover, cloudPath: stored })).toMatchObject({
    data: { fileID: null },
  })
  expect(await send('owner', { ...recover, operationId: 'other' })).toMatchObject({
    data: { fileID: null },
  })
  expect(await send('owner', { ...recover, suffix: '../' })).toMatchObject({ ok: false })
  content = Buffer.from('wrong')
  expect(await send('owner', recover)).toMatchObject({ code: 'conflict' })
  blocked = true
  expect(await send('owner', recover)).toMatchObject({ code: 'network' })
})

it('只為白名單管理員的工單詳情短簽本環境原圖與補件，簽名失敗保留原參照', async () => {
  const repo = createMemoryRepo()
  const requests: unknown[] = []
  let broken = false
  const cloud = {
    getWXContext: () => ({ ENV: 'env' }),
    getTempFileURL: async ({ fileList }: { fileList: { fileID: string }[] }) => {
      requests.push(fileList)
      if (broken) throw Error('失敗')
      return {
        fileList: fileList
          .map(({ fileID }, i) => ({
            fileID,
            status: 0,
            tempFileURL: 'https://example.invalid/' + i,
          }))
          .reverse(),
      }
    },
  }
  const service = createErrorReportService(repo, {
    cloud,
    adminOpenIds: new Set(['admin']),
    officerIds: new Set([draft.officerId]),
  })
  const uploaded = async (owner: string, index: number) => {
    const { data } = await service.dispatch(
      'prepareReportScreenshot',
      {
        operationId: 'op',
        nonce: '1'.repeat(48),
        index,
        suffix: 'jpg',
        size: 1,
        sha256: 'a'.repeat(64),
      },
      owner,
    )
    return 'cloud://env/' + (data as StoredRecord).cloudPath
  }
  const id = await uploaded('owner', 0)
  const second = await uploaded('owner', 1)
  const bad = await uploaded('other', 2)
  await service.dispatch('createReport', { ...draft, screenshotFileIds: [id, bad] }, 'owner')
  const row = repo.records[0]!
  row.supplements = [{ screenshotFileIds: [second] }]
  const read = (owner: string) =>
    service.dispatch('getReportForAdmin', { reportId: row.reportId, fileID: 'cloud://evil' }, owner)
  expect(await read('other')).toMatchObject({ code: 'forbidden' })
  expect(await service.dispatch('getMyReport', { reportId: row.reportId }, 'owner')).toMatchObject({
    data: { screenshotFileIds: [id, bad] },
  })
  expect(requests).toHaveLength(0)
  expect(await read('admin')).toMatchObject({
    data: {
      screenshotFileIds: ['https://example.invalid/0', bad],
      supplements: [{ screenshotFileIds: ['https://example.invalid/1'] }],
    },
  })
  expect(requests).toEqual([
    [
      { fileID: id, maxAge: 300 },
      { fileID: second, maxAge: 300 },
    ],
  ])
  broken = true
  expect(await read('admin')).toMatchObject({ data: { screenshotFileIds: [id, bad] } })
  expect(row.screenshotFileIds).toEqual([id, bad])
})

it.each(['錯檔', '多筆', '空清單', '無權限', '字串', '例外'])(
  '下載失敗後缺件查核遇到%s不准重傳',
  async (mode) => {
    const cloud = {
      getWXContext: () => ({ ENV: 'env' }),
      downloadFile: async () => {
        throw Object.assign(Error(), { code: 'NoSuchKey' })
      },
      getTempFileURL: async ({ fileList: [fileID] }: { fileList: string[] }) => {
        if (mode === '例外') throw Error()
        const row = {
          fileID: mode === '錯檔' ? 'wrong' : fileID,
          status: mode === '無權限' ? -1 : mode === '字串' ? '-503003' : -503003,
        }
        return { fileList: mode === '空清單' ? [] : mode === '多筆' ? [row, row] : [row] }
      },
    }
    const service = createErrorReportService(createMemoryRepo(), {
      cloud,
      adminOpenIds: new Set(),
      officerIds: new Set(),
    })
    expect(
      await service.dispatch(
        'prepareReportScreenshot',
        {
          operationId: 'op',
          nonce: '1'.repeat(48),
          size: 8,
          sha256: 'a'.repeat(64),
          index: 1,
          suffix: 'jpg',
          recover: true,
        },
        'owner',
      ),
    ).toMatchObject({ code: 'network' })
  },
)
