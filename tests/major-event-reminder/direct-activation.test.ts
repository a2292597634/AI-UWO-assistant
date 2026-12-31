import { afterEach, describe, expect, it, vi } from 'vitest'
import { configured, event, load, memoryRepository, reference, require } from './helpers'
import { forecastMajorEvents } from '../../miniprogram/subpkg-trade/domain/major-event-forecast'

const { createService, hash, jobIdFor } = load('service')
const { createHandler } = load('handler')
const { createWorker } = require('../../cloudfunctions/major-event-reminder-worker/worker.js')
const templates = [10800, 3600, 600].map((leadSeconds, index) => ({
  leadSeconds,
  templateId: String(index + 1).repeat(43),
  title: ['活動參與通知', '新活動提醒', '會員活動提醒'][index],
  fields: configured.fields,
}))
const config = { ...configured, batchTemplates: templates }
const occurrence = {
  zoneId: event.zoneId,
  eventTypeId: event.eventTypeId,
  triggerAtUnixSeconds: event.triggerAtUnixSeconds,
}
function fixture(allowDirect: boolean | undefined = true) {
  let time = event.triggerAtUnixSeconds - 12000
  const repo = memoryRepository()
  const service = createService(repo, {
    config,
    reference,
    fingerprint: 'v1',
    ...(allowDirect === undefined ? {} : { allowDirect }),
    now: () => time,
  })
  return {
    repo,
    call: (action: string, input = {}, owner = 'a') => service.dispatch(action, input, owner),
    worker: (send: (input: unknown) => Promise<unknown>) =>
      createWorker(repo, {
        config,
        reference,
        fingerprint: 'v1',
        now: () => time,
        send,
      }),
    setTime: (value: number) => {
      time = value
    },
  }
}
async function prepare(f: ReturnType<typeof fixture>, action = 'prepareBatch', requestId = 'p') {
  const result = await f.call(action, { occurrence, requestId })
  expect(result.ok).toBe(true)
  return result.data.sessionId as string
}
async function authorize(f: ReturnType<typeof fixture>, sessionId: string, requestId = 'a') {
  expect(
    (
      await f.call('authorizeBatch', {
        sessionId,
        templateIds: templates.map((t) => t.templateId),
        requestId,
      })
    ).ok,
  ).toBe(true)
}
const rows = (f: ReturnType<typeof fixture>, collection: string) =>
  [...f.repo.snapshot()].filter(([key]) => key.startsWith(`${collection}/`))
const direct = (f: ReturnType<typeof fixture>, sessionId: string, requestId = 'direct') =>
  f.call('activateAuthorized', { sessionId, requestId })

describe('廣告後單次訂閱', () => {
  const input = {
    occurrence: { ...occurrence, utcOffsetMinutes: 345 },
    requestId: 'one',
    expectedVersion: 0,
    templateIds: templates.map((t) => t.templateId),
  }
  it('一小時模板獨立授權，舊端三模板重試也只能安排一次', async () => {
    const f = fixture()
    const result = await f.call('subscribeBatch', {
      ...input,
      templateIds: [templates[1]!.templateId],
    })
    expect(result.ok).toBe(true)
    expect(rows(f, 'jobs').map(([, j]) => j.leadSeconds)).toEqual([3600])
    const legacy = fixture()
    expect((await legacy.call('subscribeBatch', input)).ok).toBe(true)
    expect(rows(legacy, 'jobs').map(([, j]) => j.leadSeconds)).toEqual([3600])
  })
  it('新登記在一小時整截止，舊版只帶十分鐘模板也不能建立任何記錄', async () => {
    const f = fixture()
    f.setTime(occurrence.triggerAtUnixSeconds - 3600)
    for (const templateIds of [[templates[1]!.templateId], [templates[2]!.templateId]]) {
      expect(await f.call('subscribeBatch', { ...input, templateIds })).toMatchObject({
        ok: false,
        code: 'missed',
      })
    }
    expect(f.repo.snapshot().size).toBe(0)
  })
  it('一次交易建立一個任務、一次名額檢查，不落中間會話；同編號重放不重建', async () => {
    const f = fixture()
    const tx = vi.spyOn(f.repo, 'transaction')
    const result = await f.call('subscribeBatch', input)
    expect(result.ok).toBe(true)
    expect(tx).toHaveBeenCalledTimes(1)
    expect(rows(f, 'sessions')).toHaveLength(0)
    expect(rows(f, 'operations')).toHaveLength(1)
    expect(rows(f, 'jobs')).toHaveLength(1)
    for (const [, job] of rows(f, 'jobs'))
      expect(job).toMatchObject({
        activationMode: 'authorization-only',
        occurrence: { utcOffsetMinutes: 345 },
      })
    expect(await f.call('subscribeBatch', input)).toEqual(result)
    expect(rows(f, 'jobs')).toHaveLength(1)
    expect((await f.call('subscribeBatch', { ...input, requestId: 'late' })).code).toBe(
      'stale-session',
    )
  })
  it('未滿額也只核對有界索引及目標，滿額仍擋住第21場且取消後可再訂', async () => {
    const f = fixture()
    const events = forecastMajorEvents(reference, {
      nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
      horizonHours: 168,
    })
      .filter((x) => x.triggerAtUnixSeconds >= event.triggerAtUnixSeconds)
      .slice(0, 21)
    expect(events).toHaveLength(21)
    const submit = (i: number) =>
      f.call('subscribeBatch', { ...input, occurrence: events[i], requestId: 'new-' + i })
    const first = await submit(0)
    for (let i = 1; i < 19; i++) expect((await submit(i)).ok).toBe(true)
    const original = f.repo.transaction
    const reads: string[] = []
    f.repo.transaction = (work) =>
      original((tx) =>
        work({
          ...tx,
          get: async (table, id) => {
            reads.push(table)
            return tx.get(table, id)
          },
        }),
      )
    expect((await submit(19)).ok).toBe(true)
    // 第 20 場核對 19 個現有項及目標，避免直接提交略過壞項。
    expect(reads.filter((t) => t === 'subscriptions')).toHaveLength(20)
    expect(reads.filter((t) => t === 'owners')).toHaveLength(1)
    expect((await submit(20)).code).toBe('limit')
    const { key, version } = first.data.subscription
    expect(
      (await f.call('cancel', { key, expectedVersion: version, requestId: 'cancel' })).ok,
    ).toBe(true)
    expect((await submit(20)).ok).toBe(true)
  })
  it('未開放、模板不全、時差異常均不留下訂閱或任務', async () => {
    const f = fixture()
    expect((await fixture(false).call('subscribeBatch', input)).code).toBe('disabled')
    expect(
      (await f.call('subscribeBatch', { ...input, templateIds: input.templateIds.slice(2) })).code,
    ).toBe('authorization-required')
    expect(
      (
        await f.call('subscribeBatch', {
          ...input,
          occurrence: { ...occurrence, utcOffsetMinutes: 999 },
        })
      ).code,
    ).toBe('invalid-occurrence')
    expect(f.repo.snapshot().size).toBe(0)
  })
})
describe('舊號無廣告批次開通', () => {
  it('完整授權直接建立一個任務，保持 DTO 並且不寫廣告權益', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    const result = await direct(f, sessionId)
    expect(result).toMatchObject({ ok: true, data: { subscription: { adCompleted: false } } })
    expect(Object.keys(result.data.subscription).sort()).toEqual([
      'adCompleted',
      'key',
      'slots',
      'version',
    ])
    expect(rows(f, 'jobs').map(([, job]) => [job.templateId, job.status])).toEqual([
      [templates[1]!.templateId, 'pending'],
    ])
    expect(rows(f, 'subscriptions')[0]![1].adCompleted).toBe(false)
    expect((await f.call('activate', { sessionId, requestId: 'old-activate' })).code).toBe(
      'ad-required',
    )
  })
  it.each([false, undefined])('開關 %s 不允許新 action 且沒有寫入', async (allowDirect) => {
    // undefined 明確省略 options，驗證預設關閉。
    const f = fixture(allowDirect === undefined ? false : allowDirect)
    const repo = f.repo
    const service = createService(repo, {
      config,
      reference,
      fingerprint: 'v1',
      ...(allowDirect === undefined ? {} : { allowDirect }),
    })
    expect(
      (await service.dispatch('activateAuthorized', { sessionId: 'x', requestId: 'x' }, 'a')).code,
    ).toBe('disabled')
    expect(repo.snapshot().size).toBe(0)
  })
  it('未完整批次授權不能借舊單槽授權或 legacy session 開通', async () => {
    const f = fixture()
    const legacy = await prepare(f, 'prepare')
    await f.call('authorize', { sessionId: legacy, leadSeconds: 3600, requestId: 'legacy-auth' })
    expect((await direct(f, legacy)).code).toBe('invalid-session')
    const batch = await prepare(f, 'prepareBatch', 'batch')
    expect((await direct(f, batch)).code).toBe('authorization-required')
    expect(rows(f, 'jobs')).toHaveLength(0)
  })
  it.each(['authorized', 'templateId'])('批次授權標記不能取代有效槽位 %s 校驗', async (field) => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    const [key, sub] = rows(f, 'subscriptions')[0]!
    const slots = sub.slots as Record<string, unknown>[]
    slots[1]![field] = field === 'authorized' ? false : configured.templateId
    await f.repo.transaction(async (tx) => {
      await tx.put('subscriptions', key.split('/')[1]!, sub)
    })
    const before = f.repo.snapshot()
    expect((await direct(f, sessionId)).code).toBe('authorization-required')
    expect(f.repo.snapshot()).toEqual(before)
  })
  it.each(['pending', 'sending', 'unknown', 'sent'])(
    '保留 legacy %s 槽與任務，批次不可覆寫或重建',
    async (status) => {
      const f = fixture()
      const legacy = await prepare(f, 'prepare')
      await f.call('authorize', { sessionId: legacy, leadSeconds: 3600, requestId: 'legacy-auth' })
      await f.call('completeAd', { sessionId: legacy, requestId: 'legacy-ad' })
      const [jobKey, oldJob] = rows(f, 'jobs')[0]!
      const [subKey, sub] = rows(f, 'subscriptions')[0]!
      await f.repo.transaction(async (tx) => {
        const slots = sub.slots as { leadSeconds: number; status: string }[]
        slots.find((slot) => slot.leadSeconds === 3600)!.status = status
        await tx.put('subscriptions', subKey.split('/')[1]!, sub)
        await tx.put('jobs', jobKey.split('/')[1]!, { ...oldJob, status })
      })
      const protectedJob = await f.repo.get('jobs', jobKey.split('/')[1]!)
      const protectedSlot = structuredClone(
        (sub.slots as { leadSeconds: number }[]).find((slot) => slot.leadSeconds === 3600),
      )
      const sessionId = await prepare(f, 'prepareBatch', 'batch')
      expect(
        (
          await f.call('authorizeBatch', {
            sessionId,
            templateIds: templates.slice(0, 1).map((t) => t.templateId),
            requestId: 'partial',
          })
        ).code,
      ).toBe('authorization-required')
      expect((await direct(f, sessionId, 'before-full-auth')).code).toBe('authorization-required')
      await authorize(f, sessionId, 'full-auth')
      const result = await direct(f, sessionId)
      if (status === 'pending') expect(result.ok).toBe(true)
      else expect(result.code).toBe('authorization-required')
      expect(await f.repo.get('jobs', jobKey.split('/')[1]!)).toEqual(protectedJob)
      expect(
        (
          (await f.repo.get('subscriptions', subKey.split('/')[1]!))!.slots as {
            leadSeconds: number
          }[]
        ).find((slot) => slot.leadSeconds === 3600),
      ).toEqual(protectedSlot)
      expect(rows(f, 'jobs')).toHaveLength(1)
    },
  )
  it('併發同 requestId 只開通一次；換 action 衝突且多次開通不重建 pending', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    const results = await Promise.all(Array.from({ length: 5 }, () => direct(f, sessionId)))
    expect(results[0].ok).toBe(true)
    expect(results.every((result) => JSON.stringify(result) === JSON.stringify(results[0]))).toBe(
      true,
    )
    const jobs = rows(f, 'jobs')
    f.setTime(event.triggerAtUnixSeconds - 11900)
    expect((await direct(f, sessionId, 'another')).ok).toBe(true)
    expect(rows(f, 'jobs')).toEqual(jobs)
    expect((await f.call('completeAd', { sessionId, requestId: 'direct' })).code).toBe(
      'request-conflict',
    )
  })
  it('owner、指紋、取消 epoch 與場次到期均不能借道', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    expect((await f.call('activateAuthorized', { sessionId, requestId: 'other' }, 'b')).code).toBe(
      'not-found',
    )
    const changed = createService(f.repo, {
      config,
      reference,
      fingerprint: 'v2',
      allowDirect: true,
      now: () => event.triggerAtUnixSeconds - 12000,
    })
    expect(
      (await changed.dispatch('activateAuthorized', { sessionId, requestId: 'changed' }, 'a')).code,
    ).toBe('data-changed')
    const opened = await direct(f, sessionId)
    await f.call('cancel', {
      key: opened.data.subscription.key,
      expectedVersion: opened.data.subscription.version,
      requestId: 'cancel',
    })
    expect((await direct(f, sessionId, 'stale')).code).toBe('stale-session')
    const fresh = await prepare(f, 'prepareBatch', 'fresh')
    expect((await direct(f, fresh, 'no-reauth')).code).toBe('authorization-required')
    await authorize(f, fresh, 'reauth')
    expect((await direct(f, fresh, 'restore')).ok).toBe(true)
    expect(rows(f, 'jobs').every(([, job]) => job.generation === 2)).toBe(true)
    f.setTime(event.triggerAtUnixSeconds)
    expect((await direct(f, fresh, 'expired')).code).toBe('expired')
  })
  it('授權後跨過提醒時點不補發；全部錯過則拒絕', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    f.setTime(event.triggerAtUnixSeconds - 10000)
    expect((await direct(f, sessionId)).ok).toBe(true)
    expect(rows(f, 'jobs').map(([, job]) => job.leadSeconds)).toEqual([3600])
    f.setTime(event.triggerAtUnixSeconds - 500)
    expect((await direct(f, sessionId, 'all-missed')).code).toBe('authorization-required')
  })
  it('session 自身過期時拒絕開通，即使場次與時點尚未開始', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    await f.repo.transaction(async (tx) => {
      const session = await tx.get('sessions', sessionId)
      await tx.put('sessions', sessionId, {
        ...session!,
        expiresAt: event.triggerAtUnixSeconds - 12000,
      })
    })
    const before = f.repo.snapshot()
    expect((await direct(f, sessionId)).code).toBe('expired')
    expect(f.repo.snapshot()).toEqual(before)
  })
  it.each(['sent', 'sending', 'unknown'])('保留舊廣告權益且不重建 %s job', async (status) => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    await f.call('completeAd', { sessionId, requestId: 'ad' })
    const [key, job] = rows(f, 'jobs')[0]!
    await f.repo.transaction(async (tx) => {
      await tx.put('jobs', key.split('/')[1]!, { ...job, status })
      const [subKey, sub] = rows(f, 'subscriptions')[0]!
      // 模擬槽位仍待恢復，但舊任務已進入不可重送狀態；以任務終態優先。
      ;(sub.slots as { status: string }[])[1]!.status = 'authorized'
      await tx.put('subscriptions', subKey.split('/')[1]!, sub)
    })
    const before = rows(f, 'jobs')
    const result = await direct(f, sessionId)
    expect(result).toMatchObject({ ok: true, data: { subscription: { adCompleted: true } } })
    expect(rows(f, 'jobs')).toEqual(before)
    expect(result.data.subscription.slots[1].status).toBe(status)
  })
  it('被索引修剪的已授權流程不能突破20場上限', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    const subId = rows(f, 'subscriptions')[0]![0].split('/')[1]!
    await f.repo.transaction(async (tx) => {
      const owner = await tx.get('owners', hash('a'))
      owner!.active = []
      await tx.put('owners', hash('a'), owner!)
    })
    const others = forecastMajorEvents(reference, {
      nowUnixSeconds: event.triggerAtUnixSeconds - 12000,
      horizonHours: 168,
    })
      .filter((item) => item.key !== rows(f, 'subscriptions')[0]![1].key)
      .slice(0, 20)
    for (const [i, other] of others.entries())
      expect(
        (await f.call('prepareBatch', { occurrence: other, requestId: `other-${i}` })).ok,
      ).toBe(true)
    expect((await direct(f, sessionId)).code).toBe('limit')
    expect(rows(f, 'jobs')).toHaveLength(0)
    expect((await f.repo.get('owners', hash('a')))!.active).not.toContain(subId)
  })
})

describe('無廣告任務端到端發送與授權隔離', () => {
  async function opened() {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    expect((await direct(f, sessionId)).ok).toBe(true)
    f.setTime(event.triggerAtUnixSeconds - 3600)
    return { ...f, sessionId }
  }
  async function addLegacy(f: Awaited<ReturnType<typeof opened>>, lead: number) {
    const [, job] = rows(f, 'jobs')[0]!
    const subId = String(job.subId)
    const id = jobIdFor(subId, lead)
    const templateId = templates.find((t) => t.leadSeconds === lead)!.templateId
    const dueAt = event.triggerAtUnixSeconds - lead
    await f.repo.transaction(async (tx) => {
      const sub = (await tx.get('subscriptions', subId))!
      const slot = (sub.slots as Record<string, unknown>[]).find((s) => s.leadSeconds === lead)!
      Object.assign(slot, {
        authorized: true,
        status: 'pending',
        templateId,
        generation: job.generation,
      })
      await tx.put('subscriptions', subId, sub)
      await tx.put('jobs', id, {
        ...job,
        id,
        leadSeconds: lead,
        dueAt,
        nextRunAt: dueAt,
        templateId,
      })
    })
  }
  it('歷史三檔在其他場次掃描和維護時也只投遞一小時，兩檔退役任務正常結案', async () => {
    const f = await opened()
    await addLegacy(f, 10800)
    await addLegacy(f, 600)
    const send = vi.fn(async () => ({ errcode: 0 }))
    const worker = f.worker(send)
    const sub = (await f.call('list')).data.subscriptions[0]
    expect(sub.slots.map((s: { status: string }) => s.status)).toEqual([
      'cancelled',
      'pending',
      'cancelled',
    ])
    for (const lead of [10800, 3600, 600]) {
      f.setTime(event.triggerAtUnixSeconds - lead)
      await worker.run()
    }
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: templates[1]!.templateId }),
    )
    expect(rows(f, 'jobs').filter(([, j]) => j.status === 'cancelled')).toHaveLength(2)
  })
  it('微信等待期間文件內的 id 遭破壞，結果只收於原文件鍵，不能覆寫其他時點', async () => {
    const f = await opened()
    await addLegacy(f, 600)
    const [key, original] = rows(f, 'jobs').find(([, j]) => j.leadSeconds === 3600)!
    const [laterKey, later] = rows(f, 'jobs').find(([, j]) => j.leadSeconds === 600)!
    await f
      .worker(async () => {
        await f.repo.transaction(async (tx) => {
          const current = await tx.get('jobs', String(original.id))
          await tx.put('jobs', String(original.id), { ...current, id: later.id })
        })
        return { errcode: 0 }
      })
      .run()
    expect(await f.repo.get('jobs', laterKey.split('/')[1]!)).toEqual(later)
    expect(await f.repo.get('jobs', key.split('/')[1]!)).toMatchObject({ status: 'unknown' })
    expect((await f.call('list')).data.subscriptions[0].slots[2].status).toBe('cancelled')
  })
  it('損壞任務不能把另一個健康提前量的槽位改為失敗', async () => {
    const f = await opened()
    await addLegacy(f, 10800)
    f.setTime(event.triggerAtUnixSeconds - 10800)
    const [key, job] = rows(f, 'jobs').find(([, j]) => j.leadSeconds === 10800)!
    await f.repo.transaction((tx) =>
      tx.put('jobs', key.split('/')[1]!, { ...job, leadSeconds: 3600 }),
    )
    const sent: string[] = []
    const worker = f.worker(async (p: unknown) => {
      sent.push((p as { templateId: string }).templateId)
      return { errcode: 0 }
    })
    await worker.run()
    const state = (await f.call('list')).data.subscriptions[0]
    expect(state.slots.find((s: { leadSeconds: number }) => s.leadSeconds === 3600).status).toBe(
      'pending',
    )
    f.setTime(event.triggerAtUnixSeconds - 3600)
    await worker.run()
    expect(sent).toEqual([templates[1]!.templateId])
  })
  it('真service開通後T-1h由worker實際送出一次，保持廣告未完成', async () => {
    const f = await opened()
    const sent: unknown[] = []
    const worker = f.worker(async (input) => {
      sent.push(input)
      return { errcode: 0 }
    })
    expect((await worker.run()).claimed).toBe(1)
    expect(sent).toMatchObject([{ touser: 'a', templateId: templates[1]!.templateId }])
    expect(rows(f, 'jobs')[0]![1]).toMatchObject({
      status: 'sent',
      activationMode: 'authorization-only',
      activationEpoch: 1,
    })
    expect(rows(f, 'jobs').every(([, job]) => job.activationMode === 'authorization-only')).toBe(
      true,
    )
    expect(rows(f, 'subscriptions')[0]![1].adCompleted).toBe(false)
    await worker.run()
    expect(sent).toHaveLength(1)
  })
  it('legacy廣告開通不加新標記且仍可發送', async () => {
    const f = fixture()
    const sessionId = await prepare(f)
    await authorize(f, sessionId)
    await f.call('completeAd', { sessionId, requestId: 'ad' })
    expect(
      rows(f, 'jobs').every(
        ([, job]) =>
          !Object.prototype.hasOwnProperty.call(job, 'activationMode') &&
          !Object.prototype.hasOwnProperty.call(job, 'activationEpoch'),
      ),
    ).toBe(true)
    f.setTime(event.triggerAtUnixSeconds - 3600)
    const sent: unknown[] = []
    expect(
      (
        await f
          .worker(async (input) => {
            sent.push(input)
            return { errcode: 0 }
          })
          .run()
      ).claimed,
    ).toBe(1)
    expect(sent).toHaveLength(1)
  })
  it.each([undefined, 'other-mode'])('廣告未完成且標記為%s時不可送出', async (activationMode) => {
    const f = await opened()
    const [key, job] = rows(f, 'jobs')[0]!
    await f.repo.transaction(async (tx) => {
      const modified = { ...job, activationMode }
      if (activationMode === undefined) delete modified.activationMode
      await tx.put('jobs', key.split('/')[1]!, modified)
    })
    const sent: unknown[] = []
    expect(
      (
        await f
          .worker(async (input) => {
            sent.push(input)
            return { errcode: 0 }
          })
          .run()
      ).claimed,
    ).toBe(0)
    expect(sent).toHaveLength(0)
    expect((await f.repo.get('jobs', key.split('/')[1]!))!.status).toBe('cancelled')
  })
  it.each(['authorized', 'template', 'epoch', 'generation', 'due', 'occurrence', 'subId'])(
    'direct模式%s失配即使有舊廣告權益也不可發送',
    async (mismatch) => {
      const f = await opened()
      const [subKey, sub] = rows(f, 'subscriptions')[0]!
      sub.adCompleted = true
      const slot = (sub.slots as Record<string, unknown>[])[1]!
      if (mismatch === 'authorized') slot.authorized = false
      if (mismatch === 'template') slot.templateId = configured.templateId
      if (mismatch === 'epoch') sub.epoch = 2
      if (mismatch === 'generation') slot.generation = 2
      if (mismatch === 'due') slot.dueAtUnixSeconds = Number(slot.dueAtUnixSeconds) + 1
      if (mismatch === 'occurrence')
        sub.occurrence = {
          ...(sub.occurrence as object),
          triggerAtUnixSeconds: event.triggerAtUnixSeconds + 1,
        }
      if (mismatch === 'subId') sub.id = 'different-sub'
      await f.repo.transaction(async (tx) => {
        await tx.put('subscriptions', subKey.split('/')[1]!, sub)
      })
      const sent: unknown[] = []
      expect(
        (
          await f
            .worker(async (input) => {
              sent.push(input)
              return { errcode: 0 }
            })
            .run()
        ).claimed,
      ).toBe(0)
      expect(sent).toHaveLength(0)
      expect(rows(f, 'jobs')[0]![1].status).toBe('cancelled')
    },
  )
  it('取消後舊generation不發送，完整重授權只建立新epoch任務', async () => {
    const f = await opened()
    f.setTime(event.triggerAtUnixSeconds - 4000)
    const current = (await f.call('list')).data.subscriptions[0]
    await f.call('cancel', {
      key: current.key,
      expectedVersion: current.version,
      requestId: 'cancel',
    })
    const sent: unknown[] = []
    const worker = f.worker(async (input) => {
      sent.push(input)
      return { errcode: 0 }
    })
    expect((await worker.run()).claimed).toBe(0)
    expect(sent).toHaveLength(0)
    // 一小時到期前重新開通，僅有一筆新代數任務。
    const fresh = await prepare(f, 'prepareBatch', 'fresh')
    await authorize(f, fresh, 'fresh-auth')
    expect((await direct(f, fresh, 'fresh-direct')).ok).toBe(true)
    const newJobs = rows(f, 'jobs').filter(([, job]) => job.status === 'pending')
    expect(
      newJobs.map(([, job]) => [job.leadSeconds, job.generation, job.activationEpoch]),
    ).toEqual([[3600, 2, 2]])
    f.setTime(event.triggerAtUnixSeconds - 3600)
    expect((await worker.run()).claimed).toBe(1)
    expect(sent).toMatchObject([{ templateId: templates[1]!.templateId }])
  })
  it('無廣告模式外部結果未知仍不可重送', async () => {
    const f = await opened()
    let sends = 0
    const worker = f.worker(async () => {
      sends += 1
      throw new Error('未知網路結果')
    })
    await worker.run()
    await worker.run()
    expect(sends).toBe(1)
    expect(rows(f, 'jobs')[0]![1].status).toBe('unknown')
  })
})

describe('新 action 僅允許可信舊號直接調用', () => {
  afterEach(() => vi.useRealTimers())
  function entry(wxContext: Record<string, unknown>, allow = 'true') {
    const records = new Map<string, Record<string, unknown>>()
    const db = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async () => ({ data: records.get(`${name}/${id}`) ?? [] }),
          set: async ({ data }: { data: Record<string, unknown> }) => {
            records.set(`${name}/${id}`, structuredClone(data))
          },
        }),
      }),
      runTransaction: async (fn: (client: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
    }
    return createHandler(
      { database: () => db, getWXContext: () => wxContext },
      {
        MAJOR_REMINDER_ALLOW_DIRECT: allow,
        MAJOR_REMINDER_TEMPLATE_ID: configured.templateId,
        MAJOR_REMINDER_TEMPLATE_FIELDS: JSON.stringify(configured.fields),
        MAJOR_REMINDER_BATCH_TEMPLATES: JSON.stringify(templates),
        MAJOR_REMINDER_MINIPROGRAM_STATE: configured.miniprogramState,
      },
    )
  }
  it.each([{}, { FROM_APPID: '', FROM_OPENID: '' }])(
    '可信舊AppID原生空跨帳號欄位也可開通：%j',
    async (sourceFields) => {
      vi.useFakeTimers()
      vi.setSystemTime((event.triggerAtUnixSeconds - 12000) * 1000)
      const handle = entry({ APPID: 'wx8f961bcd8b26996a', OPENID: 'a', ...sourceFields })
      const prepared = await handle({ action: 'prepareBatch', occurrence, requestId: 'p' })
      const sessionId = prepared.data.sessionId
      expect(
        (
          await handle({
            action: 'authorizeBatch',
            sessionId,
            templateIds: templates.map((t) => t.templateId),
            requestId: 'a',
          })
        ).ok,
      ).toBe(true)
      expect(
        await handle({
          action: 'activateAuthorized',
          sessionId,
          requestId: 'direct',
          userInfo: { appId: 'forged' },
          tcbContext: { FROM_APPID: 'forged' },
        }),
      ).toMatchObject({ ok: true, data: { subscription: { adCompleted: false } } })
    },
  )
  it.each([
    { APPID: 'new-app', OPENID: 'a' },
    { OPENID: 'a' },
    { APPID: 'wx8f961bcd8b26996a', OPENID: 'a', FROM_APPID: 'new-app' },
    { APPID: 'wx8f961bcd8b26996a', OPENID: 'a', FROM_APPID: '', FROM_OPENID: 'foreign-owner' },
    { APPID: 'wx8f961bcd8b26996a', OPENID: 'a', FROM_APPID: null },
  ])('拒絕共享或缺失可信舊號來源 %j，舊 action 不受新限制', async (context) => {
    const handle = entry(context)
    expect(
      await handle({
        action: 'activateAuthorized',
        sessionId: 'x',
        requestId: 'x',
        userInfo: { appId: 'wx8f961bcd8b26996a' },
        tcbContext: { APPID: 'wx8f961bcd8b26996a' },
      }),
    ).toMatchObject({ ok: false, code: 'unauthorized' })
    if (context.FROM_APPID) {
      expect(await handle({ action: 'getBatchConfig' })).toMatchObject({
        ok: false,
        code: 'unauthorized',
      })
      expect(await handle({ action: 'list' })).toMatchObject({ ok: false, code: 'unauthorized' })
    } else {
      expect((await handle({ action: 'getBatchConfig' })).ok).toBe(true)
      if (context.FROM_OPENID)
        expect(await handle({ action: 'list' })).toMatchObject({ ok: false, code: 'unauthorized' })
      else expect((await handle({ action: 'list' })).ok).toBe(true)
    }
  })
  it('共享新號仍停用提醒且不得借用舊身份', async () => {
    const handle = entry({
      APPID: 'wx8f961bcd8b26996a',
      FROM_APPID: 'wxd0bc7afdc9cd334a',
      FROM_OPENID: 'new-owner',
      ENV: 'cloud1-d7gxfuxfe813b4eaa',
      SOURCE: 'wx_client',
    })
    expect(await handle({ action: 'getBatchConfig' })).toMatchObject({
      ok: true,
      data: { enabled: false, templates: [] },
    })
    expect(
      await handle({
        action: 'activateAuthorized',
        sessionId: 'old-session',
        requestId: 'new-direct',
      }),
    ).toMatchObject({ ok: false, code: 'disabled' })
    expect(await handle({ action: 'list' })).toMatchObject({
      ok: true,
      data: { subscriptions: [] },
    })
  })
  it.each(['', 'false', 'TRUE'])('環境開關 %s 不開啟直接激活', async (allow) => {
    expect(
      await entry(
        { APPID: 'wx8f961bcd8b26996a', OPENID: 'a' },
        allow,
      )({ action: 'activateAuthorized', sessionId: 'x', requestId: 'x' }),
    ).toMatchObject({ ok: false, code: 'disabled' })
  })
})
