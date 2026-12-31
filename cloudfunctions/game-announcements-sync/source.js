const { fetchMs, pageRetryMs } = require('./budget')
const { load } = require('cheerio')

const origin = 'https://uwo.floor.line.games'
const idPattern = /^\d{19}$/
// 2026-12-31 開始同步活動欄。排除切換時已上架的舊活動，保留當天漏收的新年活動。
const existingEventIds = new Set([
  '1797927571667019415',
  '1797927554520024190',
  '1797301634080000368',
  '1796608127462006502',
  '1796608112935007518',
  '1796608098671015575',
  '1786091401629029387',
  '1738828833136016750',
  '1704261365658026801',
])
const imageSource =
  /^https:\/\/static-bbs\.line\.games\/(?:qa\/)?floor\/bbs\/article\/\d{8}\/[a-z0-9_-]+\.(?:png|gif|jpe?g|webp)$/i
const tags = new Set(
  'p div span h1 h2 h3 h4 h5 h6 b strong em i u s strike del br hr blockquote ul ol li table tbody thead tfoot tr td th img'.split(
    ' ',
  ),
)
const blockTags = new Set(
  'p div h1 h2 h3 h4 h5 h6 br hr blockquote ul ol li table tbody thead tfoot tr td th img'.split(
    ' ',
  ),
)
const ignoredTags = new Set(
  'script style noscript iframe object embed template svg math video audio'.split(' '),
)
const alignments = new Set(['left', 'center', 'right', 'justify'])
const maxResponseBytes = 2 * 1024 * 1024

function listIds($, links, observe) {
  const ids = new Set()
  links.each((_, element) => {
    const link = $(element)
    const id = link.attr('article-id')
    if (idPattern.test(id) && link.attr('href') === '/tw/bbsCmn/detail/' + id) {
      ids.add(id)
      observe?.(id, link.find('.ago').first().text().trim())
    }
  })
  return [...ids]
}

function parseList(html, observe) {
  const $ = load(html)
  const ids = listIds(
    $,
    $('a.bbs-detail-link[data-status="NORMAL"][data-bbs-id="notice_tw"]'),
    observe,
  )
  if (!ids.length) throw new Error('官網公告索引未找到公告')
  return ids
}

function parsePublishedAt(raw) {
  const match = raw.match(
    /^(\d{4})\.(\d{2})\.(\d{2})\s+星期[一二三四五六日天]\s+(\d{2}):(\d{2})\s+\(UTC\s*\+\s*9\)$/,
  )
  if (!match) throw new Error('官網發布時間格式不明')
  const [, year, month, day, hour, minute] = match
  const isoMinute = year + '-' + month + '-' + day + 'T' + hour + ':' + minute
  const publishedAt = Date.parse(isoMinute + ':00+09:00')
  if (
    !Number.isFinite(publishedAt) ||
    new Date(publishedAt + 9 * 3600000).toISOString().slice(0, 16) !== isoMinute
  ) {
    throw new Error('官網發布時間無效')
  }
  return publishedAt
}

function copyStyle(element) {
  const alignment = element.attribs.class?.match(
    /(?:^|\s)ql-align-(left|center|right|justify)(?:\s|$)/,
  )?.[1]
  const styles = new Map(alignment ? [['text-align', alignment]] : [])
  for (const item of (element.attribs.style || '').split(';')) {
    const [name, value] = item
      .toLowerCase()
      .split(':')
      .map((part) => part.trim())
    if (
      (name === 'text-align' && alignments.has(value)) ||
      (name === 'font-weight' && /^(?:bold|[5-9]00)$/.test(value)) ||
      (name === 'font-style' && value === 'italic') ||
      (name === 'text-decoration' && /^(?:line-through|underline)$/.test(value))
    )
      styles.set(name, value)
  }
  return [...styles].map(([name, value]) => name + ':' + value).join(';')
}

function toNodes(element, depth = 0) {
  if (depth > 48 || ignoredTags.has(element.name)) return []
  if (element.type === 'text') return [{ type: 'text', text: element.data }]
  if (element.type !== 'tag') return []
  if (element.name === 'img') {
    const src = element.attribs.src
    if (!imageSource.test(src)) return []
    return [{ name: 'img', attrs: { src, alt: (element.attribs.alt || '').slice(0, 200) } }]
  }
  const children = element.children.flatMap((child) => toNodes(child, depth + 1))
  if (!tags.has(element.name)) return children
  const attrs = {}
  const style = copyStyle(element)
  if (style) attrs.style = style
  if (element.name === 'td' || element.name === 'th') {
    for (const attr of ['colspan', 'rowspan']) {
      if (/^(?:[1-9]|[1-3]\d|40)$/.test(element.attribs[attr])) attrs[attr] = element.attribs[attr]
    }
  }
  return [
    {
      name: element.name,
      ...(Object.keys(attrs).length && { attrs }),
      ...(children.length && { children }),
    },
  ]
}

function searchText(node) {
  if (node.type === 'text') return node.text
  const text = node.name === 'img' ? node.attrs.alt : (node.children || []).map(searchText).join('')
  return blockTags.has(node.name) ? ' ' + text + ' ' : text
}

function parseArticle(html, id) {
  const $ = load(html)
  const title = $('#title').text().trim()
  const content = $('.content.ql-editor')
  if ($('#article-id').val() !== id || !title || title.length > 500 || content.length !== 1) {
    throw new Error('官網公告詳情不完整')
  }
  const publishedAt = parsePublishedAt($('.date').first().text().trim())
  const body = content
    .contents()
    .toArray()
    .flatMap((element) => toNodes(element))
  const text = body.map(searchText).join('')
  if (!text.trim() && !JSON.stringify(body).includes('"name":"img"'))
    throw new Error('官網公告正文為空')
  const document = {
    id,
    title,
    publishedAt,
    body,
    searchText: (title + ' ' + text).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase(),
  }
  if (Buffer.byteLength(JSON.stringify(document)) > 760 * 1024)
    throw new Error('官網公告超出單篇大小限制')
  return document
}

async function fetchHtml(path) {
  const response = await globalThis.fetch(origin + path, {
    redirect: 'error',
    headers: { accept: 'text/html', 'accept-language': 'zh-TW' },
    signal: globalThis.AbortSignal.timeout(fetchMs),
  })
  if (
    !response.ok ||
    !response.headers.get('content-type')?.includes('text/html') ||
    !response.body
  ) {
    await response.body?.cancel()
    throw Object.assign(new Error('官網返回非預期回應：' + response.status), {
      officialStatus: response.status,
    })
  }
  const chunks = []
  let size = 0
  for await (const buffer of response.body) {
    size += buffer.byteLength
    if (size > maxResponseBytes) throw new Error('官網回應超出大小限制')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// 單頁短暫失敗時先只補取該頁。兩頁並行，避免海外連線逾時相加。
async function readListPage(page, observe) {
  const loadPage = async () =>
    parseList(await fetchHtml('/tw/bbs/notice/notice_tw/' + page), observe)
  try {
    return await loadPage()
  } catch (error) {
    // 官網拒絕存取時，本輪不再向相同頁面送出請求。
    if (error?.officialStatus === 403) throw error
    await new Promise((resolve) => setTimeout(resolve, pageRetryMs))
    return loadPage()
  }
}

async function readOfficialList(observe) {
  const pages = await Promise.allSettled(
    [1, 2].map(async (page) => {
      const ids = await readListPage(page, observe)
      if (ids.length > 100) throw new Error('官網公告索引超出預期')
      return ids
    }),
  )
  const missingPages = pages.flatMap((result, i) => (result.status === 'rejected' ? [i + 1] : []))
  const deniedPages = pages.flatMap((result, i) =>
    result.status === 'rejected' && result.reason?.officialStatus === 403 ? [i + 1] : [],
  )
  const incomplete = deniedPages.length ? { missingPages, deniedPages } : { missingPages }
  // 首頁不可信時，單靠次頁無法確認哪一篇是下一則公告。保留原資料等候下輪。
  if (pages[0].status === 'rejected') return { ids: [], ...incomplete }
  const first = pages[0].value
  if (pages[1].status === 'rejected') return { ids: first, ...incomplete }
  const ids = [...new Set([...first, ...pages[1].value])]
  return ids.length > 100 ? { ids: first, missingPages: [2] } : { ids, missingPages }
}

async function readOfficialEvents() {
  try {
    const $ = load(await fetchHtml('/tw/bbs/notice/event_tw/1?eventProcessYn=Y'))
    const list = $('.pane.active ul.image-board.event')
    if ($('#bbsBbsId').val() !== 'event_tw' || list.length !== 1) throw Error('官網活動索引不完整')
    const links = list.find('a.bbs-detail-link[data-status="NORMAL"][data-bbs-id="event_tw"]')
    const ids = listIds($, links)
    if ((links.length && !ids.length) || ids.length > 100) throw Error('官網活動索引無效')
    return { ids: ids.filter((id) => !existingEventIds.has(id)) }
  } catch (error) {
    return { ids: [], unavailable: true, denied: error?.officialStatus === 403 }
  }
}

async function readOfficialArticle(id) {
  if (!idPattern.test(id)) throw new Error('公告 ID 無效')
  return parseArticle(await fetchHtml('/tw/bbsCmn/detail/' + id), id)
}

module.exports = {
  parseList,
  parseArticle,
  readOfficialList,
  readOfficialEvents,
  readOfficialArticle,
}
