export {
  announcementWithdrawn,
  announcementRevision,
  subscribeAnnouncementWithdrawals,
  subscribeAnnouncementCatalog,
} from './announcement-catalog'
import {
  captureInvalidation,
  readCatalog,
  searchCatalog,
  ensureCurrentCatalog,
  announcementWithdrawn,
} from './announcement-catalog'
import { CLOUDBASE_ENV_ID } from './cloudbase-config'
import { fleetShareRoutes } from '../contracts/fleet-share'
import { foreground, inVisit, localReadOptions } from './foreground'
import { callSharedCloudFunction, retryCloudInitialization } from './shared-cloud-client'

export interface AnnouncementCursor {
  id: string
  publishedAt: number
}
export interface AnnouncementSummary extends AnnouncementCursor {
  title: string
  updatedAt?: number
  contentRevision?: string
}
interface ElementNode {
  name: string
  attrs?: Record<string, string>
  children?: ArticleNode[]
}
export type ArticleNode = { type: 'text'; text: string } | ElementNode
export interface AnnouncementDetail extends AnnouncementSummary {
  checkedAt?: number
  staleAt?: number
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
  updatedAt,
  contentRevision,
}: AnnouncementSummary): AnnouncementSummary {
  return {
    id,
    title,
    publishedAt,
    ...(typeof updatedAt === 'number' &&
    Number.isSafeInteger(updatedAt) &&
    updatedAt > 0 &&
    updatedAt < 8_000_000_000_000
      ? { updatedAt }
      : {}),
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
class ReplacedSnapshot extends Error {}
async function request(data: Record<string, unknown>): Promise<unknown> {
  const fileId =
    typeof data.file === 'string' ? /^articles\/(\d{19})-/.exec(data.file)?.[1] : undefined
  const invalidate = data.action === 'snapshot' ? captureInvalidation(fileId ?? '') : undefined
  const { result } = await callSharedCloudFunction({ name: 'game-announcements', data })
  if (!isRecord(result) || result.ok !== true) {
    if (isRecord(result) && result.code === 'WITHDRAWN' && fileId) {
      invalidate?.(true)
      throw new NewsReadError('missing')
    }
    if (isRecord(result) && result.code === 'REPLACED' && data.action === 'snapshot')
      throw new ReplacedSnapshot()
    if (isRecord(result) && result.code === 'FORBIDDEN') invalidate?.(false)
    if (isRecord(result) && result.code === 'NOT_FOUND') throw new NewsReadError('missing')
    if (isRecord(result) && result.code === 'FORBIDDEN') throw new NewsReadError('denied')
    throw new NewsReadError('unavailable')
  }
  return result.data
}

// 限既有公告服務轉交可見的靜態檔案，避免網路直連 PG 存儲網關觸發元資料讀取。
async function staticFile(file: string): Promise<unknown> {
  try {
    if (wx.getAccountInfoSync().miniProgram.appId !== 'wxd0bc7afdc9cd334a') throw Error()
  } catch {
    throw new NewsReadError('denied')
  }
  return limitedRead(request({ action: 'snapshot', file }))
}
async function limitedRead<T>(job: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      job,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new NewsReadError('unavailable')), 12000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function listAnnouncements(
  keyword: string,
  cursor: AnnouncementCursor | null,
  force = false,
): Promise<ReturnType<typeof decodeList>> {
  if (keyword.length > 80 || (cursor !== null && !isCursor(cursor))) throw Error('公告查詢無效')
  if (force) await limitedRead(retryCloudInitialization())
  const { index, staleAt, at: checkedAt } = await readCatalog(staticFile, force)
  const key = keyword.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  let source = index.items
  if (key) {
    try {
      source = await searchCatalog(staticFile, index, key)
    } catch (error) {
      if (!(error instanceof ReplacedSnapshot)) throw error
      ensureCurrentCatalog(index)
      if (force) throw new NewsReadError('unavailable')
      return listAnnouncements(keyword, cursor, true)
    }
  }
  ensureCurrentCatalog(index)
  const rows = cursor
    ? source.filter(
        (row) =>
          row.publishedAt < cursor.publishedAt ||
          (row.publishedAt === cursor.publishedAt && row.id < cursor.id),
      )
    : source
  const items = rows.slice(0, 20)
  const last = items[items.length - 1]
  return {
    ...decodeList({
      items,
      nextCursor: rows.length > 20 ? { id: last.id, publishedAt: last.publishedAt } : null,
    }),
    checkedAt,
    ...(staleAt ? { staleAt } : {}),
  }
}
export function decodeList(response: unknown): {
  items: AnnouncementSummary[]
  nextCursor: AnnouncementCursor | null
  checkedAt?: number
  staleAt?: number
} {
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

export async function getAnnouncement(id: string, force = false): Promise<AnnouncementDetail> {
  if (!isAnnouncementId(id) || announcementWithdrawn(id)) throw new NewsReadError('missing')
  if (force) await limitedRead(retryCloudInitialization())
  const { index, staleAt, at: checkedAt } = await readCatalog(staticFile, force)
  const row = index.items.find((item) => item.id === id)
  if (!row) throw new NewsReadError(staleAt ? 'unavailable' : 'missing')
  let doc: AnnouncementDetail
  try {
    doc = decodeArticle(
      id,
      await staticFile('articles/' + id + '-' + row.contentRevision + '.json'),
    )
  } catch (error) {
    if (!(error instanceof ReplacedSnapshot)) throw error
    ensureCurrentCatalog(index)
    if (force) throw new NewsReadError('unavailable')
    return getAnnouncement(id, true)
  }
  if (announcementWithdrawn(id)) throw new NewsReadError('missing')
  ensureCurrentCatalog(index)
  if (
    doc.contentRevision !== row.contentRevision ||
    doc.title !== row.title ||
    doc.publishedAt !== row.publishedAt ||
    !doc.body.length
  )
    throw new NewsReadError('unavailable')
  return { ...summary(row), body: doc.body, checkedAt, ...(staleAt ? { staleAt } : {}) }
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
    const revoke = target.target === 'announcement' ? captureInvalidation(target.id) : undefined
    const result = await Promise.race([
      // 即使畫布已關閉、逾時或改用無碼分享，明確撤回依然必須先使本機副本失效。
      request({ action: 'shareCode', ...target }).catch((error) => {
        if (
          target.target === 'announcement' &&
          error instanceof NewsReadError &&
          error.reason !== 'unavailable'
        ) {
          revoke?.(error.reason === 'missing')
          onUnavailable?.(error)
        }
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
