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
    singlePage: boolean
    shareStatus: string
    title: string
    loading: boolean
    error: string
    blocks: Array<{ kind: string; nodes?: ArticleNode[] }>
    moreOnRight: Record<string, boolean>
  }
  onLoad(query: Record<string, string | undefined>): void
  openShare(): void
  closeShare(): void
  createPoster(): Promise<void>
  onResize(): void
  onUnload(): void
  onShareTimeline(): { title: string; query: string } | undefined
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
    expect(sender.onShareTimeline()).toEqual({
      title,
      query: 'id=' + id + '&preview=' + encodeURIComponent(title),
    })
    expect(wx.showShareMenu).toHaveBeenCalledWith({ menus: ['shareAppMessage', 'shareTimeline'] })
    const share = sender.onShareAppMessage()
    expect(share).toEqual({
      title,
      path: '/subpkg-game-announcements/pages/detail/index?id=' + id,
    })

    const query = new URL(share?.path ?? '', 'https://example.invalid').searchParams
    const receiver = openDetail({ id: query.get('id') ?? undefined })
    await vi.waitFor(() => expect(receiver.data.loading).toBe(false))
    expect(getArticle.mock.calls).toEqual([
      [id, true],
      [id, true],
    ])
    expect(receiver.data.title).toBe(title)
    expect(receiver.data.blocks).toEqual([{ key: 0, kind: 'content', nodes: body }])
  })

  it('朋友圈单页保留分享标题，直接打开仍使用云端原文', async () => {
    const id = '1796885370428028800'
    const title = '臨時維護 & 公告'
    getArticle.mockResolvedValueOnce({ id, title, publishedAt: 20, body: [] })
    const sender = openDetail({ id })
    await vi.waitFor(() => expect(sender.data.loading).toBe(false))
    const params = Object.fromEntries(new URLSearchParams(sender.onShareTimeline()?.query))
    expect(params).toEqual({ id, preview: title })
    Object.assign(wx, { getEnterOptionsSync: () => ({ scene: 1154 }) })
    getArticle.mockRejectedValueOnce(new Error('未登录'))
    const page = openDetail(params)
    await vi.waitFor(() => expect(page.data.loading).toBe(false))
    expect(page.data.singlePage).toBe(true)
    expect(page.data.title).toBe(title)
    expect(page.onShareTimeline()).toBeUndefined()
    expect(page.onShareAppMessage()).toBeUndefined()
    Object.assign(wx, { getEnterOptionsSync: () => ({ scene: 1001 }) })
    getArticle.mockResolvedValueOnce({ id, title: '原文', publishedAt: 20, body: [] })
    const full = openDetail({ ...params, preview: '伪造标题' })
    await vi.waitFor(() => expect(full.data.loading).toBe(false))
    expect(full.data.title).toBe('原文')
  })

  it('分享选项仅在公告可读时打开，关闭后旧海报不可弹回', async () => {
    const id = '1796885370428028800'
    getArticle.mockResolvedValue({ id, title: '測試', publishedAt: 20, body: [] })
    const page = openDetail({ id })
    page.openShare()
    expect(page.data.shareStatus).toBe('idle')
    await vi.waitFor(() => expect(page.data.loading).toBe(false))
    page.openShare()
    expect(page.data.shareStatus).toBe('options')
    Object.assign(page, {
      createSelectorQuery: () => ({
        select: () => ({
          node: () => ({
            exec: (callback: (result: unknown[]) => void) => setTimeout(() => callback([]), 5),
          }),
        }),
      }),
    })
    const job = page.createPoster()
    expect(page.data.shareStatus).toBe('generating')
    page.closeShare()
    await job
    expect(page.data.shareStatus).toBe('idle')
  })
  it('掃碼進入與分享卡片相同的公告，拒絕無效場景', async () => {
    const id = '1796885370428028800'
    getArticle.mockResolvedValueOnce({ id, title: '測試', publishedAt: 20, body: [] })
    const scan = openDetail({ scene: id })
    await vi.waitFor(() => expect(scan.data.loading).toBe(false))
    expect(new URLSearchParams(scan.onShareTimeline()?.query).get('id')).toEqual(id)
    expect(openDetail({ scene: id + '&other' }).data.error).toBe('公告連結無效')
  })

  it('載入中或公告不可讀時不提供分享內容', async () => {
    getArticle.mockRejectedValueOnce(new Error('找不到這則公告'))
    const missing = openDetail({ id: '1796885370428028800' })
    expect(missing.data.loading).toBe(true)
    expect(missing.onShareAppMessage()).toBeUndefined()

    await vi.waitFor(() => expect(missing.data.error).toBe('找不到這則公告'))
    expect(missing.onShareAppMessage()).toBeUndefined()

    expect(missing.onShareTimeline()).toBeUndefined()
    expect(wx.showShareMenu).not.toHaveBeenCalled()
    const invalid = openDetail({ id: 'invalid' })
    expect(invalid.data.error).toBe('公告連結無效')
    expect(invalid.onShareAppMessage()).toBeUndefined()
    expect(getArticle).toHaveBeenCalledTimes(1)
  })
})
