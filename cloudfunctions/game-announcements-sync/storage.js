const { hasTime, fetchMs } = require('./budget')
const bucket =
  'cloud://uwo-staging-d4guwh8hyd3932655.7577-uwo-staging-d4guwh8hyd3932655-1540784995/'
const origin = 'https://uwo-staging-d4guwh8hyd3932655.storage.tcloudbase.com/'
const prefix = 'announcements/v1/'

function createStore(cloud) {
  function pathFor(path) {
    if (path === 'private/state.json') return 'announcement-private/state.json'
    if (
      !/^(?:version(?:\.previous)?|(?:list|search)-[a-f0-9]{64}|articles\/\d{19}-[a-f0-9]{64})\.json$/.test(
        path,
      )
    )
      throw Error('公告路徑無效')
    return prefix + path
  }
  return {
    async get(path) {
      const { fileContent } = await cloud.downloadFile({ fileID: bucket + pathFor(path) })
      return JSON.parse(fileContent.toString('utf8'))
    },
    async put(path, value) {
      const cloudPath = pathFor(path)
      const { fileID } = await cloud.uploadFile({
        cloudPath,
        fileContent: Buffer.from(JSON.stringify(value)),
      })
      if (fileID !== bucket + cloudPath) throw Error('公告儲存回執不符')
    },
  }
}

// 同一觸發器內驗證公開路徑；尚未傳播至 CDN 時保留私有待辦，下輪再試。
async function visible(current, events, deadline) {
  async function read(path) {
    if (!hasTime(deadline, fetchMs)) throw Error('延後確認')
    const response = await globalThis.fetch(origin + prefix + path, {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(fetchMs),
    })
    if (!response.ok) throw Error('公開檔案未就緒')
    return response.json()
  }
  try {
    const pointer = await read('version.json?t=' + Date.now())
    if (pointer.current !== current) return false
    const list = await read('list-' + current + '.json')
    if (list.version !== current) return false
    async function ready(event) {
      const item = list.items.find((row) => row.id === event.id)
      if (
        !item ||
        item.contentRevision !== event.contentRevision ||
        item.title !== event.title ||
        !/^\d{19}$/.test(item.id) ||
        !/^[a-f0-9]{64}$/.test(item.contentRevision)
      )
        return false
      const doc = await read('articles/' + item.id + '-' + item.contentRevision + '.json')
      if (
        doc.id !== item.id ||
        doc.contentRevision !== item.contentRevision ||
        !Array.isArray(doc.body) ||
        !doc.body.length
      )
        return false
      return true
    }
    for (let i = 0; i < events.length; i += 4) {
      const flags = await Promise.all(events.slice(i, i + 4).map(ready))
      if (!flags.every(Boolean)) return false
    }
    return true
  } catch {
    return false
  }
}
module.exports = { createStore, visible }
