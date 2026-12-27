// 舊客戶端仍走既有函數。只讀靜態檔，制碼沿用相同可見性核對。
const { readObject } = require('./read-object')
const version = /^[a-f0-9]{64}$/
function createReader(get) {
  async function open() {
    const head = await get('version.json')
    if (head.schema !== 1 || !version.test(head.current) || !Array.isArray(head.withdrawn))
      throw Error('公告版本無效')
    const list = await get('list-' + head.current + '.json')
    if (list.version !== head.current || !Array.isArray(list.items)) throw Error('公告索引無效')
    const removed = new Set(head.withdrawn)
    return { current: head.current, items: list.items.filter((item) => !removed.has(item.id)) }
  }
  // 只提供已發布清單能索引的公開欄位，不接受外部網址、任意舊版本或私有待辦。
  async function snapshot(file) {
    if (typeof file !== 'string' || file.length > 120) return null
    const page = /^(list|search)-([a-f0-9]{64})\.json$/.exec(file)
    const article = /^articles\/(\d{19})-([a-f0-9]{64})\.json$/.exec(file)
    if (!page && !article && !['version.json', 'version.previous.json'].includes(file)) return null
    const header = async (name) => {
      const head = await get(name)
      if (head?.schema !== 1 || !version.test(head.current) || !Array.isArray(head.withdrawn))
        throw Error('公告版本無效')
      return head
    }
    if (file === 'version.json' || file === 'version.previous.json') return header(file)
    let head
    try {
      head = await header('version.json')
    } catch (error) {
      if (error?.code === 'COS_DENIED') throw error
      head = await header('version.previous.json')
    }
    if (page) {
      if (![head.current, head.previous].includes(page[2]))
        throw Object.assign(Error('需要更新目錄'), { code: 'REPLACED' })
      const data = await get(file)
      if (data?.version !== page[2] || !Array.isArray(data.items)) throw Error('公告索引無效')
      const hidden = new Set(head.withdrawn)
      return { version: data.version, items: data.items.filter((row) => !hidden.has(row.id)) }
    }
    if (head.withdrawn.includes(article[1]))
      throw Object.assign(Error('公告已撤回'), { code: 'WITHDRAWN' })
    for (const key of [head.current, head.previous]) {
      if (!key || !version.test(key)) continue
      const list = await get('list-' + key + '.json')
      if (list.version !== key) throw Error('公告索引無效')
      const item = list.items.find(
        (row) => row.id === article[1] && row.contentRevision === article[2],
      )
      if (item) {
        const doc = await get(file)
        if (
          doc.id !== item.id ||
          doc.contentRevision !== item.contentRevision ||
          !Array.isArray(doc.body)
        )
          throw Error('正文無效')
        return doc
      }
    }
    throw Object.assign(Error('需要更新目錄'), { code: 'REPLACED' })
  }
  return {
    snapshot,
    async list({ cursor, limit, searchPattern }) {
      const { current, items } = await open()
      let matched
      if (searchPattern) {
        // 舊服務將字面關鍵字轉義後才傳入，不能解釋為任意正則。
        const keyword = searchPattern.replace(/\\(.)/g, '$1')
        const search = await get('search-' + current + '.json')
        if (search.version !== current) throw Error('公告搜尋索引無效')
        matched = new Set(
          search.items.filter((row) => row.text.includes(keyword)).map((row) => row.id),
        )
      }
      return items
        .filter(
          (row) =>
            (!matched || matched.has(row.id)) &&
            (!cursor ||
              row.publishedAt < cursor.publishedAt ||
              (row.publishedAt === cursor.publishedAt && row.id < cursor.id)),
        )
        .slice(0, limit)
        .map((item) => ({ ...item, _id: item.id }))
    },
    async detail(id) {
      const { items } = await open()
      const item = items.find((row) => row.id === id)
      if (!item) return null
      if (!/^\d{19}$/.test(id) || !version.test(item.contentRevision)) throw Error('公告識別碼無效')
      const doc = await get('articles/' + id + '-' + item.contentRevision + '.json')
      if (doc.id !== id || doc.contentRevision !== item.contentRevision || !Array.isArray(doc.body))
        throw Error('公告正文版本不符')
      return { ...item, _id: id, body: doc.body }
    },
  }
}
function storageReader(read = readObject) {
  return createReader((path) => read('announcements/v1/' + path))
}
module.exports = { createReader, storageReader }
