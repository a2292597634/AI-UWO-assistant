const { createHash } = require('node:crypto')
const { articleRecord } = require('./sync')

const privatePath = 'private/state.json'
const idPattern = /^\d{19}$/
const sortItems = (a, b) => b.publishedAt - a.publishedAt || b.id.localeCompare(a.id)
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const bodyPath = (item) => 'articles/' + item.id + '-' + item.contentRevision + '.json'
const listPath = (current) => 'list-' + current + '.json'
const searchPath = (current) => 'search-' + current + '.json'

// 只接受已清洗的節點，公開快照不散佈資料庫欄位或未驗證的圖片網址。
function validateNode(node, depth = 0) {
  if (depth > 48 || !node || typeof node !== 'object') throw Error('公告節點無效')
  if (
    node.type === 'text' &&
    typeof node.text === 'string' &&
    Object.keys(node).every((k) => k === 'type' || k === 'text')
  )
    return
  if (
    !/^(p|div|span|h[1-6]|b|strong|em|i|u|s|strike|del|br|hr|blockquote|ul|ol|li|table|tbody|thead|tfoot|tr|td|th|img)$/.test(
      node.name,
    ) ||
    !Object.keys(node).every((k) => ['name', 'attrs', 'children'].includes(k)) ||
    Object.entries(node.attrs ?? {}).some(
      ([k, v]) =>
        !['src', 'alt', 'style', 'rowspan', 'colspan'].includes(k) || typeof v !== 'string',
    ) ||
    (node.name === 'img' &&
      !/^https:\/\/static-bbs\.line\.games\/(?:qa\/)?floor\/bbs\/article\/\d{8}\/[a-z0-9_-]+\.(?:png|gif|jpe?g|webp)$/i.test(
        node.attrs?.src,
      ))
  )
    throw Error('公告節點無效')
  if (node.children) node.children.forEach((child) => validateNode(child, depth + 1))
}
function document(row) {
  const { title, publishedAt, body } = row
  const id = row.id ?? row._id
  if (
    typeof id !== 'string' ||
    !idPattern.test(id) ||
    (row._id && row._id !== id) ||
    typeof title !== 'string' ||
    !title.trim() ||
    !Number.isSafeInteger(publishedAt) ||
    publishedAt <= 0 ||
    !Array.isArray(body) ||
    !body.length
  )
    throw Error('公告內容無效')
  body.forEach((node) => validateNode(node))
  const { contentRevision } = articleRecord({ title, publishedAt, body }, 0)
  return { id, title, publishedAt, contentRevision, body }
}
function texts(body) {
  return body
    .map((node) =>
      node.type === 'text'
        ? node.text
        : node.name === 'img'
          ? (node.attrs.alt ?? '')
          : (/^(p|div|h[1-6]|br|hr|blockquote|ul|ol|li|table|tbody|thead|tfoot|tr|td|th)$/.test(
              node.name,
            )
              ? ' '
              : '') +
            texts(node.children ?? []) +
            (/^(p|div|h[1-6]|br|hr|blockquote|ul|ol|li|table|tbody|thead|tfoot|tr|td|th)$/.test(
              node.name,
            )
              ? ' '
              : ''),
    )
    .join('')
}
function searchText(doc) {
  return (doc.title + ' ' + texts(doc.body))
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}
function summary({ body: _body, ...row }) {
  return row
}

async function writeIndex(store, items, search) {
  items.sort(sortItems)
  const current = hash(items)
  const records = items.map(({ id }) => {
    const text = search.get(id)
    if (typeof text !== 'string') throw Error('公告搜尋索引不完整')
    return { id, text }
  })
  await store.put(searchPath(current), { version: current, items: records })
  await store.put(listPath(current), { version: current, items })
  return current
}
function pointer({ current, previous, previousAt, withdrawn, at }) {
  return {
    schema: 1,
    current,
    previous,
    withdrawn,
    at,
    ...(previous && previousAt ? { previousAt } : {}),
  }
}

// 只給離線移轉工具使用。建立基線不產生投遞工作，定時器不能自行重新建檔。
async function seed(store, rows, at) {
  if (!rows.length || !Number.isSafeInteger(at) || at <= 0) throw Error('需要完整基線')
  const items = [],
    search = new Map()
  for (const row of rows) {
    const doc = document(row)
    if (search.has(doc.id) || doc.publishedAt > at) throw Error('重複或未到期公告')
    search.set(doc.id, searchText(doc))
    items.push(summary(doc))
    await store.put(bodyPath(doc), doc)
  }
  const current = await writeIndex(store, items, search)
  const state = {
    schema: 1,
    current,
    previous: null,
    at,
    seededAt: at,
    withdrawn: [],
    pending: [],
    publishing: false,
  }
  await store.put(privatePath, state)
  await store.put('version.previous.json', pointer(state))
  await store.put('version.json', pointer(state))
}

const { hasTime, requireTime } = require('./budget')
const { processArticles } = require('./sync')
const revision = /^[a-f0-9]{64}$/

// 以使用者讀到的文字和圖片順序判別是否提醒；純排版仍可刷新公開頁面。
function changes(doc) {
  const parts = []
  let text = ''
  function endText() {
    const value = text.normalize('NFC').replace(/\s+/g, '')
    if (value) parts.push(['text', value])
    text = ''
  }
  function walk(nodes) {
    for (const node of nodes) {
      if (node.type === 'text') {
        text += node.text
        continue
      }
      if (node.name === 'img') {
        endText()
        parts.push(['img', node.attrs.src])
        continue
      }
      // 單元格界線具有數值語義，不能把 1、23 和 12、3 合成相同的文字。
      const cell = ['tr', 'td', 'th'].includes(node.name)
      if (cell) {
        endText()
        parts.push([node.name, node.attrs?.rowspan ?? '1', node.attrs?.colspan ?? '1'])
      }
      walk(node.children ?? [])
      if (cell) {
        endText()
        parts.push(['end', node.name])
      }
    }
  }
  walk(doc.body)
  endText()
  return hash([doc.title.normalize('NFC').replace(/\s+/g, ''), parts])
}
async function loadState(store) {
  const state = await store.get(privatePath)
  if (
    state.schema !== 1 ||
    !revision.test(state.current) ||
    !Number.isSafeInteger(state.seededAt) ||
    !Number.isSafeInteger(state.at) ||
    !Array.isArray(state.pending) ||
    !Array.isArray(state.withdrawn) ||
    (state.previous !== null && !revision.test(state.previous))
  )
    throw Error('公告基線不完整')
  return state
}
// 租約只用於發布、撤回或明確待辦。讀回基線，阻止較晚取得租約的舊排程覆寫新狀態。
async function guard(store, prior, deadline) {
  requireTime(deadline)
  await store.claim()
  requireTime(deadline)
  if (hash(await loadState(store)) !== hash(prior)) throw Error('已有較新的公告工作')
  requireTime(deadline)
}
async function advance(store, prior, state, deadline) {
  await guard(store, prior, deadline)
  await store.put(privatePath, state)
  return state
}
async function publish(store, state, deadline) {
  if (!state.publishing) return state
  await guard(store, state, deadline)
  const backup = pointer(state)
  if (state.previous) {
    backup.current = state.previous
    backup.previous = null
    backup.at = state.previousAt
    delete backup.previousAt
  }
  await store.put('version.previous.json', backup)
  requireTime(deadline)
  await store.put('version.json', pointer(state))
  return advance(store, state, { ...state, publishing: false }, deadline)
}
async function flush({ store, deliver, visible, deadline }, state) {
  while (state.pending.length && hasTime(deadline, 11000)) {
    const events = state.pending[0]
    if (!events.length || !(await visible(state.current, events))) break
    if (!hasTime(deadline, 11000)) break
    if (events.some((event) => !event.started)) {
      state = await advance(
        store,
        state,
        {
          ...state,
          pending: [events.map((e) => ({ ...e, started: true })), ...state.pending.slice(1)],
        },
        deadline,
      )
    }
    await guard(store, state, deadline)
    const outcome = await deliver(state.pending[0])
    if (!outcome.complete) {
      // 只在確定本次尚未開始、且此次才標記時恢復；先前可能發送的事件維持保守狀態。
      if (outcome.notStarted && events.some((event) => !event.started)) {
        state = await advance(
          store,
          state,
          { ...state, pending: [events, ...state.pending.slice(1)] },
          deadline,
        )
      }
      break
    }
    state = await advance(store, state, { ...state, pending: state.pending.slice(1) }, deadline)
  }
  return state
}
async function catalog(store, current) {
  const list = await store.get(listPath(current))
  if (list.version !== current || !Array.isArray(list.items) || hash(list.items) !== current)
    throw Error('公告清單無效')
  return list.items
}
// 只有尚未投遞的同篇更新需要合併。新文資格沿用初次發現時間，不讓舊標題指向不同正文。
function pendingFor(state, items, events) {
  const live = new Map(items.map((item) => [item.id, item]))
  const latest = new Map(events.map((e) => [e.id, e]))
  const groups = state.pending.map((batch) =>
    batch.flatMap((event) => {
      const row = live.get(event.id)
      if (!row) return []
      const next = latest.get(event.id)
      if (next && event.kind === 'update') {
        // 推送前又還原的內容不應耗用提醒。曾經啟動過的批次可能已有部分送出。
        if (!event.started && event.before === next.after) latest.delete(event.id)
        else if (!event.started) next.before = event.before
        return []
      }
      return [{ ...event, title: row.title, contentRevision: row.contentRevision }]
    }),
  )
  const incoming = [...latest.values()]
  // 依發布順序保留資格時間，每批獨立回執。大量新文不會因整批驗證逾時而永遠停在第一篇。
  for (let i = 0; i < incoming.length; i += 8) groups.push(incoming.slice(i, i + 8))
  return groups.filter((batch) => batch.length)
}
async function replace(
  store,
  state,
  items,
  search,
  events,
  at,
  deadline,
  withdrawn = state.withdrawn,
) {
  requireTime(deadline)
  const current = await writeIndex(store, items, search)
  const next = {
    ...state,
    current,
    previous: withdrawn.length === state.withdrawn.length ? state.current : null,
    at,
    withdrawn,
    publishing: true,
    previousAt: state.at,
    pending: pendingFor(state, items, events),
  }
  await advance(store, state, next, deadline)
  return publish(store, next, deadline)
}
async function searchMap(store, current) {
  const data = await store.get(searchPath(current))
  if (data.version !== current || !Array.isArray(data.items)) throw Error('公告搜尋索引無效')
  return new Map(data.items.map((row) => [row.id, row.text]))
}
// 同一實例內避免重疊讀取；跨實例的可變指標另由專用交易租約保護。
let running = false
async function collect(options) {
  if (running) return { saved: 0, failed: [], deferred: 1, skipped: 0 }
  running = true
  try {
    return await runCollection(options)
  } finally {
    running = false
  }
}
async function runCollection(options) {
  const { store, ids, readArticle, now, deadline, from } = options
  let state = await publish(store, await loadState(store), deadline)
  if (now < state.at) throw Error('排程時間早於公告版本')
  let items = await catalog(store, state.current)
  // 只能經維護人員明確核實後撤回，不能以缺頁、下榜或網路錯誤判斷。
  const removed = new Set(state.withdrawn)
  for (const id of options.withdrawn ?? []) {
    if (!idPattern.test(id)) throw Error('撤回編號無效')
    removed.add(id)
  }
  const withdrawals = removed.size !== state.withdrawn.length
  if (withdrawals) items = items.filter((row) => !removed.has(row.id))
  const known = new Map(items.map((item) => [item.id, item]))
  const unseen = [...new Set(ids)].filter(
    (id) => idPattern.test(id) && !known.has(id) && !removed.has(id),
  )
  const latest = items[0]
  // 只有官網仍列出的最新文章可以重讀。漏頁、空頁和已知歷史文章不觸發全文核對。
  const pending = unseen.length ? unseen : latest && ids.includes(latest.id) ? [latest.id] : []
  const updates = [],
    events = []
  const report = await processArticles({
    pending,
    deadline,
    readArticle,
    shouldWrite: (article) => article.publishedAt <= now,
    async write(article) {
      const previous = known.get(article.id)
      const doc = document(previous ? { ...article, publishedAt: previous.publishedAt } : article)
      if (previous?.contentRevision === doc.contentRevision) return false
      let before,
        notify = true
      if (previous) {
        const prior = await store.get(bodyPath(previous))
        if (prior.id !== doc.id || document(prior).contentRevision !== previous.contentRevision)
          throw Error('舊版正文不完整')
        before = changes(prior)
        notify = before !== changes(doc)
      }
      const row = summary(doc)
      if (previous && (notify || previous.updatedAt))
        row.updatedAt = notify ? now : previous.updatedAt
      requireTime(deadline)
      await store.put(bodyPath(doc), doc)
      updates.push({ row, text: searchText(doc) })
      if (
        notify &&
        from > 0 &&
        now >= from &&
        (previous || doc.publishedAt >= Math.max(from, state.seededAt))
      ) {
        events.push({
          ...summary(doc),
          kind: previous ? 'update' : 'new',
          detectedAt: now,
          ...(previous ? { before, after: changes(doc) } : {}),
        })
      }
      return true
    },
  })
  if (updates.length || withdrawals) {
    await guard(store, state, deadline)
    const search = await searchMap(store, state.current)
    for (const { row, text } of updates) {
      known.set(row.id, row)
      search.set(row.id, text)
    }
    events.sort((a, b) => a.publishedAt - b.publishedAt || a.id.localeCompare(b.id))
    state = await replace(store, state, [...known.values()], search, events, now, deadline, [
      ...removed,
    ])
  }
  if (state.pending.length) state = await flush(options, state)
  return { ...report, probeOnly: !updates.length, queued: state.pending.length }
}
module.exports = { seed, collect }
