import { it, expect, afterEach, vi } from 'vitest'
import { createOfficerErrorReportService } from '../../miniprogram/runtime/officer-error-report-service'
const draft = {
  officerId: 'test',
  errorTypes: ['skill'] as const,
  description: '說明',
  suggestedCorrection: '更新',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
}
const version = { reportId: 'myreport', revision: 2, updatedAt: '2026-12-20T00:00:00.000Z' }
const report = {
  ...draft,
  ...version,
  status: 'needsInfo',
  reviewReply: '補充',
  fixedDatasetVersion: null,
  supplements: [],
  history: [],
  createdAt: version.updatedAt,
}
const ok = (data: unknown) => ({ result: { ok: true, data } })
function setup() {
  const call = vi.fn(async (): Promise<unknown> => ok([report]))
  let hide = () => {},
    show = () => {}
  vi.stubGlobal('wx', {
    cloud: { init: vi.fn(), callFunction: call },
    onAppHide: (cb: () => void) => {
      hide = cb
    },
    onAppShow: (cb: () => void) => {
      show = cb
    },
  })
  return {
    call,
    service: createOfficerErrorReportService(),
    resume: () => {
      hide()
      show()
    },
  }
}
afterEach(() => {
  vi.unstubAllGlobals()
})
it('只有同時的個人工單清單讀取能共用，每人獨立副本，完成即清除', async () => {
  const { service, call } = setup()
  const [a, b] = await Promise.all([service.listMine(), service.listMine()])
  expect(call).toHaveBeenCalledTimes(1)
  expect(a).toEqual([report])
  expect(a[0].errorTypes).not.toBe(b[0].errorTypes)
  await service.listMine()
  expect(call).toHaveBeenCalledTimes(2)
  call.mockResolvedValue(ok([{ ...report, status: 'pending' }]))
  await Promise.all([service.listAdmin('pending'), service.listAdmin('pending')])
  expect(call).toHaveBeenCalledTimes(4)
})
it.each(['create', 'append', 'admin', 'return'])(
  '%s 使原工單清單讀取失效，遲到回包不覆蓋補充、也不跨身分',
  async (kind) => {
    const { service, call, resume } = setup()
    let reply!: (value: unknown) => void
    call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          reply = resolve
        }),
    )
    const before = service.listMine()
    if (kind === 'return') resume()
    else {
      call.mockResolvedValueOnce(
        ok(
          kind === 'create'
            ? report
            : {
                ...report,
                revision: 3,
                ...(kind === 'admin'
                  ? { status: 'accepted', reviewReply: '收到' }
                  : {
                      history: [
                        {
                          action: 'supplemented',
                          actorRole: 'owner',
                          reason: null,
                          revision: 2,
                          at: report.updatedAt,
                        },
                      ],
                      supplements: [
                        {
                          text: '傳送一次',
                          sourceUrl: '',
                          screenshotFileIds: [],
                          createdAt: report.createdAt,
                        },
                      ],
                    }),
              },
        ),
      )
      if (kind === 'create') await service.createReport({ ...draft, operationId: 'op' })
      if (kind === 'append') await service.appendSupplement({ ...version, text: '傳送一次' })
      if (kind === 'admin') await service.accept({ ...version, reply: '收到' })
    }
    const next = service.listMine()
    reply(ok([]))
    await expect(before).rejects.toMatchObject({ code: 'network' })
    expect(await next).toEqual([report])
    expect(call).toHaveBeenCalledTimes(kind === 'return' ? 2 : 3)
  },
)
it('格式錯誤和失敗不能冒充空清單，也不能阻止下一次正常讀取', async () => {
  const { service, call } = setup()
  call
    .mockResolvedValueOnce(ok({}))
    .mockResolvedValueOnce(ok([{}]))
    .mockRejectedValueOnce(Error('internal'))
  for (let i = 0; i < 3; i++)
    await expect(service.listMine()).rejects.toMatchObject({ code: 'network' })
  expect(await service.listMine()).toHaveLength(1)
  expect(call).toHaveBeenCalledTimes(4)
})

it('最後一張工單圖片上傳完成時已換前台，不能傳出原檔 ID 給下一步建單', async () => {
  const e = setup()
  let finish!: (result: object) => void
  Object.assign(wx, {
    getUserCryptoManager: () => ({
      getRandomValues: ({ success }: { success: (value: object) => void }) =>
        success({ randomValues: new ArrayBuffer(16) }),
    }),
  })
  Object.assign(wx.cloud, {
    uploadFile: () =>
      new Promise((r) => {
        finish = r
      }),
  })
  const uploading = e.service.uploadScreenshots(['temp.png'])
  await vi.waitFor(() => expect(finish).toBeDefined())
  e.resume()
  finish({ fileID: 'cloud://old' })
  await expect(uploading).rejects.toMatchObject({ code: 'network' })
})

const summary = {
  ...version,
  status: report.status,
  officerId: report.officerId,
  errorTypes: report.errorTypes,
  createdAt: report.createdAt,
}
it('同一前台合併相同游標的本人摘要，管理端每次驗權，計數不讀正文', async () => {
  const { service, call } = setup()
  const page = { items: [summary], nextCursor: 'page2' }
  call.mockResolvedValue(ok(page))
  const [a, b] = await Promise.all([service.pageMine(), service.pageMine()])
  expect(call).toHaveBeenCalledExactlyOnceWith({
    name: 'officer-maintenance',
    data: { action: 'pageMyReports' },
  })
  expect(a).toEqual(page)
  expect(a.items[0]).not.toBe(b.items[0])
  call.mockResolvedValue(ok({ ...page, nextCursor: null }))
  await Promise.all([service.pageMine('page2'), service.pageMine()])
  expect(call).toHaveBeenCalledTimes(3)
  await Promise.all([service.pageAdmin('needsInfo'), service.pageAdmin('needsInfo')])
  expect(call).toHaveBeenCalledTimes(5)
  expect(call).toHaveBeenLastCalledWith({
    name: 'officer-maintenance',
    data: { action: 'pageReportsForAdmin', status: 'needsInfo' },
  })
  call.mockResolvedValueOnce(ok({ count: 101 }))
  expect(await service.countPending()).toBe(101)
  expect(call).toHaveBeenLastCalledWith({
    name: 'officer-maintenance',
    data: { action: 'countPendingReports' },
  })
  call.mockResolvedValueOnce(ok(report)).mockResolvedValueOnce(ok(report))
  expect(await service.detail(report.reportId, false)).toEqual(report)
  expect(call).toHaveBeenLastCalledWith({
    name: 'officer-maintenance',
    data: { action: 'getMyReport', reportId: report.reportId },
  })
  await service.detail(report.reportId, true)
  expect(call).toHaveBeenLastCalledWith({
    name: 'officer-maintenance',
    data: { action: 'getReportForAdmin', reportId: report.reportId },
  })
})

it('無效計數、重複游標、重複回報、摘要欄位異常和錯單詳情都拒絕，不降級拉完整清單', async () => {
  const { service, call } = setup()
  for (const data of [
    { items: [summary], nextCursor: 'x' },
    { items: [summary, summary], nextCursor: null },
    { items: [{ ...summary, status: '?' }], nextCursor: null },
    { items: [], nextCursor: 'y' },
    { items: [summary], nextCursor: {} },
    null,
  ]) {
    call.mockResolvedValueOnce(ok(data))
    await expect(service.pageMine('x')).rejects.toMatchObject({ code: 'network' })
  }
  call
    .mockResolvedValueOnce(ok({ count: -1 }))
    .mockResolvedValueOnce(ok(report))
    .mockResolvedValueOnce(ok({ items: [summary], nextCursor: null }))
  await expect(service.countPending()).rejects.toMatchObject({ code: 'network' })
  await expect(service.detail('other', true)).rejects.toMatchObject({ code: 'network' })
  await expect(service.pageAdmin('pending')).rejects.toMatchObject({ code: 'network' })
  expect(call).toHaveBeenCalledTimes(9)
})

it('僅舊函數明示未知操作可讀取過渡清單，計數失敗也絕不載入正文', async () => {
  const { service, call } = setup()
  const unsupported = { result: { ok: false, code: 'unknown-action', message: '舊版' } }
  call.mockResolvedValueOnce(unsupported).mockResolvedValueOnce(ok([report]))
  expect(await service.pageMine()).toEqual({ items: [report], nextCursor: null })
  expect(call).toHaveBeenCalledTimes(2)
  call.mockResolvedValueOnce(unsupported)
  await expect(service.countPending()).rejects.toMatchObject({ code: 'unknown-action' })
  expect(call).toHaveBeenCalledTimes(3)
})

it.each(['前台更換', '提交完成'])('%s 時先前的摘要及詳情不能再更新', async (kind) => {
  const { service, call, resume } = setup()
  let finish!: (data: unknown) => void
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  call
    .mockImplementationOnce(async () => {
      await pending
      return ok({ items: [summary], nextCursor: null })
    })
    .mockImplementationOnce(async () => {
      await pending
      return ok(report)
    })
  const page = service.pageMine()
  const details = service.detail(version.reportId, false)
  if (kind === '前台更換') resume()
  else {
    call.mockResolvedValueOnce(ok(report))
    await service.createReport({ ...draft, operationId: 'test' })
  }
  const check = Promise.all([
    expect(page).rejects.toMatchObject({ code: 'network' }),
    expect(details).rejects.toMatchObject({ code: 'network' }),
  ])
  finish(null)
  await check
})
it('前一前台的寫入晚於重新進入後的讀取才完成，不能接收舊清單或跨前台交回執', async () => {
  const { service, call, resume } = setup()
  let endWrite!: (value: unknown) => void, endRead!: (value: unknown) => void
  call
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          endWrite = resolve
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          endRead = resolve
        }),
    )
  const write = service.appendSupplement({ ...version, text: '資料' })
  resume()
  const page = service.pageMine()
  endWrite(ok({ ...report, revision: 3 }))
  const receipt = await write.catch((e) => e)
  endRead(ok({ items: [summary], nextCursor: null }))
  await expect(page).rejects.toMatchObject({ code: 'network' })
  expect(receipt).toMatchObject({ code: 'network' })
})
it('保留的舊版管理清單讀取也不能跨前台交還資料', async () => {
  const { service, call, resume } = setup()
  let end!: (o: unknown) => void
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        end = resolve
      }),
  )
  const before = service.listAdmin('needsInfo')
  resume()
  end(ok([report]))
  await expect(before).rejects.toMatchObject({ code: 'network' })
})
