import { expect, it, vi } from 'vitest'
import { configured, event, load, reference, require } from './helpers'

const { createFileStore } = load('file-store')
const { createService } = load('service')
const { createWorker } = require('../../cloudfunctions/major-event-reminder-worker/worker.js')
const { zoneId, eventTypeId, triggerAtUnixSeconds: t } = event
const occurrence = { zoneId, eventTypeId, triggerAtUnixSeconds: t }
const config = {
  ...configured,
  batchTemplates: [10800, 3600, 600].map((leadSeconds, i) => ({
    leadSeconds,
    templateId: String(i + 1).repeat(43),
    title: 'T' + i,
    fields: [
      { source: 'start', key: 'time1', type: 'time' },
      { source: 'activity', key: 'thing1', type: 'thing' },
    ],
  })),
}
const sub = {
  requestId: 'start',
  occurrence,
  templateIds: config.batchTemplates.map((x) => x.templateId),
  expectedVersion: 0,
}
const options = { secret: 'ab'.repeat(32), namespace: 'cd'.repeat(16) }
function fixture() {
  const objects = new Map<string, string>()
  const read = async (key: string) => objects.get(key) ?? null
  const io = {
    read: vi.fn(read),
    managed: vi.fn(read),
    create: vi.fn(async (key: string, value: string) => {
      if (objects.has(key)) return false
      objects.set(key, value)
      return true
    }),
    replace: vi.fn(async (key: string, value: string) => {
      objects.set(key, value)
    }),
    list: vi.fn(async () => [...objects.keys()].filter((k) => k.startsWith('body/'))),
    remove: vi.fn(async (key: string) => {
      objects.delete(key)
    }),
  }
  let clock = t - 12000
  const now = () => clock
  const open = () => createFileStore(io, { ...options, now })
  const send = vi.fn(async (_message: unknown) => ({ errCode: 0 }))
  const opts = { config, reference, fingerprint: 'v1', now, allowDirect: true, send }
  const call = (a: string, input = {}, uid = 'alice') =>
    createService(open().repo(uid), opts).dispatch(a, input, uid)
  const run = async (time: number) => {
    clock = time
    const store = open()
    const worker = createWorker(store.repo(), opts)
    const result = await worker.run(time + 60, 60)
    await store.flush()
    return result
  }
  return {
    open,
    call,
    run,
    objects,
    io,
    send,
    set: (s: number) => {
      clock = s
    },
  }
}
it('從頭建立私有清單，三檔同場只保留一份有效正文，冷啟動後不重發', async () => {
  const x = fixture()
  await x.open().initialize([])
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  expect((await x.call('list')).data.subscriptions).toHaveLength(1)
  expect((await x.call('list', {}, 'bob')).data.subscriptions).toHaveLength(0)
  for (const lead of [10800, 3600, 600]) {
    await x.run(t - lead + 1)
    await x.run(t - lead + 2)
  }
  expect(x.send).toHaveBeenCalledTimes(3)
  expect(JSON.stringify([...x.objects])).not.toContain('alice')
  expect(x.io.list).not.toHaveBeenCalled()
  expect(x.io.managed).not.toHaveBeenCalled()
  await x.open().maintain(true)
  expect(await x.io.list()).toHaveLength(1)
})

it('只讀配置不開資料庫，檔案模式發送與維護也不查業務庫，未就緒不能退回舊庫', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime((t - 12000) * 1000)
    const x = fixture()
    const env = {
      MAJOR_REMINDER_STORE: 'files-v1',
      MAJOR_REMINDER_APPID: 'wx8f961bcd8b26996a',
      MAJOR_REMINDER_TRIGGER_NAME: 'tick',
      WX_API_TOKEN: 'mock',
      MAJOR_REMINDER_TEMPLATE_ID: configured.templateId,
      MAJOR_REMINDER_TEMPLATE_FIELDS: JSON.stringify(configured.fields),
      MAJOR_REMINDER_BATCH_TEMPLATES: JSON.stringify(config.batchTemplates),
      MAJOR_REMINDER_MINIPROGRAM_STATE: 'trial',
      MAJOR_REMINDER_NEW_ENABLED: 'true',
      MAJOR_REMINDER_NEW_TEMPLATE_ID: 'N'.repeat(43),
      MAJOR_REMINDER_NEW_TEMPLATE_FIELDS: JSON.stringify(configured.fields),
      MAJOR_REMINDER_NEW_BATCH_TEMPLATES: JSON.stringify(config.batchTemplates),
      MAJOR_REMINDER_NEW_MINIPROGRAM_STATE: 'trial',
    }
    const database = vi.fn(() => {
      throw Error('禁止連線')
    })
    const client = {
      database,
      getWXContext: () => ({
        APPID: 'wxd0bc7afdc9cd334a',
        ENV: 'uwo-staging-d4guwh8hyd3932655',
        SOURCE: 'wx_client',
        OPENID: 'alice',
      }),
    }
    const { createHandler } = load('handler')
    for (const mode of ['files-v1', 'frozen', 'invalid']) {
      const handle = createHandler(client, { ...env, MAJOR_REMINDER_STORE: mode })
      expect((await handle({ action: 'list' })).ok).toBe(false)
    }
    const api = createHandler(client, env, x.open)
    expect((await api({ action: 'list' })).ok).toBe(false)
    await x.open().initialize([])
    expect(await api({ action: 'subscribeBatch', ...sub })).toMatchObject({ ok: true })
    const openapi = vi.fn(() => ({ subscribeMessage: { send: x.send } }))
    const timer =
      require('../../cloudfunctions/major-event-reminder-worker/handler.js').createHandler(
        {
          database,
          openapi,
          getWXContext: () => ({ APPID: env.MAJOR_REMINDER_APPID, SOURCE: 'wx_trigger' }),
        },
        env,
        () => Math.floor(Date.now() / 1000),
        x.open,
      )
    const tick = async (s: number) => {
      x.set(s)
      vi.setSystemTime(s * 1000)
      return timer(
        { Type: 'Timer', TriggerName: 'tick', Time: new Date().toISOString() },
        {
          function_name: 'major-event-reminder-worker',
          request_id: 'ref',
          time_limit_in_ms: 60000,
        },
      )
    }
    expect((await tick(t - 10800 + 1)).ok).toBe(true)
    expect(x.send).toHaveBeenCalledTimes(1)
    expect((await tick(t - 10800 + 60)).ok).toBe(true)
    expect((await tick(Math.floor(t / 86400) * 86400 + 16 * 3600 + 121)).ok).toBe(true)
    expect(x.io.list).toHaveBeenCalled()
    expect(database).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('雲端僅准私有檔案範圍，明確同名衝突才走重試，列表必須走完分頁', async () => {
  const { adapter } = load('file-cloud')
  const dir = 'major-reminder-private/v1/' + options.namespace + '/'
  const path = 'body/12345678-abcd-4532-89ab-123456789abc.json'
  const client = {
    upload: vi
      .fn()
      .mockResolvedValueOnce({ error: { status: 409, statusCode: 'STORAGE_KEY_ALREADY_EXISTS' } })
      .mockResolvedValueOnce({ error: { status: 409, statusCode: 'INVALID' } })
      .mockResolvedValue({ data: { id: 'ok' } }),
    list: vi
      .fn()
      .mockResolvedValueOnce({
        data: { objects: [{ name: dir + path }], hasNext: true, nextCursor: 'next' },
      })
      .mockResolvedValueOnce({ data: { objects: [], hasNext: false } }),
    remove: vi.fn().mockResolvedValue({ data: [] }),
  }
  const io = adapter(client, options.namespace, vi.fn())
  expect(await io.create('rev/1.json', 'abc')).toBe(false)
  expect(client.upload.mock.calls[0]![2].upsert).toBe(false)
  await expect(io.create('rev/2.json', 'xyz')).rejects.toThrow()
  await expect(io.replace('body/123.json', 'bad')).rejects.toThrow()
  await expect(io.remove('rev/0.json')).rejects.toThrow()
  await expect(io.create('../other', 'bad')).rejects.toThrow()
  expect(await io.list()).toEqual([path])
  expect(client.list.mock.calls[1]![1].cursor).toBe('next')
})

it('多個獨立實例同時競爭初次建立；同一筆操作重試也只保留一份', async () => {
  const x = fixture()
  await x.open().initialize([])
  const users = Array.from({ length: 6 }, (_, i) => 'player' + i)
  const results = await Promise.all(users.map((u) => x.call('subscribeBatch', sub, u)))
  expect(results.every((v) => v.ok)).toBe(true)
  for (const uid of users)
    expect((await x.call('list', {}, uid)).data.subscriptions).toHaveLength(1)
  await Promise.all(users.map((u) => x.call('subscribeBatch', sub, u)))
  const stop = results[0].data.subscription
  expect(
    (
      await x.call(
        'cancel',
        { key: stop.key, expectedVersion: stop.version, requestId: 'stop' },
        users[0],
      )
    ).ok,
  ).toBe(true)
  await x.run(t - 10800 + 1)
  expect(x.send).toHaveBeenCalledTimes(5)
  await x.open().maintain(true)
  expect(await x.io.list()).toHaveLength(6)
})
it('同一帳號多場、交錯登記及授權操作保留個人索引和請求回執', async () => {
  const x = fixture()
  await x.open().initialize([])
  const p = await x.call('prepareBatch', { occurrence, requestId: 'p' })
  const sessionId = p.data.sessionId
  expect(
    (await x.call('authorizeBatch', { sessionId, templateIds: sub.templateIds, requestId: 'a' }))
      .ok,
  ).toBe(true)
  expect((await x.call('activateAuthorized', { sessionId, requestId: 'act' })).ok).toBe(true)
  const s = (await x.call('list')).data.subscriptions[0]
  const input = { key: s.key, expectedVersion: s.version, requestId: 'stop' }
  const stopped = await x.call('cancel', input)
  expect(stopped.ok).toBe(true)
  const again = await x.call('subscribeBatch', {
    ...sub,
    expectedVersion: stopped.data.subscription.version,
  })
  expect(again.ok).toBe(true)
  expect(await x.call('cancel', input)).toEqual(stopped)
  await x.run(t - 10800 + 1)
  expect(x.send).toHaveBeenCalledTimes(1)
})
it('首次發布中斷不會宣告成功，重讀後能用同一請求重試', async () => {
  const x = fixture()
  await x.open().initialize([])
  const orig = x.io.create.getMockImplementation()!
  let broken = true
  x.io.create.mockImplementation(async (key, v) => {
    if (broken && key.startsWith('body/')) throw Error('cut')
    return orig(key, v)
  })
  expect((await x.call('subscribeBatch', sub)).ok).toBe(false)
  broken = false
  expect((await x.call('list')).data.subscriptions).toHaveLength(0)
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  await x.run(t - 10800 + 1)
  expect(x.send).toHaveBeenCalledTimes(1)
})
it('提交已落盤但回執丟失須核對相同密文；持續損壞不得當作沒人', async () => {
  const x = fixture()
  await x.open().initialize([])
  const orig = x.io.create.getMockImplementation()!
  x.io.create.mockImplementation(async (k, v) => {
    const done = await orig(k, v)
    if (k.startsWith('rev/')) throw Error('lost')
    return done
  })
  const saved = await x.call('subscribeBatch', sub)
  expect(saved.ok).toBe(true)
  expect(await x.call('subscribeBatch', sub)).toEqual(saved)
  x.io.read.mockResolvedValueOnce('bad')
  expect((await x.call('list')).data.subscriptions).toHaveLength(1)
  expect(x.io.managed).toHaveBeenCalled()
  x.io.read.mockResolvedValue('bad')
  x.io.managed.mockResolvedValue('bad')
  expect((await x.call('list')).ok).toBe(false)
  await expect(x.open().idle(t + 40, t)).rejects.toThrow()
  await expect(x.open().maintain(true)).rejects.toThrow()
  expect(x.io.remove).not.toHaveBeenCalled()
})
it('先取消後舊進程才提交領取，不得發出已取消的提醒', async () => {
  const x = fixture()
  await x.open().initialize([])
  const s = (await x.call('subscribeBatch', sub)).data.subscription
  const orig = x.io.create.getMockImplementation()!
  let checked = false
  x.io.create.mockImplementation(async (k, v) => {
    if (!checked && k.startsWith('body/')) {
      checked = true
      expect(
        (await x.call('cancel', { key: s.key, expectedVersion: s.version, requestId: 'stop' })).ok,
      ).toBe(true)
    }
    return orig(k, v)
  })
  await x.run(t - 10800 + 1)
  expect(checked).toBe(true)
  expect(x.send).not.toHaveBeenCalled()
})
it('已發可在 30 天後清理，未知回執保留且不得重發', async () => {
  for (const unknown of [true, false]) {
    const x = fixture()
    await x.open().initialize([])
    if (unknown)
      x.send.mockImplementation(async () => {
        throw Error('unknown')
      })
    expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
    for (const lead of [10800, 3600, 600]) await x.run(t - lead + 1)
    x.set(t + 31 * 86400)
    await x.open().maintain(true)
    expect(await x.io.list()).toHaveLength(unknown ? 1 : 0)
  }
})
it('凍結後遷入再導出完全相同，拒絕孤立或重複記錄和覆蓋', async () => {
  const a = fixture()
  await a.open().initialize([])
  const z = await a.call('subscribeBatch', sub)
  const rows = await a.open().exportRows()
  const b = fixture()
  await b.open().initialize(rows)
  expect(await b.open().exportRows()).toEqual(rows)
  expect(await b.call('subscribeBatch', sub)).toEqual(z)
  await expect(b.open().initialize([])).rejects.toThrow()
  await expect(
    fixture()
      .open()
      .initialize([...rows, rows[0]]),
  ).rejects.toThrow()
  await expect(
    fixture()
      .open()
      .initialize([['sessions/bad', { subId: 'missing' }]]),
  ).rejects.toThrow()
})

it('離線切換工具只接受完整凍結快照，保存全部六類記錄並拒絕覆蓋', async () => {
  const { transfer } = await import('../../tools/reminder-file-transfer')
  const fs = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = fs.mkdtempSync(join(tmpdir(), 'uwo-file-transfer-'))
  try {
    const x = fixture()
    await x.open().initialize([])
    await x.call('subscribeBatch', sub)
    const rows = await x.open().exportRows()
    const input = join(dir, 'input.json'),
      out = join(dir, 'bucket'),
      back = join(dir, 'back.json')
    const collections: Record<string, unknown[]> = Object.fromEntries(
      ['subscriptions', 'jobs', 'owners', 'sessions', 'operations', 'locks'].map((k) => [
        'major_reminder_' + k,
        [],
      ]),
    )
    for (const [label, r] of rows) {
      const [kind, _id] = label.split('/')
      collections['major_reminder_' + kind]!.push({ _id, ...r })
    }
    fs.writeFileSync(input, JSON.stringify({ frozen: true, collections }))
    const result = await transfer('prepare', input, out, options)
    expect(result.records).toBe(rows.length)
    await expect(transfer('prepare', input, out, options)).rejects.toThrow()
    await expect(
      transfer('export', out, back, { ...options, secret: 'aa'.repeat(32) }),
    ).rejects.toThrow()
    await transfer('export', out, back, options)
    expect(JSON.parse(fs.readFileSync(back, 'utf8')).collections).toEqual(collections)
    fs.writeFileSync(input, JSON.stringify({ frozen: false, collections }))
    await expect(transfer('prepare', input, join(dir, 'bad'), options)).rejects.toThrow()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

it('不接受缺少待發工作、個人索引或一半已領取的切換快照', async () => {
  const a = fixture()
  await a.open().initialize([])
  expect((await a.call('subscribeBatch', sub)).ok).toBe(true)
  const rows = await a.open().exportRows()
  const sending = structuredClone(rows)
  sending.find(([k]: [string]) => k.startsWith('jobs/'))[1].status = 'sending'
  await expect(fixture().open().initialize(sending)).rejects.toThrow()
  for (const prefix of ['jobs/', 'owners/']) {
    const partial = rows.filter(([key]: [string]) => !key.startsWith(prefix))
    const x = fixture()
    await expect(x.open().initialize(partial)).rejects.toThrow()
    expect(x.objects.has('tip.json')).toBe(false)
  }
})
it('提示丟失仍能從已核對的清理界線追到新版本，未初始化不得自建空目錄', async () => {
  const x = fixture()
  await expect(x.open().exportRows()).rejects.toThrow()
  await x.open().initialize([])
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  await x.open().maintain(true)
  x.objects.delete('tip.json')
  await x.run(t - 10800 + 1)
  expect(x.send).toHaveBeenCalledTimes(1)
})

it('只在超過登記緩衝後合併同輪的空查；前30秒仍逐次核對新訂閱', async () => {
  const x = fixture()
  await x.open().initialize([])
  const due = t - 10800
  x.set(due + 31)
  x.io.read.mockClear()
  const f = x.open()
  const repo = f.repo(null, { time: due + 31, due })
  await repo.scan('jobs', { status: 'sending', nextRunAt: { lte: due + 31 } }, 'nextRunAt', 50)
  const first = x.io.read.mock.calls.length
  expect(first).toBeGreaterThan(0)
  await repo.scan('jobs', { status: 'pending', nextRunAt: { lte: due + 31 } }, 'nextRunAt', 50)
  expect(await f.idle(due + 31, due)).toBe(due)
  expect(x.io.read).toHaveBeenCalledTimes(first)
  const fresh = x.open()
  const near = fresh.repo(null, { time: due + 1, due })
  await near.scan('jobs', { status: 'sending', nextRunAt: { lte: due + 1 } }, 'nextRunAt', 50)
  x.set(due - 1)
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  x.set(due + 1)
  expect(
    await near.scan('jobs', { status: 'pending', nextRunAt: { lte: due + 1 } }, 'nextRunAt', 50),
  ).toHaveLength(1)
  expect(await fresh.idle(due + 1, due)).toBeNull()
})

it('個別正文損壞不阻塞其他帳號，不能確認空閒，修復後僅補處理未送者', async () => {
  const x = fixture()
  await x.open().initialize([])
  await x.call('subscribeBatch', sub, 'bad')
  const file = (await x.io.list())[0]!
  const original = x.objects.get(file)!
  await x.call('subscribeBatch', sub, 'good')
  x.objects.set(file, 'truncated')
  await x.run(t - 10800 + 1)
  expect(x.send.mock.calls.map(([a]) => (a as { touser: string }).touser)).toEqual(['good'])
  expect(await x.open().idle(t - 10800 + 31, t - 10800)).toBeNull()
  x.objects.set(file, original)
  await x.run(t - 10800 + 61)
  expect(x.send.mock.calls.map(([a]) => (a as { touser: string }).touser)).toEqual(['good', 'bad'])
})

it('檔案空輪僅以角色直讀，無需預先載入受管 SDK', async () => {
  const { openFileStore } = load('file-cloud')
  const x = fixture()
  await x.open().initialize([])
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const address = new URL(url)
    expect(address.protocol).toBe('https:')
    expect(address.hostname.endsWith('.cos.ap-shanghai.myqcloud.com')).toBe(true)
    expect(init.redirect).toBe('error')
    const prefix = '/major-reminder-private/v1/' + options.namespace + '/'
    expect(address.pathname.startsWith(prefix)).toBe(true)
    const path = address.pathname.slice(prefix.length)
    calls.push(path)
    return new Response(x.objects.get(path))
  })
  try {
    const env = {
      MAJOR_REMINDER_STORE: 'files-v1',
      MAJOR_REMINDER_FILE_SET: options.namespace,
      MAJOR_REMINDER_FILE_VERIFIED: options.namespace,
      MAJOR_REMINDER_FILE_KEY: options.secret,
      MAJOR_REMINDER_FILE_BUCKET: 'test-private',
      MAJOR_REMINDER_FILE_COS_PREFIX: 'root',
      TENCENTCLOUD_SECRETID: 'mock',
      TENCENTCLOUD_SECRETKEY: 'mock',
      TENCENTCLOUD_SESSIONTOKEN: 'mock',
    }
    expect(() => openFileStore({ ...env, MAJOR_REMINDER_FILE_VERIFIED: 'wrong' })).toThrow()
    expect(() => openFileStore({ ...env, MAJOR_REMINDER_FILE_BUCKET: '../bad' })).toThrow()
    const f = openFileStore(env)
    expect(await f.idle(t + 31, t)).toBe(t)
    expect(calls).toEqual(['tip.json', 'rev/0.json', 'watch/0.json', 'watch/0.json'])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('舊庫只剩歷史個人索引也可往返，核對本人後再登記', async () => {
  const a = fixture()
  await a.open().initialize([])
  await a.call('subscribeBatch', sub)
  const owners = (await a.open().exportRows()).filter(([path]: [string]) =>
    path.startsWith('owners/'),
  )
  const x = fixture()
  await x.open().initialize(owners)
  expect(await x.open().exportRows()).toEqual(owners)
  expect((await x.call('list')).data.subscriptions).toEqual([])
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  expect(
    (await x.open().exportRows()).filter(([path]: [string]) => path.startsWith('owners/')),
  ).toHaveLength(1)
  await x.open().maintain(true)
  expect(await x.io.list()).toHaveLength(1)
})
it('提示落後超過 128 版，冷啟動能追上最新目錄並修復提示', async () => {
  const x = fixture()
  await x.open().initialize([])
  const tip = x.objects.get('tip.json')!
  for (let i = 0; i < 129; i++) {
    const store = x.open()
    await store
      .repo('alice')
      .transaction(
        async (tx: {
          put: (k: string, id: string, r: object) => Promise<void>
          get: (k: string, id: string) => Promise<object>
        }) => {
          const { hash } = load('service')
          const id = hash('alice')
          await tx.put('owners', id, { ownerUid: 'alice', active: [], recent: [], revision: i })
        },
      )
  }
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  for (const old of [true, false]) {
    if (old) x.objects.set('tip.json', tip)
    else x.objects.delete('tip.json')
    x.io.read.mockClear()
    const f = x.open()
    expect((await f.exportRows()).some(([k]: [string]) => k.startsWith('subscriptions/'))).toBe(
      true,
    )
    expect(x.io.read.mock.calls.length).toBeLessThan(60)
    await f.flush()
    expect(x.objects.get('tip.json')).toBeTruthy()
    expect(x.objects.get('tip.json')).not.toBe(tip)
  }
})

it('正常在途寫入不被並發只讀查詢搶走版本，未決時不得確認空閒', async () => {
  const x = fixture()
  await x.open().initialize([])
  const orig = x.io.create.getMockImplementation()!
  let seen = 0
  x.io.create.mockImplementation(async (k, v) => {
    const created = await orig(k, v)
    if (k.startsWith('body/')) {
      seen++
      const before = x.io.create.mock.calls.length
      expect((await x.call('list', {}, 'visitor')).ok).toBe(true)
      expect(await x.open().idle(t + 31, t)).toBeNull()
      expect(x.io.create.mock.calls).toHaveLength(before)
    }
    return created
  })
  expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
  expect(seen).toBe(1)
})
it('缺少有效索引關聯或時間被改動的工作不得遷入', async () => {
  const x = fixture()
  await x.open().initialize([])
  await x.call('subscribeBatch', sub)
  for (const kind of ['owners', 'jobs']) {
    const rows = await x.open().exportRows()
    const item = rows.find(([k]: [string]) => k.startsWith(kind + '/'))[1]
    if (kind === 'owners') item.active = []
    else item.nextRunAt = t + 9000
    await expect(fixture().open().initialize(rows)).rejects.toThrow()
  }
})

it('同帳號另一場正文損壞時可列出、取消和發送健康場次，保留壞項', async () => {
  for (const cancel of [false, true]) {
    const x = fixture()
    await x.open().initialize([])
    const a = await x.call('subscribeBatch', sub)
    const good = a.data.subscription
    const before = await x.io.list()
    const { forecastMajorEvents } =
      await import('../../miniprogram/subpkg-trade/domain/major-event-forecast')
    const next = forecastMajorEvents(reference, { nowUnixSeconds: t + 60, horizonHours: 168 })[0]!
    const second = await x.call('subscribeBatch', {
      ...sub,
      requestId: 'second',
      occurrence: {
        zoneId: next.zoneId,
        eventTypeId: next.eventTypeId,
        triggerAtUnixSeconds: next.triggerAtUnixSeconds,
      },
    })
    expect(second.ok).toBe(true)
    const name = (await x.io.list()).find((k) => !before.includes(k))!
    const saved = x.objects.get(name)!
    x.objects.set(name, 'damaged')
    expect((await x.call('list', { key: good.key })).data.subscriptions).toHaveLength(1)
    const list = await x.call('list', { coverage: true })
    expect(list.data.subscriptions).toHaveLength(1)
    expect(list.data.coverage.available).toBe(false)
    if (cancel)
      expect(
        (
          await x.call('cancel', {
            key: good.key,
            expectedVersion: good.version,
            requestId: 'stop',
          })
        ).ok,
      ).toBe(true)
    await x.run(t - 10800 + 1)
    expect(x.send).toHaveBeenCalledTimes(cancel ? 0 : 1)
    x.objects.set(name, saved)
    expect((await x.call('list')).data.subscriptions).toHaveLength(2)
  }
})
it('一份失效正文不得阻止清理其餘帳號，也不得刪掉損壞檔案', async () => {
  const x = fixture()
  await x.open().initialize([])
  for (const u of ['first', 'second']) {
    const s = (await x.call('subscribeBatch', sub, u)).data.subscription
    await x.call('cancel', { key: s.key, expectedVersion: s.version, requestId: 'stop' }, u)
  }
  await x.open().maintain(true)
  const file = (await x.io.list())[0]!
  x.objects.set(file, 'damaged')
  x.set(t + 31 * 86400)
  expect((await x.open().maintain(true)).deleted).toBe(1)
  expect(await x.io.list()).toEqual([file])
})
it('模擬微信請求在途時拒絕匯出凍結回滾快照', async () => {
  const x = fixture()
  await x.open().initialize([])
  await x.call('subscribeBatch', sub)
  let refused = false
  x.send.mockImplementationOnce(async () => {
    try {
      await x.open().exportRows()
    } catch {
      refused = true
    }
    return { errCode: 0 }
  })
  await x.run(t - 10800 + 1)
  expect(refused).toBe(true)
})

it('離線讀取凍結副本時缺提示、半寫狀態不改來源，缺提交不得倒退', async () => {
  const { transfer } = await import('../../tools/reminder-file-transfer')
  const fs = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const dir = fs.mkdtempSync(join((await import('node:os')).tmpdir(), 'reminder-recovery-'))
  try {
    const scope = join(dir, 'major-reminder-private', 'v1', options.namespace)
    const x = fixture()
    await x.open().initialize([])
    expect((await x.call('subscribeBatch', sub)).ok).toBe(true)
    const original = x.io.create.getMockImplementation()!
    x.io.create.mockImplementation(async (k, v) => {
      if (k.startsWith('body/')) throw Error('cut')
      return original(k, v)
    })
    const s = (await x.call('list')).data.subscriptions[0]
    expect(
      (await x.call('cancel', { key: s.key, requestId: 'stop', expectedVersion: s.version })).ok,
    ).toBe(false)
    for (const [name, value] of x.objects) {
      if (name === 'tip.json') continue
      const f = join(scope, name)
      fs.mkdirSync(dirname(f), { recursive: true })
      fs.writeFileSync(f, value)
    }
    const output = join(dir, 'restored.json')
    await expect(transfer('export', dir, output, options)).rejects.toThrow()
    await expect(
      transfer('export', dir, output, { ...options, frozenRevision: 2 }),
    ).rejects.toThrow()
    await transfer('export', dir, output, { ...options, frozenRevision: 1 })
    expect(
      JSON.parse(fs.readFileSync(output, 'utf8')).collections.major_reminder_jobs.every(
        (v: { status: string }) => v.status === 'pending',
      ),
    ).toBe(true)
    expect(fs.existsSync(join(scope, 'tip.json'))).toBe(false)
    expect(fs.existsSync(join(scope, 'rev/2.json'))).toBe(false)
    fs.unlinkSync(join(scope, 'rev/1.json'))
    await expect(transfer('export', dir, join(dir, 'incomplete.json'), options)).rejects.toThrow()
    expect(fs.existsSync(join(dir, 'incomplete.json'))).toBe(false)
    fs.unlinkSync(join(scope, 'watch/2.json'))
    await expect(transfer('export', dir, join(dir, 'truncated.json'), options)).rejects.toThrow()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
it('凍結匯入不依賴訂閱檔列舉順序，同刻工作先處理原先登記者', async () => {
  const x = fixture(),
    at = 1798419660
  await x.open().initialize([])
  for (const [i, [zoneId, eventTypeId]] of [
    ['zone_41', 'pop7'],
    ['zone_21', 'pop5'],
  ].entries()) {
    x.set(at - 12000 + i * 7)
    const form = {
      ...sub,
      occurrence: { zoneId, eventTypeId, triggerAtUnixSeconds: at },
      requestId: 'r' + i,
    }
    expect((await x.call('subscribeBatch', form)).ok).toBe(true)
  }
  const y = fixture()
  await y.open().initialize((await x.open().exportRows()).reverse())
  const jobs = await y
    .open()
    .repo()
    .scan('jobs', { status: 'pending', nextRunAt: { lte: at - 10800 } }, 'nextRunAt', 2)
  expect(jobs.map((j: { occurrence: { zoneId: string } }) => j.occurrence.zoneId)).toEqual([
    'zone_41',
    'zone_21',
  ])
})

it('合法舊槽沒有模板編號時仍可依工作原模板還原，明確衝突才拒絕', async () => {
  const x = fixture()
  await x.open().initialize([])
  const { sessionId } = (await x.call('prepare', { requestId: 'legacy', occurrence })).data
  expect(
    (await x.call('authorize', { sessionId, leadSeconds: 10800, requestId: 'confirm' })).ok,
  ).toBe(true)
  expect((await x.call('completeAd', { sessionId, requestId: 'done' })).ok).toBe(true)
  const rows = await x.open().exportRows()
  const old = rows.find(([p]: [string]) => p.startsWith('subscriptions/'))[1].slots[0]
  delete old.templateId
  const y = fixture()
  await y.open().initialize(rows)
  await y.run(t - 10800 + 1)
  expect(y.send).toHaveBeenCalledTimes(1)
  old.templateId = 'invalid'
  await expect(fixture().open().initialize(rows)).rejects.toThrow()
})

it('開場後索引移至近期的待掃舊工作可以還原，未開場不得藏在近期', async () => {
  const x = fixture()
  await x.open().initialize([])
  await x.call('subscribeBatch', sub)
  const rows = await x.open().exportRows()
  const index = rows.find(([k]: [string]) => k.startsWith('owners/'))[1]
  index.recent = index.active
  index.active = []
  const y = fixture()
  await expect(y.open().initialize(rows)).rejects.toThrow()
  y.set(t + 60)
  await y.open().initialize(rows)
  expect((await y.open().exportRows()).length).toBe(rows.length)
  await y.run(t + 60)
  expect(y.send).not.toHaveBeenCalled()
})
