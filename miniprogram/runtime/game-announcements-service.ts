import { CLOUDBASE_ENV_ID } from './cloudbase-config'
import { fleetShareRoutes } from '../contracts/fleet-share'
import { foreground, inVisit, localReadOptions } from './foreground'
import { callSharedCloudFunction } from './shared-cloud-client'

export interface AnnouncementCursor {
  id: string
  publishedAt: number
}
export interface AnnouncementSummary extends AnnouncementCursor {
  title: string
  contentRevision?: string
}
interface ElementNode {
  name: string
  attrs?: Record<string, string>
  children?: ArticleNode[]
}
export type ArticleNode = { type: 'text'; text: string } | ElementNode
export interface AnnouncementDetail extends AnnouncementSummary {
  body: ArticleNode[]
}

export const announcementTableColumnMinWidth = 68

const idPattern = /^\d{19}$/
const allowedImage =
  /^https:\/\/static-bbs\.line\.games\/(?:qa\/)?floor\/bbs\/article\/\d{8}\/[a-z0-9_-]+\.(?:png|gif|jpe?g|webp)$/i
const validStyle =
  /^(?:text-align:(?:left|center|right|justify)|font-weight:(?:bold|[5-9]00)|font-style:italic|text-decoration:(?:line-through|underline))$/
const allowedTags = new Set(
  'p div span h1 h2 h3 h4 h5 h6 b strong em i u s strike del br hr blockquote ul ol li table tbody thead tfoot tr td th img'.split(
    ' ',
  ),
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const isAnnouncementId = (value: unknown): value is string =>
  typeof value === 'string' && idPattern.test(value)

function isCursor(value: unknown): value is AnnouncementCursor {
  return (
    isRecord(value) &&
    isAnnouncementId(value.id) &&
    typeof value.publishedAt === 'number' &&
    Number.isSafeInteger(value.publishedAt) &&
    value.publishedAt > 0 &&
    value.publishedAt < 8_000_000_000_000
  )
}

function isSummary(value: unknown): value is AnnouncementSummary {
  return isRecord(value) && typeof value.title === 'string' && isCursor(value)
}

// 舊雲無版號，錯誤版號亦按舊雲處理。禁止以 checkedAt 或標題相同推斷正文未改。
function summary({
  id,
  title,
  publishedAt,
  contentRevision,
}: AnnouncementSummary): AnnouncementSummary {
  return {
    id,
    title,
    publishedAt,
    ...(typeof contentRevision === 'string' && /^[a-f0-9]{64}$/.test(contentRevision)
      ? { contentRevision }
      : {}),
  }
}

function renderNodes(source: unknown[], depth = 0): ArticleNode[] {
  if (depth > 48) return []
  return source.flatMap<ArticleNode>((node) => {
    if (!isRecord(node)) return []
    if (node.type === 'text' && typeof node.text === 'string') {
      return [{ type: 'text', text: node.text }]
    }
    if (typeof node.name !== 'string' || !allowedTags.has(node.name)) return []
    const sourceAttrs = isRecord(node.attrs) ? node.attrs : {}
    if (node.name === 'img') {
      const src = sourceAttrs.src
      if (typeof src !== 'string' || !allowedImage.test(src)) return []
      return [
        {
          name: 'img',
          attrs: {
            src,
            alt: typeof sourceAttrs.alt === 'string' ? sourceAttrs.alt.slice(0, 200) : '',
            style: 'max-width:100%;height:auto;',
          },
        },
      ]
    }

    const attrs: Record<string, string> = {}
    const style =
      typeof sourceAttrs.style === 'string'
        ? sourceAttrs.style
            .split(';')
            .filter((rule) => validStyle.test(rule))
            .join(';')
        : ''
    if (style) attrs.style = style
    if (node.name === 'table') {
      attrs.style = 'width:100%;min-width:100%;border-collapse:collapse;'
    }
    if (node.name === 'td' || node.name === 'th') {
      attrs.style =
        `min-width:${announcementTableColumnMinWidth}px;padding:6px;border:1px solid #c8bda4;` +
        (style ? style + ';' : '')
      for (const key of ['colspan', 'rowspan']) {
        const span = sourceAttrs[key]
        if (typeof span === 'string' && /^(?:[1-9]|[1-3]\d|40)$/.test(span)) attrs[key] = span
      }
    }
    const children = Array.isArray(node.children) ? renderNodes(node.children, depth + 1) : []
    return [{ name: node.name, attrs, children }]
  })
}

export function formatAnnouncementTime(publishedAt: number): string {
  const officialTime = new Date(publishedAt + 9 * 3_600_000).toISOString()
  return officialTime.slice(0, 16).replace('T', ' ') + ' (UTC+9)'
}

export class NewsReadError extends Error {
  constructor(readonly reason: 'missing' | 'denied' | 'unavailable') {
    super(reason === 'missing' ? '找不到這則公告' : '暫時無法取得公告，請再試一次')
  }
}
async function request(data: Record<string, unknown>): Promise<unknown> {
  const { result } = await callSharedCloudFunction({ name: 'game-announcements', data })
  if (!isRecord(result) || result.ok !== true) {
    if (isRecord(result) && result.code === 'NOT_FOUND') throw new NewsReadError('missing')
    if (isRecord(result) && result.code === 'FORBIDDEN') throw new NewsReadError('denied')
    throw new NewsReadError('unavailable')
  }
  return result.data
}

export async function listAnnouncements(keyword: string, cursor: AnnouncementCursor | null) {
  return decodeList(await request({ action: 'list', keyword, cursor }))
}
export function decodeList(response: unknown) {
  if (
    !isRecord(response) ||
    !Array.isArray(response.items) ||
    response.items.length > 20 ||
    !response.items.every(isSummary) ||
    !(response.nextCursor === null || isCursor(response.nextCursor))
  )
    throw new Error('公告資料格式無效')
  return {
    items: response.items.map(summary),
    nextCursor:
      response.nextCursor === null
        ? null
        : { id: response.nextCursor.id, publishedAt: response.nextCursor.publishedAt },
  }
}

export async function getAnnouncement(id: string): Promise<AnnouncementDetail> {
  return decodeArticle(id, await request({ action: 'detail', id }))
}
export function decodeArticle(id: string, response: unknown): AnnouncementDetail {
  if (
    !isRecord(response) ||
    !Array.isArray(response.body) ||
    !isSummary(response) ||
    response.id !== id
  ) {
    throw new Error('公告資料格式無效')
  }
  return {
    ...summary(response),
    body: renderNodes(response.body),
  }
}

type ShareTarget = { target: 'adventure' | 'battle' } | { target: 'announcement'; id: string }

// 未部署、超時或回包損壞時仍可分享圖片，不能用舊端碼代替。
export async function getShareCode(
  target: ShareTarget,
  onUnavailable?: (error: NewsReadError) => void,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      // 即使畫布已關閉、逾時或改用無碼分享，明確撤回依然必須先使本機副本失效。
      request({ action: 'shareCode', ...target }).catch((error) => {
        if (
          target.target === 'announcement' &&
          error instanceof NewsReadError &&
          error.reason !== 'unavailable'
        )
          onUnavailable?.(error)
        throw error
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 4000)
      }),
    ])
    if (!isRecord(result)) return ''
    const code = result.base64
    if (
      typeof code !== 'string' ||
      code.length > 350000 ||
      code.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(code)
    )
      return ''
    if (code.startsWith('/9j/')) return 'data:image/jpeg;base64,' + code
    if (code.startsWith('iVBORw0KGgo')) return 'data:image/png;base64,' + code
    return ''
  } catch (error) {
    if (
      target.target === 'announcement' &&
      error instanceof NewsReadError &&
      error.reason !== 'unavailable'
    )
      throw error
    return ''
  } finally {
    clearTimeout(timer)
  }
}

interface CodeEntry {
  pending?: Promise<string>
  src?: string
}
const codeSessions = new WeakMap<object, Map<string, CodeEntry>>()
type FleetTarget = keyof typeof fleetShareRoutes
function codeKey(target: FleetTarget) {
  if (!localReadOptions.fleetCodes) return
  try {
    const app = wx.getAccountInfoSync().miniProgram
    if (
      app.appId !== 'wxd0bc7afdc9cd334a' ||
      !['release', 'develop', 'trial'].includes(app.envVersion)
    )
      return
    return [
      app.appId,
      CLOUDBASE_ENV_ID,
      app.envVersion,
      app.version,
      'release',
      fleetShareRoutes[target],
      target,
    ].join('|')
  } catch {
    return
  }
}

// 只保留畫布確實載入過的公用配隊入口碼。每次分享仍要依當前艦隊重新繪圖。
export async function fleetCode(target: FleetTarget) {
  const visit = foreground()
  const key = codeKey(target)
  if (!key || !visit.visible) return { src: await getShareCode({ target }), drawn: () => {} }
  const entries = codeSessions.get(visit.id) ?? new Map<string, CodeEntry>()
  codeSessions.set(visit.id, entries)
  const previous = entries.get(key)
  const entry: CodeEntry = previous?.src || previous?.pending ? previous : {}
  if (!entry.src && !entry.pending) {
    entries.set(key, entry)
    entry.pending = getShareCode({ target }).finally(() => {
      entry.pending = undefined
    })
  }
  const src = entry.src ?? (await entry.pending) ?? ''
  if (!src && entries.get(key) === entry) entries.delete(key)
  return {
    src,
    drawn(loaded: boolean) {
      if (!inVisit(visit) || key !== codeKey(target) || entries.get(key) !== entry) return
      entries.delete(key)
      if (!loaded || !src) return
      entry.src = src
      entries.set(key, entry)
      let bytes = 0,
        count = 0
      for (const [id, row] of [...entries].reverse()) {
        if (!row.src) continue
        if (count >= 3 || bytes + row.src.length > 512 * 1024) entries.delete(id)
        else {
          bytes += row.src.length
          count++
        }
      }
    },
  }
}
