import type { ReportUploads } from './officer-error-report-service'

const operationId = () =>
  `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`

// 一個編輯實例可重用已核實的同圖回執。只有完全相同的建單或補充內容才沿用寫入編號。
export class ReportEdit {
  readonly uploads: ReportUploads = { operationId: operationId(), uploaded: new Map() }
  private readonly operations = new Map<string, string>()
  operationFor(input: object) {
    const key = JSON.stringify(input)
    const id = this.operations.get(key) ?? operationId()
    this.operations.set(key, id)
    return id
  }
}

export async function chooseReportImages(
  remaining: number,
  current: () => boolean,
): Promise<string[]> {
  try {
    const response = await wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
    })
    if (!current()) return []
    return response.tempFiles
      .map((file) => file.tempFilePath)
      .filter(Boolean)
      .slice(0, remaining)
  } catch (error) {
    const message = String(
      (error as { errMsg?: string })?.errMsg ?? (error instanceof Error ? error.message : ''),
    )
    if (!/cancel/i.test(message) && current()) {
      const title = /auth|deny|denied|permission|authorize|權限|权限/i.test(message)
        ? '請在設定允許相簿或相機權限'
        : '選圖失敗，請重試'
      wx.showToast({ title, icon: 'none' })
    }
    return []
  }
}
