// 舊客戶端仍走既有函數。只讀靜態檔，制碼沿用相同可見性核對。
const bucket =
  'cloud://uwo-staging-d4guwh8hyd3932655.7577-uwo-staging-d4guwh8hyd3932655-1540784995/announcements/v1/'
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
  return {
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
function storageReader(cloud) {
  return createReader(async (path) => {
    const { fileContent } = await cloud.downloadFile({ fileID: bucket + path })
    return JSON.parse(fileContent.toString('utf8'))
  })
}
module.exports = { createReader, storageReader }
