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
  it.each(['讀取失敗', '前台中斷'])(
    '收到文件回執後%s，僅允許原操作重新核實同一份內容',
    async (kind) => {
      const service = createOfficerErrorReportService()
      const progress = { operationId: 'verify', uploaded: new Map<string, string>() }
      let active = true
      const info = vi.fn(({ success }) => success({ digest: 'a'.repeat(64), size: 10 }))
      Object.assign(wx, { getFileSystemManager: () => ({ getFileInfo: info }) })
      uploadFile
        .mockReset()
        .mockImplementationOnce(async () => {
          if (kind === '讀取失敗') info.mockImplementationOnce(({ fail }) => fail(new Error()))
          else active = false
          return { fileID: 'cloud://original' }
        })
        .mockResolvedValue({ fileID: 'cloud://duplicate' })
      await expect(
        service.uploadScreenshots(['file.jpg'], progress, () => active),
      ).rejects.toMatchObject({ code: 'network' })
      expect(progress.uploaded.size).toBe(0)
      active = true
      expect(await service.uploadScreenshots(['file.jpg'], progress, () => active)).toEqual([
        'cloud://original',
      ])
      expect(uploadFile).toHaveBeenCalledTimes(1)
    },
  )

  it('不接受殘缺寫入成功回覆、錯誤工單或格式錯誤的詳情', async () => {
    const service = createOfficerErrorReportService()
    const valid = {
      ...draft,
      ...version,
      status: 'pending',
      reviewReply: null,
      fixedDatasetVersion: null,
      supplements: [],
      history: [],
      createdAt: version.updatedAt,
    }
    for (const data of [
      [],
      { ...valid, errorTypes: ['typo'] },
      { ...valid, history: null },
      { ...valid, reportId: 'wrong' },
    ]) {
      callFunction.mockResolvedValueOnce({ result: { ok: true, data } })
      await expect(service.appendSupplement({ ...version, text: '補上' })).rejects.toMatchObject({
        code: 'network',
      })
    }
  })
  it('逐張保存回執，第二張失敗只補缺張，同名換圖不復用，換單不沿用', async () => {
    const originals = new Map([
      ['a.jpg', 'a'],
      ['b.png', 'b'],
      ['moved.jpg', 'a'],
    ])
    const info = vi.fn(({ filePath, digestAlgorithm, success }) => {
      expect(digestAlgorithm).toBe('sha256')
      success({ size: 8, digest: originals.get(filePath)!.repeat(64) })
    })
    Object.assign(wx, { getFileSystemManager: () => ({ getFileInfo: info }) })
    const service = createOfficerErrorReportService()
    const attempt = { operationId: 'test1', uploaded: new Map<string, string>() }
    uploadFile
      .mockReset()
      .mockResolvedValueOnce({ fileID: 'cloud://1' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ fileID: 'cloud://2' })
      .mockResolvedValueOnce({ fileID: 'cloud://3' })
      .mockResolvedValueOnce({ fileID: 'cloud://4' })
    await expect(service.uploadScreenshots(['a.jpg', 'b.png'], attempt)).rejects.toMatchObject({
      code: 'network',
    })
    expect(await service.uploadScreenshots(['a.jpg', 'b.png'], attempt)).toEqual([
      'cloud://1',
      'cloud://2',
    ])
    expect(uploadFile.mock.calls.map(([arg]) => arg.filePath)).toEqual(['a.jpg', 'b.png', 'b.png'])
    expect(await service.uploadScreenshots(['b.png', 'moved.jpg'], attempt)).toEqual([
      'cloud://2',
      'cloud://1',
    ])
    originals.set('a.jpg', 'c')
    expect(await service.uploadScreenshots(['a.jpg'], attempt)).toEqual(['cloud://3'])
    expect(
      await service.uploadScreenshots(['a.jpg'], { ...attempt, operationId: 'test2' }),
    ).toEqual(['cloud://4'])
    expect(uploadFile).toHaveBeenCalledTimes(5)
    expect(new Set(uploadFile.mock.calls.map(([arg]) => arg.cloudPath)).size).toBe(4)
    expect(uploadFile.mock.calls[1]![0].cloudPath).toBe(uploadFile.mock.calls[2]![0].cloudPath)
  })

  it('無法核對檔案、檔案變動、無效文件回執不得進入建單或已上傳進度', async () => {
    const service = createOfficerErrorReportService()
    const attempt = { operationId: 'test1', uploaded: new Map<string, string>() }
    const info = vi.fn(({ success }) => success({ digest: 'c'.repeat(64), size: 123 }))
    Object.assign(wx, { getFileSystemManager: () => ({ getFileInfo: info }) })
    info.mockImplementationOnce(({ fail }) => fail(new Error('private')))
    uploadFile
      .mockReset()
      .mockResolvedValueOnce({ fileID: 'cloud://x' })
      .mockResolvedValueOnce({ fileID: ' ' })
    await expect(service.uploadScreenshots(['x.png'], attempt)).rejects.toMatchObject({
      code: 'network',
    })
    expect(uploadFile).not.toHaveBeenCalled()
    info.mockImplementationOnce(({ success }) => success({ digest: 'a'.repeat(64), size: 123 }))
    await expect(service.uploadScreenshots(['x.png'], attempt)).rejects.toMatchObject({
      code: 'network',
    })
    await expect(service.uploadScreenshots(['x.png'], attempt)).rejects.toMatchObject({
      code: 'network',
    })
    expect(attempt.uploaded.size).toBe(0)
    expect(
      callFunction.mock.calls.every(([arg]) => arg.data.action === 'prepareReportScreenshot'),
    ).toBe(true)
  })

  it('等待檔案資訊期間離開原編輯，阻止整批上傳', async () => {
    const service = createOfficerErrorReportService()
    const attempt = { operationId: 'test1', uploaded: new Map<string, string>() }
    let alive = true
    Object.assign(wx, {
      getFileSystemManager: () => ({
        getFileInfo: ({ success }: { success: (v: object) => void }) => {
          alive = false
          success({ digest: 'a'.repeat(64), size: 123 })
        },
      }),
    })
    uploadFile.mockReset().mockResolvedValue({ fileID: 'cloud://x' })
    await expect(service.uploadScreenshots(['x.png'], attempt, () => alive)).rejects.toMatchObject({
      code: 'network',
    })
    expect(uploadFile).not.toHaveBeenCalled()
  })
  it('物件已到達但回包丟失只續用同一未確認路徑，換圖或另一筆編輯不能覆寫', async () => {
    const service = createOfficerErrorReportService()
    const progress = { operationId: 'own-op', uploaded: new Map<string, string>() }
    let second = 'b'
    const info = vi.fn(({ filePath, success }) =>
      success({ digest: (filePath === 'a.png' ? 'a' : second).repeat(64), size: 8 }),
    )
    Object.assign(wx, { getFileSystemManager: () => ({ getFileInfo: info }) })
    const objects = new Map<string, string>()
    let lost = true
    uploadFile.mockReset().mockImplementation(async ({ cloudPath, filePath }) => {
      if (objects.has(cloudPath)) throw Error('禁止覆寫')
      objects.set(cloudPath, filePath)
      if (filePath === 'b.png' && lost) {
        lost = false
        throw Error('回包遺失')
      }
      return { fileID: 'cloud://' + cloudPath }
    })
    await expect(service.uploadScreenshots(['a.png', 'b.png'], progress)).rejects.toMatchObject({
      code: 'network',
    })
    const path = uploadFile.mock.calls[1]![0].cloudPath
    const wrong = 'officer-error-reports/' + '8'.repeat(96) + '-1.png'
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { cloudPath: wrong, fileID: 'cloud://env/' + wrong } },
    })
    await expect(service.uploadScreenshots(['b.png'], progress)).rejects.toMatchObject({
      code: 'network',
    })
    expect(progress.uploaded.size).toBe(1)
    callFunction.mockResolvedValueOnce({
      result: { ok: true, data: { cloudPath: path, fileID: 'cloud://env/' + path } },
    })
    const first = await service.uploadScreenshots(['a.png', 'b.png'], progress)
    expect(objects.size).toBe(2)
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(first[1]).toBe('cloud://env/' + path)
    second = 'c'
    const changed = await service.uploadScreenshots(['b.png'], progress)
    expect(changed[0]).not.toBe(first[1])
    expect(objects.size).toBe(3)
    await service.uploadScreenshots(['b.png'], { operationId: 'other', uploaded: new Map() })
    expect(objects.size).toBe(4)
  })

  it('未知結果保留待核路徑，實物衝突才單獨換路徑讓重選原件恢復', async () => {
    const service = createOfficerErrorReportService()
    const progress = { operationId: 'recover', uploaded: new Map<string, string>() }
    Object.assign(wx, {
      getFileSystemManager: () => ({
        getFileInfo: ({ success }: { success: (v: object) => void }) =>
          success({ size: 8, digest: 'a'.repeat(64) }),
      }),
    })
    uploadFile
      .mockReset()
      .mockRejectedValueOnce(Error('失聯'))
      .mockResolvedValueOnce({ fileID: 'cloud://new' })
    const tryUpload = () => service.uploadScreenshots(['a.png'], progress)
    await expect(tryUpload()).rejects.toMatchObject({ code: 'network' })
    callFunction
      .mockRejectedValueOnce(Error('失聯'))
      .mockResolvedValueOnce({ result: { ok: false, code: 'conflict', message: '截圖內容不符' } })
    await expect(tryUpload()).rejects.toMatchObject({ code: 'network' })
    await expect(tryUpload()).rejects.toMatchObject({ code: 'network' })
    expect(callFunction.mock.calls.map(([arg]) => arg.data.recover)).toEqual([false, true, true])
    await expect(tryUpload()).resolves.toEqual(['cloud://new'])
    expect(uploadFile.mock.calls[1]![0].cloudPath).not.toEqual(
      uploadFile.mock.calls[0]![0].cloudPath,
    )
  })
  it('同航海士但正文錯誤、未新增補件或未更新版本，不得視為本次成功', async () => {
    const service = createOfficerErrorReportService()
    const valid = {
      ...draft,
      ...version,
      status: 'pending',
      reviewReply: null,
      fixedDatasetVersion: null,
      supplements: [],
      history: [],
      createdAt: version.updatedAt,
    }
    const reply = (data: object) =>
      callFunction.mockResolvedValueOnce({ result: { ok: true, data } })
    reply({ ...valid, description: '另一筆' })
    await expect(service.createReport({ ...draft, operationId: 'op' })).rejects.toMatchObject({
      code: 'network',
    })
    reply({ ...valid, revision: 2 })
    await expect(service.appendSupplement({ ...version, text: '證據' })).rejects.toMatchObject({
      code: 'network',
    })
    reply({ ...valid, status: 'accepted', reviewReply: '同意' })
    await expect(service.accept({ ...version, reply: '同意' })).rejects.toMatchObject({
      code: 'network',
    })
    const supplementary = {
      action: 'supplemented',
      actorRole: 'owner',
      revision: 1,
      at: version.updatedAt,
      reason: null,
    }
    reply({
      ...valid,
      revision: 5,
      history: [supplementary, { ...supplementary, revision: 4 }],
      supplements: [
        { text: '證據', sourceUrl: '', screenshotFileIds: [], createdAt: version.updatedAt },
      ],
    })
    await expect(
      service.appendSupplement({ ...version, revision: 4, text: '證據' }),
    ).rejects.toMatchObject({ code: 'network' })
    reply({
      ...valid,
      status: 'needsInfo',
      revision: 5,
      history: [
        supplementary,
        { ...supplementary, revision: 4, actorRole: 'admin', action: 'infoRequested' },
      ],
      supplements: [
        { text: '證據', sourceUrl: '', screenshotFileIds: [], createdAt: version.updatedAt },
      ],
    })
    await expect(
      service.appendSupplement({ ...version, revision: 4, text: '證據' }),
    ).rejects.toMatchObject({ code: 'network' })
    reply({
      ...valid,
      revision: 3,
      history: [
        supplementary,
        { ...supplementary, revision: 2, actorRole: 'admin', action: 'infoRequested' },
      ],
      supplements: [
        { text: '證據', sourceUrl: '', screenshotFileIds: [], createdAt: version.updatedAt },
      ],
    })
    await expect(service.appendSupplement({ ...version, text: ' 證據 ' })).resolves.toMatchObject({
      revision: 3,
    })
  })

  it.each([
    ['背景', '取號'],
    ['核對失敗', '取號'],
    ['背景', '傳輸'],
    ['核對失敗', '傳輸'],
  ])('若來源在傳輸時被改為另一圖並遇到%s（%s），重選原圖不能拿到被換的圖', async (kind, phase) => {
    const progress = { operationId: 'retry', uploaded: new Map<string, string>() }
    const service = createOfficerErrorReportService()
    const local = new Map([
      ['first.png', 'a'],
      ['new.png', 'a'],
    ])
    const objects = new Map<string, string>()
    let current = true,
      broken = false
    const getFileInfo = ({
      filePath,
      success,
      fail,
    }: {
      filePath: string
      success: (v: object) => void
      fail: () => void
    }) => {
      if (broken) {
        fail()
        return
      }
      success({ digest: local.get(filePath)!.repeat(64), size: 12 })
    }
    Object.assign(wx, { getFileSystemManager: () => ({ getFileInfo }) })
    getRandomValues.mockImplementationOnce(({ success }) => {
      if (phase === '取號') local.set('first.png', 'b')
      success({ randomValues: new Uint8Array(16).fill(9).buffer })
    })
    uploadFile.mockReset().mockImplementation(async ({ filePath, cloudPath }) => {
      const fileID = 'cloud://' + cloudPath
      if (phase === '傳輸' && filePath === 'first.png') local.set('first.png', 'b')
      objects.set(fileID, local.get(filePath)!)
      if (filePath === 'first.png') {
        if (kind === '背景') current = false
        else broken = true
      }
      return { fileID }
    })
    await expect(
      service.uploadScreenshots(['first.png'], progress, () => current),
    ).rejects.toMatchObject({ code: 'network' })
    current = true
    broken = false
    const result = await service.uploadScreenshots(['new.png'], progress, () => current)
    expect(objects.get(result[0]!)).toBe('a')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    callFunction.mockReset().mockImplementation(async ({ data }) => ({
      result: {
        ok: true,
        data: {
          cloudPath:
            'officer-error-reports/' +
            data.nonce +
            data.nonce +
            '-' +
            data.index +
            '.' +
            data.suffix,
          fileID: null,
        },
      },
    }))
    getRandomValues.mockReset().mockImplementation(({ length, success }) => {
      success({
        randomValues: new Uint8Array(length).fill(getRandomValues.mock.calls.length).buffer,
      })
    })
  })

  it('使用固定雲函數和對應 action', async () => {
    const data = {
      ...draft,
      ...version,
      status: 'pending',
      reviewReply: null,
      fixedDatasetVersion: null,
      supplements: [],
      history: [],
      createdAt: version.updatedAt,
    }
    callFunction
      .mockResolvedValue({ result: { ok: true, data } })
      .mockResolvedValueOnce({ result: { ok: true, data } })
      .mockResolvedValueOnce({ result: { ok: true, data: [] } })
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
    callFunction.mockResolvedValueOnce({
      result: {
        ok: true,
        data: { ...data, status: 'accepted', revision: 2, reviewReply: '已確認' },
      },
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
