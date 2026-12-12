import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAnnouncement,
  type ArticleNode,
} from '../../miniprogram/runtime/game-announcements-service'

vi.mock('../../miniprogram/runtime/game-announcements-service', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../miniprogram/runtime/game-announcements-service')
  >()),
  getAnnouncement: vi.fn(),
}))

interface DetailPage {
  data: {
    title: string
    loading: boolean
    error: string
    blocks: Array<{ kind: string; nodes?: ArticleNode[] }>
    moreOnRight: Record<string, boolean>
  }
  onLoad(query: Record<string, string | undefined>): void
  onResize(): void
  onUnload(): void
  onShareAppMessage(): { title: string; path: string } | undefined
  setData(patch: Partial<DetailPage['data']>, callback?: () => void): void
}

let pageDefinition: Omit<DetailPage, 'setData'>
const getArticle = vi.mocked(getAnnouncement)

beforeAll(async () => {
  vi.stubGlobal('Page', (definition: typeof pageDefinition) => {
    pageDefinition = definition
  })
  await import('../../miniprogram/subpkg-game-announcements/pages/detail/index')
})

beforeEach(() => {
  getArticle.mockReset()
  vi.stubGlobal('wx', { hideShareMenu: vi.fn(), showShareMenu: vi.fn() })
})

afterAll(() => vi.unstubAllGlobals())

function openDetail(query: Record<string, string | undefined>): DetailPage {
  const page: DetailPage = {
    ...pageDefinition,
    data: structuredClone(pageDefinition.data),
    setData(patch, callback) {
      Object.assign(this.data, patch)
      callback?.()
    },
  }
  page.onLoad(query)
  return page
}

describe('分享公告詳情', () => {
  it('寬表隨視口重測，換公告後不沿用上一頁的提示', async () => {
    const wideId = '1761810727906002495'
    const narrowId = '1796885370428028800'
    const body: ArticleNode[] = [
      { name: 'table', children: [{ name: 'tr', children: [{ name: 'td' }] }] },
    ]
    let viewport = 320
    const tableQuery = (width: number) => {
      const query = {
        selectAll: () => query,
        fields: () => query,
        exec: (callback: (result: unknown[]) => void) =>
          callback([[{ id: 'table0', width: viewport, scrollLeft: 0 }], [{ width }]]),
      }
      return query
    }
    getArticle.mockResolvedValueOnce({ id: wideId, title: '寬表', publishedAt: 1, body })
    const wide = openDetail({ id: wideId })
    Object.assign(wide, { createSelectorQuery: () => tableQuery(484) })
    await vi.waitFor(() => expect(wide.data.moreOnRight.table0).toBe(true))
    viewport = 600
    wide.onResize()
    expect(wide.data.moreOnRight.table0).toBeFalsy()
    wide.onUnload()

    viewport = 320
    getArticle.mockResolvedValueOnce({ id: narrowId, title: '窄表', publishedAt: 2, body })
    const narrow = openDetail({ id: narrowId })
    Object.assign(narrow, { createSelectorQuery: () => tableQuery(320) })
    await vi.waitFor(() => expect(narrow.data.loading).toBe(false))
    expect(narrow.data.moreOnRight.table0).toBeFalsy()
    expect(narrow.onShareAppMessage()?.path).toBe(
      '/subpkg-game-announcements/pages/detail/index?id=' + narrowId,
    )
  })
  it.each([
    ['1796885370428028800', '臨時維護公告'],
    ['1761810727906002495', '欄位擴充費用詳細說明'],
  ])('讓接收者直接開啟公告 %s 的正文', async (id, title) => {
    const body: ArticleNode[] = [{ type: 'text', text: title + '正文' }]
    getArticle.mockResolvedValue({ id, title, publishedAt: 1796885370000, body })

    const sender = openDetail({ id })
    await vi.waitFor(() => expect(sender.data.loading).toBe(false))
    const share = sender.onShareAppMessage()
    expect(share).toEqual({
      title,
      path: '/subpkg-game-announcements/pages/detail/index?id=' + id,
    })

    const query = new URL(share?.path ?? '', 'https://example.invalid').searchParams
    const receiver = openDetail({ id: query.get('id') ?? undefined })
    await vi.waitFor(() => expect(receiver.data.loading).toBe(false))
    expect(getArticle.mock.calls).toEqual([[id], [id]])
    expect(receiver.data.title).toBe(title)
    expect(receiver.data.blocks).toEqual([{ key: 0, kind: 'content', nodes: body }])
  })

  it('載入中或公告不可讀時不提供分享內容', async () => {
    getArticle.mockRejectedValueOnce(new Error('找不到這則公告'))
    const missing = openDetail({ id: '1796885370428028800' })
    expect(missing.data.loading).toBe(true)
    expect(missing.onShareAppMessage()).toBeUndefined()

    await vi.waitFor(() => expect(missing.data.error).toBe('找不到這則公告'))
    expect(missing.onShareAppMessage()).toBeUndefined()

    const invalid = openDetail({ id: 'invalid' })
    expect(invalid.data.error).toBe('公告連結無效')
    expect(invalid.onShareAppMessage()).toBeUndefined()
    expect(getArticle).toHaveBeenCalledTimes(1)
  })
})
