import { createRequire } from 'node:module'
import { it, expect, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createDelivery } = require('../../cloudfunctions/game-announcement-subscriptions/worker.js')
const {
  createSubscriptions,
} = require('../../cloudfunctions/game-announcement-subscriptions/service.js')
const config = {
  templateId: 'fixture-template-00000001',
  titleField: 'thing1',
  timeField: 'time4',
  state: 'formal',
}
const start = Date.parse('2026-12-11T03:00:00Z')
const article = {
  _id: '1796885370428028800',
  firstSeenAt: start - 5000,
  publishedAt: start - 30000,
  title: '維護公告',
}
interface Row {
  state: string
  templateId: string
  openid: string
  revision: number
  grantedAt: number
  attemptId?: string
  attemptedAt?: number
  announcementId?: string
}
function setup(size = 1) {
  let time = start
  const rows = new Map<string, Row>()
  for (let i = 0; i < size; i++)
    rows.set(String(i), {
      state: 'pending',
      openid: 'fixture-' + i,
      templateId: config.templateId,
      revision: 1,
      grantedAt: start - 60000,
    })
  const select = (predicate: (r: Row) => boolean, limit: number) =>
    [...rows]
      .filter(([, row]) => predicate(row))
      .slice(0, limit)
      .map(([_id, row]) => ({ ...row, _id }))
  const repo = {
    read: async (key: string) => rows.get(key),
    announcements: async () => [article],
    pending: async (template: string, cutoff: number, limit: number) =>
      select(
        (row) => row.state === 'pending' && row.templateId === template && row.grantedAt < cutoff,
        limit,
      ),
    expiredSending: async (cutoff: number, limit: number) =>
      select((row) => row.state === 'sending' && row.attemptedAt! <= cutoff, limit),
    transaction: async (key: string, fn: (r: Row) => Row | undefined) => {
      const old = rows.get(key)!
      const updated = fn(old)
      if (updated) rows.set(key, updated)
      return updated ?? old
    },
  }
  const now = () => time
  return {
    repo,
    rows,
    now,
    move: (ms: number) => {
      time += ms
    },
    run: (send: (arg: { touser: string }) => Promise<{ errCode: number }>) =>
      createDelivery(repo, config, send, now)(time + 60_000),
  }
}
it('換模板後過期 sending 的未知提示和修訂在持久化前後一致', async () => {
  const f = setup()
  f.rows.set('0', {
    ...f.rows.get('0')!,
    state: 'sending',
    attemptedAt: start - 120_000,
    revision: 2,
    templateId: 'old-template-000000000001',
  })
  const api = createSubscriptions({ ...f.repo, read: async () => f.rows.get('0') }, config, f.now)
  const initial = await api({ action: 'status' }, 'fixture-0')
  await f.run(async () => ({ errCode: 0 }))
  expect(initial.data).toMatchObject({ state: 'unknown', revision: 2 })
  expect(await api({ action: 'status' }, 'fixture-0')).toEqual(initial)
})
it('領取耗時後只餘 9.8 秒，確未呼叫微信才退回原授權，下一輪可發一次', async () => {
  const f = setup(),
    send = vi.fn(async () => ({ errCode: 0 }))
  const tx = f.repo.transaction
  f.repo.transaction = async (k, fn) => {
    const row = await tx(k, fn)
    if (row.state === 'sending') f.move(50_200)
    return row
  }
  expect(await f.run(send)).toMatchObject({ sent: 0, deferred: 1 })
  expect(send).not.toHaveBeenCalled()
  expect(f.rows.get('0')).toMatchObject({ state: 'pending', revision: 3, openid: 'fixture-0' })
  expect(f.rows.get('0')).not.toHaveProperty('attemptedAt')
  f.repo.transaction = tx
  await f.run(send)
  await f.run(send)
  expect(send).toHaveBeenCalledOnce()
  expect(f.rows.get('0')?.state).toBe('sent')
})
it('一條已呼叫後回寫失敗，暫停新領取、等候三條在途，過租約後僅標未知並清空收件者', async () => {
  const f = setup(6)
  const tx = f.repo.transaction
  let failed = false
  f.repo.transaction = async (k, fn) => {
    if (k === '0' && f.rows.get(k)?.state === 'sending') {
      failed = true
      throw Error('private-database')
    }
    return tx(k, fn)
  }
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const send = vi.fn(async ({ touser }: { touser: string }) => {
    if (touser !== 'fixture-0') await hold
    return { errCode: 0 }
  })
  const done = vi.fn()
  const work = f.run(send).then(done, done)
  await vi.waitFor(() => expect(failed).toBe(true))
  expect(done).not.toHaveBeenCalled()
  release()
  await work
  expect(done).toHaveBeenCalledWith(
    expect.objectContaining({ stopped: true, sent: 3, writebackErrors: 1 }),
  )
  expect(send).toHaveBeenCalledTimes(4)
  expect([...f.rows.values()].filter((r) => r.state === 'pending')).toHaveLength(2)
  f.move(120_000)
  f.repo.transaction = tx
  f.repo.announcements = async () => []
  const result = await f.run(send)
  expect(result.unknown).toBe(1)
  expect(f.rows.get('0')).toMatchObject({ state: 'unknown', openid: '' })
  f.repo.announcements = async () => [article]
  await f.run(send)
  expect(send).toHaveBeenCalledTimes(6)
  expect(send.mock.calls.filter(([p]) => p.touser === 'fixture-0')).toHaveLength(1)
})
it('舊租約掃描不能覆蓋已更新的嘗試，同修訂亦須比對嘗試識別', async () => {
  const f = setup()
  const expired = {
    ...f.rows.get('0')!,
    state: 'sending',
    attemptedAt: start - 120000,
    attemptId: 'stale',
  }
  f.rows.set('0', { ...expired, attemptId: 'new' })
  f.repo.expiredSending = async () => [{ ...expired, _id: '0' }]
  const result = await f.run(async () => ({ errCode: 0 }))
  expect(result.unknown).toBe(0)
  expect(f.rows.get('0')).toMatchObject({ state: 'sending', attemptId: 'new', openid: 'fixture-0' })
})
it('升級前無嘗試號的舊 sending 仍能按時間及修訂收尾，狀態查詢不會偷偷寫入', async () => {
  const f = setup()
  f.rows.set('0', { ...f.rows.get('0')!, state: 'sending', attemptedAt: start - 120000 })
  const status = createSubscriptions(
    { ...f.repo, read: async () => f.rows.get('0') },
    config,
    f.now,
  )
  expect((await status({ action: 'status' }, 'fixture-0')).data.state).toBe('unknown')
  expect(f.rows.get('0')?.state).toBe('sending')
  await f.run(async () => ({ errCode: 0 }))
  expect(f.rows.get('0')).toMatchObject({ state: 'unknown', revision: 1, openid: '' })
})

it('過期狀態已對外生效，等待授權期間清理不該搶走新訂閱的修訂號', async () => {
  const f = setup()
  f.rows.set('0', {
    ...f.rows.get('0')!,
    state: 'sending',
    attemptedAt: start - 120_000,
    revision: 2,
  })
  const api = createSubscriptions(
    {
      ...f.repo,
      read: async () => f.rows.get('0'),
      transaction: (_key: string, fn: Parameters<typeof f.repo.transaction>[1]) =>
        f.repo.transaction('0', fn),
    },
    config,
    f.now,
  )
  const known = (await api({ action: 'status' }, 'fixture-0')).data
  expect(known).toMatchObject({ state: 'unknown', revision: 2 })
  await f.run(async () => ({ errCode: 0 }))
  const next = await api(
    { action: 'subscribe', templateId: config.templateId, revision: known.revision },
    'fixture-0',
  )
  expect(next.data).toMatchObject({ state: 'pending', revision: 3 })
})
it('交易內讀取超時不進入 sending', async () => {
  const f = setup()
  const tx = f.repo.transaction
  f.repo.transaction = (k, fn) => {
    f.move(59800)
    return tx(k, fn)
  }
  const send = vi.fn(async () => ({ errCode: 0 }))
  await f.run(send)
  expect(send).not.toHaveBeenCalled()
  expect(f.rows.get('0')).toMatchObject({ state: 'pending', revision: 1 })
})
it.each(['reset', 'limited', 'rejected'])(
  '55 人批次遇 %s，系統異常停領，個人拒絕不影響其他用戶',
  async (mode) => {
    const f = setup(55)
    const send = vi.fn(async () => {
      if (mode === 'reset') throw Object.assign(Error('offline'), { code: 'ECONNRESET' })
      if (mode === 'limited') throw { errCode: 45009 }
      return { errCode: 43101 }
    })
    const result = await f.run(send)
    if (mode === 'rejected') {
      expect(result).toEqual({ sent: 0, failed: 55, unknown: 0 })
    } else {
      expect(result.stopped).toBe(true)
      expect(send.mock.calls.length).toBeLessThanOrEqual(4)
      const waiting = [...f.rows.values()].filter((r) => r.state === 'pending').length
      expect(waiting).toBe(55 - send.mock.calls.length)
      const healthy = vi.fn(async () => ({ errCode: 0 }))
      await f.run(healthy)
      expect(healthy).toHaveBeenCalledTimes(waiting)
    }
  },
)

it.each(['回覆', '拋錯'])('傳輸超時與個人拒絕同時出現在%s時，未知停領、不重發', async (mode) => {
  const f = setup(8)
  const send = vi.fn(async () => {
    const mixed = { code: 'ETIMEDOUT', errCode: 43101 }
    if (mode === '拋錯') throw mixed
    return mixed
  })
  const result = await f.run(send)
  expect(send.mock.calls.length).toBeGreaterThan(0)
  expect(send.mock.calls.length).toBeLessThanOrEqual(4)
  expect(result).toMatchObject({ stopped: true, unknown: send.mock.calls.length, failed: 0 })
  const healthy = vi.fn(async () => ({ errCode: 0 }))
  await f.run(healthy)
  expect(healthy).toHaveBeenCalledTimes(8 - send.mock.calls.length)
})
