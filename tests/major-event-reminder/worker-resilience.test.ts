import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { configured, event, load, memoryRepository, reference, require } from './helpers'

const { createWorker } = require('../../cloudfunctions/major-event-reminder-worker/worker.js')
const { createService } = load('service')
const due = event.triggerAtUnixSeconds - 3600
async function population(size: number) {
  const repo = memoryRepository()
  let clock = due - 100
  const base = { reference, config: configured, now: () => clock, fingerprint: 'current' }
  const service = createService(repo, base)
  for (let i = 0; i < size; i++) {
    const invoke = (action: string, data: object) => service.dispatch(action, data, 'member-' + i)
    const {
      data: { sessionId },
    } = await invoke('prepare', { occurrence: event, requestId: 'p' })
    expect((await invoke('authorize', { sessionId, leadSeconds: 3600, requestId: 'a' })).ok).toBe(
      true,
    )
    expect((await invoke('completeAd', { sessionId, requestId: 'done' })).ok).toBe(true)
  }
  clock = due
  const jobs = () =>
    [...repo.snapshot()].filter(([key]) => key.startsWith('jobs/')).map(([, row]) => row)
  return {
    repo,
    service,
    jobs,
    at: (t: number) => {
      clock = t
    },
    worker: (send: (p: { touser: string }) => Promise<unknown>) =>
      createWorker(repo, { ...base, send }),
  }
}
describe('大流行到期佇列隔離', () => {
  it.each(['ETIMEDOUT', 'ECONNRESET', '混合回覆', '未知例外'])(
    'SDK %s 立即停領，未知項不重送',
    async (mode) => {
      const f = await population(8)
      const send = vi.fn(async () => {
        if (mode === '混合回覆') return { code: 'ETIMEDOUT', errCode: 45009 }
        if (mode === '未知例外') throw Error('offline')
        throw Object.assign(Error('offline'), { code: mode })
      })
      const result = await f.worker(send).run(due + 60)
      expect(send.mock.calls.length).toBeGreaterThan(0)
      expect(send.mock.calls.length).toBeLessThanOrEqual(2)
      expect(result.unknown).toBe(send.mock.calls.length)
      f.at(due + 60)
      const retry = vi.fn(async () => ({ errCode: 0 }))
      await f.worker(retry).run(due + 120)
      expect(retry).toHaveBeenCalledTimes(8 - result.unknown)
      expect(f.jobs().filter((row) => row.status === 'unknown')).toHaveLength(result.unknown)
    },
  )
  it('尚未掃描但租約已過，遲到限流回覆保持未知且不重排', async () => {
    const f = await population(1)
    const worker = f.worker(async () => {
      f.at(due + 121)
      return { errCode: 45009 }
    })
    await worker.run()
    expect(f.jobs()[0]).toMatchObject({ status: 'unknown', resultCode: 'lease-expired' })
  })
  it('損壞的舊鎖錯指另一收件人時，不改寫別人仍有效的 sending', async () => {
    const f = await population(2)
    const [a, b] = f.jobs()
    const lockId = createHash('sha256')
      .update(JSON.stringify([a!.ownerUid, a!.templateId]))
      .digest('hex')
    await f.repo.transaction(async (tx) => {
      await tx.put('jobs', String(b!.id), {
        ...b,
        status: 'sending',
        attemptId: 'live',
        leaseUntil: due + 90,
        nextRunAt: due + 90,
      })
      await tx.put('locks', lockId, {
        jobId: b!.id,
        ownerUid: a!.ownerUid,
        templateId: a!.templateId,
        attemptId: 'wrong',
        blockedUntil: due - 1,
      })
    })
    await f.worker(async () => ({ errCode: 0 })).run()
    expect(f.jobs().find((x) => x.id === b!.id)).toMatchObject({
      status: 'sending',
      attemptId: 'live',
    })
  })
  it('兩次投遞都無回調，超時不新增底層呼叫；下輪只處理其餘收件人', async () => {
    const f = await population(8)
    vi.useFakeTimers()
    try {
      const send = vi.fn(() => new Promise<never>(() => {}))
      const run = f.worker(send).run(due + 60)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(send).toHaveBeenCalledTimes(2)
      expect(await run).toMatchObject({ unknown: 2, timedOut: true })
      f.at(due + 60)
      const retry = vi.fn(async () => ({ errcode: 0 }))
      await f.worker(retry).run(due + 120)
      expect(retry).toHaveBeenCalledTimes(6)
      expect(f.jobs().filter((row) => row.status === 'unknown')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
  it('異常時間與耗盡重試上限的損壞任務不能擠掉健康收件人，正確對應的父槽同步終態', async () => {
    const f = await population(5)
    const jobs = f.jobs()
    await f.repo.transaction(async (tx) => {
      for (const [i, patch] of [
        { dueAt: { toString: 0 } },
        { attempts: 3 },
        { dueAt: null },
        { occurrence: { triggerAtUnixSeconds: { toString: 0 } } },
      ].entries()) {
        const job = jobs[i]!
        await tx.put('jobs', String(job.id), { ...job, ...patch })
      }
    })
    const send = vi.fn(async () => ({ errcode: 0 }))
    expect(await f.worker(send).run()).toMatchObject({ isolated: 4, sent: 1 })
    expect(send).toHaveBeenCalledOnce()
    for (const job of jobs.slice(0, 4)) {
      const parent = await f.repo.get('subscriptions', String(job.subId))
      expect(parent?.cleanupEligible).toBe(true)
      expect((parent?.slots as { status: string }[])[1]?.status).toBe('failed')
    }
  })
  it('異常提早的排程不得在有效提醒時點前發送，可在原時點恢復', async () => {
    const f = await population(1)
    const previous = f.jobs()[0]!
    await f.repo.transaction((tx) =>
      tx.put('jobs', String(previous.id), { ...previous, nextRunAt: due - 60 }),
    )
    const send = vi.fn(async () => ({ errCode: 0 }))
    f.at(due - 60)
    await f.worker(send).run()
    expect(send).not.toHaveBeenCalled()
    expect(f.jobs()[0]).toMatchObject({ nextRunAt: due, attempts: 0, status: 'pending' })
    f.at(due)
    await f.worker(send).run()
    expect(send).toHaveBeenCalledOnce()
  })
  it.each(['授權', '模板', '場次'])('舊模板廣告權益不可繞過%s不相符的父記錄', async (field) => {
    const f = await population(1)
    const job = f.jobs()[0]!
    await f.repo.transaction(async (tx) => {
      const sub = await tx.get('subscriptions', String(job.subId))
      if (field === '場次') delete sub!.occurrence
      else
        Object.assign(
          (sub!.slots as object[])[1]!,
          field === '授權' ? { authorized: false } : { templateId: 'other' },
        )
      await tx.put('subscriptions', String(job.subId), sub!)
    })
    const send = vi.fn(async () => ({ errcode: 0 }))
    await f.worker(send).run()
    expect(send).not.toHaveBeenCalled()
  })
  it('12 人同時到期，每次 18 秒，在補送窗口內全部到達終態，最多兩名不同收件人並行', async () => {
    const f = await population(12)
    vi.useFakeTimers()
    vi.setSystemTime(due * 1000)
    try {
      let concurrent = 0,
        peak = 0
      const stats = []
      const sent = new Set<string>()
      const worker = f.worker(async ({ touser }) => {
        if (sent.has(touser)) throw Error('重複發送')
        sent.add(touser)
        peak = Math.max(peak, ++concurrent)
        await new Promise<void>((resolve) => setTimeout(resolve, 18_000))
        concurrent--
        f.at(Date.now() / 1000)
        return { errCode: 0 }
      })
      for (let round = 0; round <= 6; round++) {
        const start = due + round * 60
        f.at(start)
        const task = worker.run(start + 60)
        await vi.advanceTimersByTimeAsync(60_000)
        stats.push(await task)
      }
      expect(f.jobs().filter((j) => j.status === 'sent')).toHaveLength(12)
      expect(f.jobs().some((j) => j.status === 'missed')).toBe(false)
      expect(peak).toBe(2)
      expect(stats[0]).toMatchObject({
        observedDue: 12,
        oldestDueAt: due,
        leastRemainingSeconds: 300,
        maxSendMs: 18000,
        sent: 4,
        missed: 0,
      })
      expect(stats.reduce((n, s) => n + s.sent, 0)).toBe(12)
      expect(JSON.stringify(stats)).not.toContain('member-')
    } finally {
      vi.useRealTimers()
    }
  })
  it('明確限流後不繼續擴大本輪發送，已在途一併收束，下輪可接續', async () => {
    const f = await population(7)
    const send = vi.fn(async () => ({ errCode: 45009 }))
    const stats = await f.worker(send).run(due + 60)
    expect(send.mock.calls.length).toBeLessThanOrEqual(2)
    expect(stats.limited).toBe(true)
    expect(f.jobs().every((j) => j.status === 'pending')).toBe(true)
    f.at(due + 60)
    await f.worker(async () => ({ errCode: 0 })).run(due + 120)
    expect(f.jobs().filter((j) => j.status === 'sent')).toHaveLength(7)
  })
  it('已超過五分鐘的項目計入 missed，不能用已領取代替終態', async () => {
    const f = await population(2)
    f.at(due + 301)
    const send = vi.fn(async () => ({ errCode: 0 }))
    expect(await f.worker(send).run()).toMatchObject({
      claimed: 0,
      missed: 2,
      sent: 0,
      observedDue: 2,
    })
    expect(send).not.toHaveBeenCalled()
  })
  it.each([0, 2, 4])('第 %i 筆父記錄異常只隔離本筆，其他使用者按時投遞', async (position) => {
    const f = await population(5)
    const bad = f.jobs()[position]!
    await f.repo.transaction(async (tx) => {
      const parent = await tx.get('subscriptions', String(bad.subId))
      await tx.put('subscriptions', String(bad.subId), {
        ...parent,
        slots: position === 0 ? undefined : position === 2 ? [null] : {},
      })
    })
    const send = vi.fn(async () => ({ errCode: 0 }))
    const first = await f.worker(send).run(due + 60)
    expect(first).toMatchObject({ claimed: 4, isolated: 1 })
    expect(JSON.stringify(first)).not.toContain('member-')
    expect(f.jobs().find((r) => r.id === bad.id)).toMatchObject({
      status: 'failed',
      resultCode: 'invalid-subscription',
      attempts: 0,
    })
    expect(f.jobs().filter((j) => j.status === 'sent')).toHaveLength(4)
    f.at(due + 60)
    await f.worker(send).run(due + 120)
    expect(send).toHaveBeenCalledTimes(4)
  })
  it('異常工作編號、時間與模板不發送也不阻塞健康項', async () => {
    const f = await population(5)
    const jobs = f.jobs()
    await f.repo.transaction(async (tx) => {
      for (const [i, patch] of [
        { subId: '' },
        { dueAt: null },
        { occurrence: null },
        { templateId: null },
      ].entries()) {
        const job = jobs[i]!
        await tx.put('jobs', String(job.id), { ...job, ...patch })
      }
    })
    const send = vi.fn(async () => ({ errcode: 0 }))
    expect(await f.worker(send).run()).toMatchObject({ isolated: 4, claimed: 1 })
    expect(send).toHaveBeenCalledOnce()
    expect(f.jobs().filter((j) => j.resultCode === 'invalid-job')).toHaveLength(4)
  })
  it('交易基礎設施失敗停止新工作，不把健康記錄判成永久失敗', async () => {
    const f = await population(5)
    const send = vi.fn(async () => ({ errCode: 0 }))
    const records = f.repo.snapshot()
    vi.spyOn(f.repo, 'transaction').mockRejectedValue(new Error('offline'))
    await expect(f.worker(send).run()).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    expect(f.repo.snapshot()).toEqual(records)
  })
})
