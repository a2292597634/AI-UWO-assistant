import { describe, expect, it, vi } from 'vitest'

/* eslint-disable @typescript-eslint/no-require-imports */
const { uploadPortrait } = require('../../cloudfunctions/officer-maintenance/portrait-upload') as {
  uploadPortrait: (
    cloud: { uploadFile: (options: Record<string, unknown>) => Promise<{ fileID: string }> },
    payload: Record<string, unknown>,
    workOrderId: string,
    revision: number,
  ) => Promise<Record<string, unknown> | null>
}
const {
  createPortraitJournal,
} = require('../../cloudfunctions/officer-maintenance/portrait-journal')
/* eslint-enable @typescript-eslint/no-require-imports */

const pngFixture = (): Buffer => {
  const buffer = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buffer)
  buffer.writeUInt32BE(256, 16)
  buffer.writeUInt32BE(256, 20)
  return buffer
}

describe('維護工單頭像上傳', () => {
  it('驗證真實圖片尺寸後上傳，回傳檔案參照與服務端 metadata', async () => {
    const uploadFile = vi.fn(async () => ({ fileID: 'cloud://portrait' }))
    const buffer = pngFixture()
    const result = await uploadPortrait(
      { uploadFile },
      {
        portraitUpload: {
          base64: buffer.toString('base64'),
          meta: { mimeType: 'image/png', byteSize: 1, width: 1, height: 1 },
        },
      },
      'wo_test',
      1,
    )

    expect(result).toMatchObject({
      ok: true,
      fileID: 'cloud://portrait',
      meta: { mimeType: 'image/png', byteSize: 24, width: 256, height: 256 },
    })
    expect(uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        cloudPath: expect.stringMatching(/^officer-maintenance\/wo_test\/revision-1-/),
        fileContent: buffer,
      }),
    )
  })

  it('回收延遲到期的競爭檔案，保留資料庫當前及歷史快照已引用的檔案', async () => {
    type Intent = {
      portraitPath: string
      portraitWorkOrderId: string
      portraitCleanupAt: number
      fileID?: string
      base64: string
    }
    const rows = new Map<string, Intent>()
    const winner = 'cloud://test/winner.png'
    const history = 'cloud://test/history.png'
    let now = 1
    const repo = {
      beginPortraitIntent: (id: string, row: Intent) => rows.set(id, row),
      identifyPortraitIntent: (id: string, fileID: string) => {
        rows.get(id)!.fileID = fileID
      },
      removePortraitIntent: (id: string) => rows.delete(id),
      listDuePortraitIntents: (time: number) =>
        [...rows]
          .filter(([, row]) => row.portraitCleanupAt <= time)
          .map(([_id, row]) => ({ _id, portraitCleanupAt: row.portraitCleanupAt })),
      claimPortraitIntent: (id: string, old: number, next: number) => {
        const row = rows.get(id)
        if (!row || row.portraitCleanupAt !== old) return null
        row.portraitCleanupAt = next
        return { ...row }
      },
      findByWorkOrderId: () => ({
        portraitFileId: winner,
        history: [{ snapshot: { portraitFileId: history } }],
      }),
    }
    const cloud = {
      uploadFile: vi.fn(async () => ({ fileID: 'cloud://test/orphan.png' })),
      deleteFile: vi.fn(async ({ fileList }: { fileList: string[] }) => ({
        fileList: fileList.map((fileID) => ({ fileID, status: 0 })),
      })),
    }
    const journal = createPortraitJournal(repo, cloud, () => now)
    for (const cloudPath of ['winner.png', 'history.png', 'orphan.png'])
      await journal.begin({ workOrderId: 'wo_1', cloudPath, base64: 'YQ==' })
    await journal.identify('winner.png', winner)
    await journal.recover()
    expect(cloud.deleteFile).not.toHaveBeenCalled()
    now += 86400001
    await Promise.all([journal.recover(), journal.recover()])
    expect(cloud.uploadFile).toHaveBeenCalledExactlyOnceWith({
      cloudPath: 'orphan.png',
      fileContent: Buffer.from('a'),
    })
    expect(cloud.deleteFile).toHaveBeenCalledExactlyOnceWith({
      fileList: ['cloud://test/orphan.png'],
    })
    expect(rows.size).toBe(0)
  })

  it('刪除回應遺失後可安全重試直到意圖結案', async () => {
    let time = 1
    let fileExists = true
    let firstDelete = true
    let intent: {
      portraitPath: string
      portraitWorkOrderId: string
      base64: string
      fileID: string | null
      portraitCleanupAt: number
    } | null = {
      portraitPath: 'lost.png',
      portraitWorkOrderId: 'wo_1',
      base64: 'YQ==',
      fileID: 'cloud://lost',
      portraitCleanupAt: 0,
    }
    const repo = {
      listDuePortraitIntents: () =>
        intent && intent.portraitCleanupAt <= time
          ? [{ _id: 'one', portraitCleanupAt: intent.portraitCleanupAt }]
          : [],
      claimPortraitIntent: (_id: string, _old: number, next: number) => {
        intent!.portraitCleanupAt = next
        return { ...intent }
      },
      findByWorkOrderId: () => null,
      identifyPortraitIntent: (_id: string, fileID: string | null) => {
        intent!.fileID = fileID
      },
      removePortraitIntent: () => {
        intent = null
      },
    }
    const cloud = {
      uploadFile: async () => {
        fileExists = true
        return { fileID: 'cloud://lost' }
      },
      deleteFile: async () => {
        if (!fileExists) throw new Error('物件不存在')
        fileExists = false
        if (firstDelete) {
          firstDelete = false
          throw new Error('回應遺失')
        }
        return { fileList: [{ fileID: 'cloud://lost', status: 0 }] }
      },
    }
    const journal = createPortraitJournal(repo, cloud, () => time)
    await journal.recover()
    expect(intent).not.toBeNull()
    time += 3600001
    await journal.recover()
    expect(intent).toBeNull()
    expect(fileExists).toBe(false)
  })

  it('拒絕非圖片內容，即使客戶端 metadata 聲稱是 PNG', async () => {
    const uploadFile = vi.fn()
    const result = await uploadPortrait(
      { uploadFile },
      {
        portraitUpload: {
          base64: Buffer.from('not-an-image').toString('base64'),
          meta: { mimeType: 'image/png', byteSize: 12, width: 1, height: 1 },
        },
      },
      'wo_test',
      1,
    )
    expect(result).toMatchObject({ ok: false, code: 'invalid-portrait' })
    expect(uploadFile).not.toHaveBeenCalled()
  })
})
