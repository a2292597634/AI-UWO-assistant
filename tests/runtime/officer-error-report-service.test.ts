import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createOfficerErrorReportService,
  OfficerErrorReportError,
} from '../../miniprogram/runtime/officer-error-report-service'

const callFunction = vi.fn()
const uploadFile = vi.fn()
const getRandomValues = vi.fn()
vi.stubGlobal('wx', {
  getUserCryptoManager: () => ({ getRandomValues }),
  cloud: { init: vi.fn(), callFunction, uploadFile },
})

const draft = {
  officerId: 'officer_1',
  errorTypes: ['skill'] as const,
  description: '技能資料錯誤',
  suggestedCorrection: '應為 Lv.2',
  sourceUrl: '',
  screenshotFileIds: [],
  supplement: '',
}

const version = { reportId: 'report_1', revision: 1, updatedAt: '2026-09-13T00:00:00.000Z' }

describe('錯誤回報小程序服務', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getRandomValues.mockReset().mockImplementation(({ length, success }) => {
      success({
        randomValues: new Uint8Array(length).fill(getRandomValues.mock.calls.length).buffer,
      })
    })
  })

  it('使用固定雲函數和對應 action', async () => {
    callFunction.mockResolvedValue({ result: { ok: true, data: [] } })
    const service = createOfficerErrorReportService()

    await service.createReport({ ...draft, operationId: 'report-1' })
    expect(callFunction).toHaveBeenLastCalledWith({
      name: 'officer-maintenance',
      data: { action: 'createReport', ...draft, operationId: 'report-1' },
    })
    await service.listMine()
    expect(callFunction).toHaveBeenLastCalledWith({
      name: 'officer-maintenance',
      data: { action: 'listMyReports' },
    })
    await service.accept({ ...version, reply: '已確認' })
    expect(callFunction).toHaveBeenLastCalledWith({
      name: 'officer-maintenance',
      data: { action: 'acceptReport', ...version, reply: '已確認' },
    })
  })

  it('保留可處理的服務端錯誤代碼', async () => {
    callFunction.mockResolvedValue({
      result: { ok: false, code: 'conflict', message: '回報已更新' },
    })

    const error = await createOfficerErrorReportService()
      .accept({ ...version, reply: '' })
      .catch((value: unknown) => value)
    expect(error).toBeInstanceOf(OfficerErrorReportError)
    expect(error).toMatchObject({ code: 'conflict', message: '回報已更新' })
  })

  it('不暴露連線例外內容', async () => {
    callFunction.mockRejectedValue(new Error('internal secret'))

    const error = await createOfficerErrorReportService()
      .listMine()
      .catch((value: unknown) => value)
    expect(error).toMatchObject({ code: 'network' })
    expect((error as Error).message).not.toContain('internal secret')
  })

  it('同一毫秒的兩次上傳使用不同批次，同批以序號區分', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1800000000000)
    try {
      uploadFile.mockResolvedValue({ fileID: 'cloud://shot' })
      await Promise.all([
        createOfficerErrorReportService().uploadScreenshots(['/tmp/a.png', '/tmp/b.jpg']),
        createOfficerErrorReportService().uploadScreenshots(['/tmp/c.png']),
      ])
      const paths = new Map(
        uploadFile.mock.calls.map(([input]) => [input.filePath, input.cloudPath]),
      )
      const first = paths.get('/tmp/a.png') as string
      expect(first).toMatch(/^officer-error-reports\/\d+-0\.png$/)
      expect(paths.get('/tmp/c.png')).not.toBe(first)
      expect(paths.get('/tmp/b.jpg')).toBe(first.replace('-0.png', '-1.jpg'))
      expect(getRandomValues).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
    }
  })

  it('空批次不取亂數，亂數失敗或長度不足時保留重試且不開始上傳', async () => {
    const service = createOfficerErrorReportService()
    await expect(service.uploadScreenshots([])).resolves.toEqual([])
    expect(getRandomValues).not.toHaveBeenCalled()
    getRandomValues.mockImplementationOnce(({ fail }) => fail(new Error('random failed')))
    getRandomValues.mockImplementationOnce(({ success }) =>
      success({ randomValues: new ArrayBuffer(1) }),
    )
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(service.uploadScreenshots(['a.png'])).rejects.toMatchObject({ code: 'network' })
    }
    expect(uploadFile).not.toHaveBeenCalled()
  })

  it('在服務邊界上傳最多三張證據截圖', async () => {
    uploadFile
      .mockResolvedValueOnce({ fileID: 'cloud://shot-1' })
      .mockResolvedValueOnce({ fileID: 'cloud://shot-2' })

    await expect(
      createOfficerErrorReportService().uploadScreenshots(['/tmp/a.png', '/tmp/b.jpg']),
    ).resolves.toEqual(['cloud://shot-1', 'cloud://shot-2'])
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(uploadFile.mock.calls[0]?.[0].cloudPath).toMatch(/^officer-error-reports\//)
    await expect(
      createOfficerErrorReportService().uploadScreenshots(['1', '2', '3', '4']),
    ).rejects.toMatchObject({ code: 'invalid-data' })
  })
})
