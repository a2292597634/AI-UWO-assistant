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
  }
  onLoad(query: Record<string, string | undefined>): void
  onShareAppMessage(): { title: string; path: string } | undefined
  setData(patch: Partial<DetailPage['data']>): void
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
    setData(patch) {
      Object.assign(this.data, patch)
    },
  }
  page.onLoad(query)
  return page
}

describe('分享公告詳情', () => {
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
