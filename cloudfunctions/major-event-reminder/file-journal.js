const { randomUUID } = require('node:crypto')
const { codec } = require('./file-codec')
const { check, bodyPath } = require('./file-records')
const revision = (n) => 'rev/' + n + '.json'
const signal = (n) => 'watch/' + n + '.json'
const tip = 'tip.json'

// 目錄是唯一提交點。正文、下一版標記必須就緒，才准競爭同一個版本號。
// 未完成的標記只能由新的條件建立收尾，不能把既有目錄覆寫成空。
function createJournal(io, options) {
  const { encode, decode } = codec(options)
  const clock = options.now ?? (() => Math.floor(Date.now() / 1000))
  const within = (reserve = 0) => clock() + reserve < (options.deadline ?? Infinity)
  const cache = new Map()
  let pending = false
  let current,
    dirtyTip = false
  async function read(path, allowMissing = false) {
    try {
      const text = await io.read(path)
      if (text != null) return decode(path, text)
    } catch {
      /* 用受管檔案介面核實，不能把拒絕存取或破損當作空 */
    }
    const text = await io.managed(path)
    if (allowMissing && text === null) return null
    return decode(path, text)
  }
  async function create(path, value) {
    const content = encode(path, value)
    try {
      return await io.create(path, content)
    } catch {
      // 請求完成但回執遺失時，只承認完全相同的一次寫入。
      if ((await io.managed(path)) === content) return true
      throw Error('提醒檔案提交未確認')
    }
  }
  async function bootstrap(entries) {
    check(await create(signal(0), { rev: 0, open: false }))
    check(await create(revision(0), { rev: 0, entries }))
    check(await create(tip, { rev: 0 }))
    check(await create('retired.json', { from: 0 }))
  }
  async function stage(rows) {
    const file = 'body/' + randomUUID() + '.json'
    const records = [...rows]
    check(await create(file, records))
    const echo = await read(file)
    check(JSON.stringify(echo) === JSON.stringify(records))
    return file
  }
  async function load(file) {
    check(bodyPath.test(file))
    if (!cache.has(file)) cache.set(file, read(file))
    const data = await cache.get(file)
    check(Array.isArray(data))
    return new Map(data)
  }
  async function flush() {
    if (!dirtyTip || !current) return
    // 提示只為加速冷啟動。即使更新失敗，舊版仍可沿標記找到已提交的新版本。
    try {
      const { rev } = current
      await io.replace(tip, encode(tip, { rev }))
      dirtyTip = false
    } catch {
      console.warn('major-reminder-tip-deferred')
    }
  }
  async function publish(base, prepare) {
    const rev = base.rev + 1
    const mark = signal(rev)
    const prior = signal(base.rev)
    const steps = await Promise.allSettled([
      prepare(rev),
      (async () => {
        if (!(await create(mark, { rev, open: false }))) check((await read(mark)).rev === rev)
      })(),
      io.replace(prior, encode(prior, { rev: base.rev, open: true })),
    ])
    check(steps.every((s) => s.status === 'fulfilled'))
    const commit = { rev, token: randomUUID(), entries: steps[0].value }
    if (!(await create(revision(rev), commit))) {
      current = null
      return false
    }
    const echo = await read(revision(rev))
    check(echo.rev === rev && echo.token === commit.token && Array.isArray(echo.entries))
    current = echo
    dirtyTip = true
    return true
  }
  // 版本號只增不回收。冷啟動提示太舊時倍增定位，再二分收窄；最後仍須核對狀態檔。
  async function catchUp(start) {
    let low = start,
      high = start.rev + 2
    for (let attempts = 0; attempts < 50 && within(); attempts++) {
      const candidate = await read(revision(high), true)
      if (!candidate) break
      check(candidate.rev === high)
      low = candidate
      high = start.rev + (high - start.rev) * 2
    }
    while (high - low.rev > 1 && within()) {
      const probe = low.rev + Math.floor((high - low.rev) / 2)
      const candidate = await read(revision(probe), true)
      if (!candidate) high = probe
      else {
        check(candidate.rev === probe)
        low = candidate
      }
    }
    return low
  }
  async function latest() {
    if (io.frozenHead) {
      const { rev, prepared } = io.frozenHead()
      const hint = await read(tip, true)
      const cursor = await read('retired.json')
      check((!hint || hint.rev <= rev) && cursor.from <= rev)
      const state = await read(signal(rev))
      const last = await read(revision(rev))
      check(state.rev === rev && last.rev === rev && Array.isArray(last.entries))
      // 預建標記與最後一份目錄漏下載無法單靠本機副本區分，須另核對凍結來源。
      if (prepared || state.open || options.frozenRevision !== undefined)
        check(options.frozenRevision === rev)
      return last
    }
    pending = false

    for (let i = 0; i < 128 && within(); i++) {
      if (!current) {
        const hint = await read(tip, true)
        const rev = hint ? hint.rev : (await read('retired.json')).from
        check(Number.isSafeInteger(rev) && rev >= 0)
        current = await read(revision(rev))
        check(current.rev === rev)
        if (!hint) dirtyTip = true
      }
      const base = current
      const { rev } = base
      const flags = await Promise.all([read(signal(rev)), read(signal(rev))])
      check(flags.every((f) => f.rev === rev && typeof f.open === 'boolean'))
      if (flags.every((f) => !f.open) && Array.isArray(base.entries)) return base
      const next = await read(revision(rev + 1), true)
      if (next) {
        check(next.rev === rev + 1)
        current = i === 2 ? await catchUp(next) : next
        dirtyTip = true
      } else {
        check(Array.isArray(base.entries))
        // 讀者不能替進行中的寫者提交空版本。只讀上次成功提交的內容，不快取空判斷。
        pending = true
        return base
      }
    }
    throw Error('提醒版本追趕超時')
  }
  async function collect() {
    const names = await io.list()
    check(names.every((path) => bodyPath.test(path)))
    const root = await latest()
    const held = new Set(root.entries.map((e) => e.file))
    const unused = names.filter((k) => !held.has(k))
    // 先取得候選清單，再推進一版。慢寫者若用了清理前的版本，提交只能失敗。
    if ((pending || unused.length) && !(await publish(root, async () => root.entries))) return
    const stop = current.rev
    await flush()
    for (let i = 0; i < unused.length && within(6); i += 20) {
      await Promise.all(unused.slice(i, i + 20).map((name) => io.remove(name)))
    }
    if (!within(5)) return
    const cursor = 'retired.json'
    const last = await read(cursor)
    let from = last.from
    check(Number.isSafeInteger(from) && from >= 0)
    // 名稱不可重用，即使舊寫者稍後重試。只抹除退休目錄內的資料。
    while (from < stop && within(5)) {
      const end = Math.min(stop, from + 6)
      await Promise.all(
        Array.from({ length: end - from }, (_, i) => {
          const rev = from + i,
            k = revision(rev)
          return io.replace(k, encode(k, { rev, retired: true }))
        }),
      )
      from = end
      await io.replace(cursor, encode(cursor, { from }))
    }
  }
  return { pending: () => pending, latest, publish, flush, bootstrap, stage, load, collect, within }
}
module.exports = { createJournal }
