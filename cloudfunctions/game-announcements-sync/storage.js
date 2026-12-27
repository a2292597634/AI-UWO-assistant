const { hasTime, fetchMs, deferred } = require('./budget')
const { readObject } = require('./read-object')
const bucket =
  'cloud://uwo-staging-d4guwh8hyd3932655.7577-uwo-staging-d4guwh8hyd3932655-1540784995/'

const prefix = 'announcements/v1/'

function createStore(cloud, read = readObject) {
  // 只對已確認的發布、撤回及未完事件互斥。60 秒函數時限之外保留緩衝。
  // 單一專用管理記錄，只存到期時間。鎖缺失或回執不明不作任何可變指標寫入。
  let lease
  async function claim() {
    if (!lease) {
      const now = Date.now()
      const leaseUntil = now + 120000
      // 兩個交易先各自讀取再 set 不能確保唯一勝者。必須在同一次條件更新中取得受影響行數。
      const db = cloud.database()
      lease = db
        .collection('game_announcement_publish_guard')
        .where({ _id: 'writer', leaseUntil: db.command.lte(now) })
        .update({ data: { leaseUntil } })
        .then((result) => (result?.stats?.updated === 1 ? leaseUntil : 0))
    }
    const until = await lease
    if (!Number.isSafeInteger(until) || until <= Date.now() + 10000) throw deferred
  }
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
    claim,
    async get(path) {
      return read(pathFor(path), path === 'private/state.json')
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

// 同一觸發器內從只讀服務使用的 COS 路徑驗證內容。尚不可讀則保留待辦。
async function visible(current, events, deadline) {
  async function read(path) {
    if (!hasTime(deadline, fetchMs)) throw Error('延後確認')
    return readObject(prefix + path)
  }
  try {
    const pointer = await read('version.json')
    if (
      pointer?.schema !== 1 ||
      pointer.current !== current ||
      !Array.isArray(pointer.withdrawn) ||
      events.some((e) => pointer.withdrawn.includes(e.id))
    )
      return false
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
        doc.title !== item.title ||
        doc.publishedAt !== item.publishedAt ||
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
