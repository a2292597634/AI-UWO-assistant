const { createJournal } = require('./file-journal')
const { check, hash, key, split, pointer, canExpire, checkFrozen } = require('./file-records')
const clone = (value) => JSON.parse(JSON.stringify(value))
async function mapLimited(items, fn) {
  const values = []
  for (let offset = 0; offset < items.length; offset += 6) {
    values.push(...(await Promise.all(items.slice(offset, offset + 6).map(fn))))
  }
  return values
}
function createFileStore(io, options) {
  const journal = createJournal(io, options)
  const now = options.now ?? (() => Math.floor(Date.now() / 1000))
  async function hydrate(entries, blocked) {
    const rows = new Map()
    const bundles = await mapLimited(entries, async (e) => {
      if (e.index) {
        check(e.id === key('owners', e.owner) && hash(e.index.ownerUid) === e.owner)
        return new Map([[e.id, e.index]])
      }
      try {
        return await journal.load(e.file)
      } catch (error) {
        if (!blocked) throw error
        isolated.add(e.id)
        blocked.push(e)
        return null
      }
    })
    for (const [i, docs] of bundles.entries()) {
      const p = entries[i]
      if (!docs) continue
      const sub = p.index ?? docs.get(key('subscriptions', p.id))
      check(sub && hash(sub.ownerUid) === p.owner)
      for (const [k, value] of docs) {
        check(!rows.has(k) && (!value.ownerUid || value.ownerUid === sub.ownerUid))
        rows.set(k, value)
      }
    }
    return rows
  }
  async function prepare(rows, previous, rev) {
    const groups = split(rows)
    const old = new Map(previous.map((e) => [e.id, e]))
    return mapLimited([...groups], async ([id, docs]) => {
      if (id.startsWith('owners/')) {
        const index = docs.get(id)
        return { id, owner: hash(index.ownerUid), index, jobs: [], next: null }
      }
      const existing = old.get(id)
      if (
        existing &&
        JSON.stringify([...(await journal.load(existing.file))]) === JSON.stringify([...docs])
      )
        return existing
      const file = await journal.stage(docs)
      return pointer(id, docs, file, rev, existing)
    })
  }
  async function change(owner, fn) {
    for (let retry = 0; retry < 12 && journal.within(); retry++) {
      const root = await journal.latest()
      let actor = owner ? hash(owner) : null
      const blocked = []
      let view,
        changed = false
      async function records(name, id) {
        if (!view) {
          if (!actor) {
            check(name === 'jobs')
            actor = root.entries.find((e) => e.jobs.includes(id))?.owner
          }
          view = await hydrate(
            root.entries.filter((e) => e.owner === actor),
            blocked,
          )
        }
        return view
      }
      const result = await fn({
        get: async (n, id) => {
          const rows = await records(n, id)
          const path = key(n, id)
          for (const entry of blocked) {
            if (n === 'subscriptions' && entry.id === id) return {}
            // 無法核對的共用模板鎖不得當作不存在，其他模板仍可領取。
            if (n === 'locks' && entry.locks.includes(path)) return {}
            check(!(n === 'operations' && entry.operations.includes(path)))
            check(!(n === 'jobs' && entry.jobs.includes(id)))
          }
          return clone(rows.get(path) ?? null)
        },
        put: async (n, id, value) => {
          if (owner && blocked.length && n === 'operations')
            check(JSON.parse(value.signature).action === 'cancel')
          const data = clone(value)
          delete data._id
          ;(await records(n, id)).set(key(n, id), data)
          changed = true
        },
        remove: async (n, id) => {
          changed = (await records(n, id)).delete(key(n, id)) || changed
        },
      })
      if (!changed) return result
      check(actor)
      const prior = root.entries.filter((e) => e.owner === actor)
      const won = await journal.publish(root, async (rev) => {
        const entries = await prepare(view, prior, rev)
        check(entries.every((e) => e.owner === actor))
        return [...root.entries.filter((e) => e.owner !== actor), ...blocked, ...entries]
      })
      if (won) {
        if (owner) await journal.flush()
        return result
      }
    }
    throw Error('提醒寫入競爭，請重新查詢')
  }
  // 每次觸發建立新的 store。只合併同次觸發、同一到期秒且已過原 30 秒保護的空查。
  const isolated = new Set()
  let emptyTick
  const clearThrough = (root, t) =>
    !journal.pending() && root.entries.every((e) => e.next === null || e.next > t + 300)
  function repo(owner, tick) {
    let queue = Promise.resolve()
    return {
      transaction(fn) {
        emptyTick = undefined
        const done = queue.then(() => change(owner, fn))
        queue = done.catch(() => {})
        return done
      },
      async scan(name, filter, order, limit) {
        check(!owner && name === 'jobs' && order === 'nextRunAt' && limit > 0 && limit <= 100)
        const sameTick =
          tick &&
          Number.isSafeInteger(tick.due) &&
          tick.time - tick.due >= 30 &&
          filter.nextRunAt.lte === tick.time
        if (sameTick && emptyTick === tick) return []
        const root = await journal.latest()
        if (sameTick && clearThrough(root, tick.time)) {
          emptyTick = tick
          return []
        }
        const due = root.entries
          .filter((e) => e.next !== null && e.next <= filter.nextRunAt.lte)
          .sort((a, b) => a.rank - b.rank)
        const groups = await mapLimited(due, async (entry) => {
          try {
            return await journal.load(entry.file)
          } catch {
            isolated.add(entry.id)
            return null
          }
        })
        const found = []
        for (const docs of groups) {
          if (!docs) continue
          for (const [path, v] of docs) {
            if (
              !path.startsWith('jobs/') ||
              v.status !== filter.status ||
              v.nextRunAt > filter.nextRunAt.lte
            )
              continue
            if (filter.templateId && v.templateId !== filter.templateId) continue
            found.push({ ...clone(v), _id: v.id })
          }
        }
        return found.sort((a, b) => a.nextRunAt - b.nextRunAt).slice(0, limit)
      },
    }
  }
  async function maintain(daily) {
    const root = await journal.latest()
    const owners = new Set(root.entries.filter((e) => e.expires <= now()).map((e) => e.owner))
    const keep = root.entries.filter((e) => !owners.has(e.owner))
    let deleted = 0
    const retained = []
    for (const actor of owners) {
      if (!journal.within(6)) return { deleted: 0 }
      const prev = root.entries.filter((e) => e.owner === actor)
      const broken = []
      const rows = await hydrate(prev, broken)
      if (broken.length) {
        keep.push(...prev)
        continue
      }
      const groups = split(rows)

      for (const [id, bundle] of groups) {
        if (id.startsWith('owners/') || deleted >= 50 || !canExpire(bundle, now())) continue
        for (const k of bundle.keys()) rows.delete(k)
        groups.delete(id)
        deleted++
      }

      retained.push({ prev, rows })
    }
    if (deleted) {
      const committed = await journal.publish(root, async (rev) => {
        for (const { rows, prev } of retained) keep.push(...(await prepare(rows, prev, rev)))
        return keep
      })
      if (!committed) deleted = 0
    }
    if (daily && journal.within(6)) await journal.collect()
    return { deleted }
  }
  return {
    repo,
    isolatedCount: () => isolated.size,
    maintain,
    flush: journal.flush,
    async idle(time, due) {
      if (isolated.size || due === null || time - due < 30) return null
      if (emptyTick?.time === time && emptyTick.due === due) return due
      return clearThrough(await journal.latest(), time) ? due : null
    },
    async initialize(rows) {
      const records = new Map(rows)
      check(records.size === rows.length)
      checkFrozen(records, now())
      const entries = await prepare(records, [], 0)
      // 舊工作依首次建立時間排序，同秒使用凍結的工作順序。遷入項排在所有新版本之前。
      const jobs = [...records].filter(([name]) => name.startsWith('jobs/')).map(([, job]) => job)
      jobs.sort((a, b) => a.createdAt - b.createdAt)
      const rank = new Map()
      for (const job of jobs) if (!rank.has(job.subId)) rank.set(job.subId, rank.size - jobs.length)
      for (const e of entries) if (rank.has(e.id)) e.rank = rank.get(e.id)
      await journal.bootstrap(entries)
    },
    async exportRows() {
      const rows = await hydrate((await journal.latest()).entries)
      checkFrozen(rows, now())
      return [...rows]
    },
  }
}
module.exports = { createFileStore }
