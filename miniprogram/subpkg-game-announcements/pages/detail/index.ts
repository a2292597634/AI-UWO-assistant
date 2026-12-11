import {
  formatAnnouncementTime,
  getAnnouncement,
  isAnnouncementId,
  type ArticleNode,
} from '../../../runtime/game-announcements-service'

type ArticleBlock =
  { kind: 'image'; src: string; alt: string } | { kind: 'table' | 'content'; nodes: ArticleNode[] }

function standaloneImage(nodes: ArticleNode[]): ArticleBlock | null {
  const visible = nodes.filter((node) => !('type' in node) || Boolean(node.text.trim()))
  const node = visible[0]
  if (visible.length !== 1 || !node || 'type' in node) return null
  if (node.name === 'img' && node.attrs?.src) {
    return { kind: 'image', src: node.attrs.src, alt: node.attrs.alt || '公告配圖' }
  }
  if (['p', 'span', 'div'].includes(node.name) && node.children?.length) {
    return standaloneImage(node.children)
  }
  return null
}

function articleBlocks(nodes: ArticleNode[]): ArticleBlock[] {
  const blocks: ArticleBlock[] = []
  for (const node of nodes) {
    const image = standaloneImage([node])
    if (image) {
      blocks.push(image)
    } else if ('name' in node && node.name === 'table') {
      blocks.push({ kind: 'table', nodes: [node] })
    } else {
      const previous = blocks[blocks.length - 1]
      if (previous?.kind === 'content') previous.nodes.push(node)
      else blocks.push({ kind: 'content', nodes: [node] })
    }
  }
  return blocks.map((block, key) => ({ ...block, key }))
}

Page({
  id: '',
  requestVersion: 0,
  data: {
    title: '',
    timeLabel: '',
    loading: true,
    error: '',
    blocks: [] as ReturnType<typeof articleBlocks>,
    failedImageIndexes: {} as Record<string, boolean>,
    loadedImageIndexes: {} as Record<string, boolean>,
  },

  onLoad(query: Record<string, string | undefined>) {
    if (!isAnnouncementId(query.id)) {
      this.setData({ error: '公告連結無效', loading: false })
      return
    }
    this.id = query.id
    void this.loadArticle()
  },

  onUnload() {
    this.requestVersion++
  },

  onImageLoad(event: WechatMiniprogram.BaseEvent) {
    const index: unknown = event.currentTarget.dataset.index
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      this.setData({ ['loadedImageIndexes[' + index + ']']: true })
    }
  },

  onImageError(event: WechatMiniprogram.BaseEvent) {
    const index: unknown = event.currentTarget.dataset.index
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      this.setData({ [`failedImageIndexes[${index}]`]: true })
    }
  },

  async loadArticle() {
    if (!this.id || this.data.title) return
    const version = ++this.requestVersion
    this.setData({ loading: true, error: '' })
    try {
      const article = await getAnnouncement(this.id)
      if (version !== this.requestVersion) return
      this.setData({
        title: article.title,
        timeLabel: formatAnnouncementTime(article.publishedAt),
        blocks: articleBlocks(article.body),
      })
    } catch (error) {
      if (version !== this.requestVersion) return
      this.setData({
        error:
          error instanceof Error && error.message === '找不到這則公告'
            ? error.message
            : '暫時無法載入公告，請再試一次',
      })
    } finally {
      if (version === this.requestVersion) this.setData({ loading: false })
    }
  },
})
