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
      call.mockResolvedValueOnce(ok(report))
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
