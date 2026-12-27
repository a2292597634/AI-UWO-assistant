import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
const read = createRequire(import.meta.url)

it.each(['game-announcements', 'game-announcements-sync'])(
  '%s 靜態讀取必須使用已在新端核對的 PG SDK，不可沿用不支援下載的版本',
  (name) => {
    const dir = '../../cloudfunctions/' + name + '/'
    const lock = read(dir + 'package-lock.json')
    expect(read(dir + 'package.json').dependencies['wx-server-sdk']).toBe('5.0.1-beta.1')
    expect(lock.packages['node_modules/wx-server-sdk'].version).toBe('5.0.1-beta.1')
    expect(lock.packages['node_modules/@cloudbase/node-sdk'].version).toBe('4.2.0')
  },
)

import { vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const sync = '../../cloudfunctions/game-announcements-sync/'
const legacy = '../../cloudfunctions/game-announcements/'
it('雲端讀檔只取同環境 COS 的限定路徑、拒絕重新導向，不使用 PG 下載和不明身分', async () => {
  const { readObject } = read(sync + 'read-object.js')
  expect(readFileSync(read.resolve(sync + 'read-object.js'), 'utf8')).toBe(
    readFileSync(read.resolve(legacy + 'read-object.js'), 'utf8'),
  )
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response('{"schema":1}'))
  vi.stubGlobal('fetch', fetch)
  vi.stubEnv('TENCENTCLOUD_SECRETID', 'fixture-access')
  vi.stubEnv('TENCENTCLOUD_SECRETKEY', 'fixture-secret')
  vi.stubEnv('TENCENTCLOUD_SESSIONTOKEN', 'fixture-session')
  const key = 'announcements/v1/version.json'
  expect(await readObject(key)).toEqual({ schema: 1 })
  expect(fetch.mock.calls[0][0]).toBe(
    'https://7577-uwo-staging-d4guwh8hyd3932655-1540784995.cos.ap-shanghai.myqcloud.com/' + key,
  )
  expect(fetch.mock.calls[0][1]).toMatchObject({
    redirect: 'error',
    headers: {
      'x-cos-security-token': 'fixture-session',
      authorization: expect.stringContaining('q-sign-algorithm=sha1'),
    },
  })
  for (const path of [
    'announcements/v1/../officer',
    'announcement-private/state.json',
    'assets/1.png',
    'https://example.invalid/',
    'announcements/v1/version.json?x=1',
  ])
    await expect(readObject(path)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
  await readObject('announcement-private/state.json', true)
  vi.stubEnv('TENCENTCLOUD_SESSIONTOKEN', '')
  await expect(readObject(key)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('只有真正發布或處理待辦才領取互斥租約，重入、未知庫狀態和原先的過期寫入者不得持續寫', async () => {
  const { createStore } = read(sync + 'storage.js')
  const now = 1800000000000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  let data: { leaseUntil: number } | null = { leaseUntil: 0 }
  const update = vi.fn(async (limit: number, next: { data: { leaseUntil: number } }) => {
    if (!data || data.leaseUntil > limit) return { stats: { updated: 0 } }
    data = next.data
    return { stats: { updated: 1 } }
  })
  const db = {
    command: { lte: (n: number) => n },
    collection: (name: string) => {
      expect(name).toBe('game_announcement_publish_guard')
      return {
        where: (query: { _id: string; leaseUntil: number }) => {
          expect(query._id).toBe('writer')
          return {
            update: (next: { data: { leaseUntil: number } }) => update(query.leaseUntil, next),
          }
        },
      }
    },
  }
  const cloud = { database: vi.fn(() => db), downloadFile: vi.fn() }
  const one = createStore(cloud),
    two = createStore(cloud)
  expect(cloud.database).not.toHaveBeenCalled()
  await one.claim()
  await one.claim()
  expect(update).toHaveBeenCalledTimes(1)
  await expect(two.claim()).rejects.toBeDefined()
  clock.mockReturnValue(now + 180000)
  await expect(one.claim()).rejects.toBeDefined()
  await createStore(cloud).claim()
  data = null
  await expect(createStore(cloud).claim()).rejects.toBeDefined()
})
it('舊版查詢及正文服務不接受任意儲存檔名，不使用 PG 簽名下載', async () => {
  const file = read(legacy + 'static.js')
  const get = vi.fn(async (path: string) => {
    if (path === 'announcements/v1/version.json')
      return { schema: 1, current: 'e'.repeat(64), withdrawn: [] }
    return { version: 'e'.repeat(64), items: [] }
  })
  expect(await file.storageReader(get).list({ limit: 20 })).toEqual([])
  expect(get.mock.calls.map((c) => c[0])).toEqual([
    'announcements/v1/version.json',
    'announcements/v1/list-' + 'e'.repeat(64) + '.json',
  ])
})

it('既有只讀函數限新端，只提供可見的當期及備用檔，拒絕私有狀態、任意路徑及撤稿', async () => {
  const files = new Map<string, unknown>()
  const { seed } = read(sync + 'static.js')
  const id = '1796885370428028800'
  await seed(
    { put: async (name: string, data: unknown) => files.set(name, data) },
    [{ id, title: '維護', publishedAt: 1, body: [{ type: 'text', text: '公告' }] }],
    2,
  )
  const reader = read(legacy + 'static.js').createReader(async (path: string) =>
    structuredClone(files.get(path)),
  )
  const { createAnnouncementHandler } = read(legacy + 'service.js')
  const ctx = {
    APPID: 'wxd0bc7afdc9cd334a',
    OPENID: 'fixture',
    ENV: 'uwo-staging-d4guwh8hyd3932655',
    SOURCE: 'wx_client',
  }
  const run = createAnnouncementHandler(reader, () => ctx)
  const get = (file: string) => run({ action: 'snapshot', file })
  const head = (await get('version.json')).data
  expect(head.current).toMatch(/^[a-f0-9]{64}$/)
  const list = (await get('list-' + head.current + '.json')).data
  const body = 'articles/' + id + '-' + list.items[0].contentRevision + '.json'
  expect((await get(body)).data.title).toBe('維護')
  expect((await get('search-' + head.current + '.json')).data.items[0].text).toContain('維護')
  for (const file of [
    'private/state.json',
    '../announcement-private/state.json',
    'other',
    'search-' + 'a'.repeat(64) + '.json',
    body + '?x=y',
  ])
    expect((await get(file)).ok).toBe(false)
  files.set('version.json', { ...head, withdrawn: [id] })
  expect((await get(body)).ok).toBe(false)
  ctx.APPID = 'old'
  expect((await get('version.json')).code).toBe('FORBIDDEN')
})

it('讀取角色失效不得回退舊清單，制碼亦不得回覆一般無碼', async () => {
  const denied = Object.assign(Error('無法讀取'), { code: 'COS_DENIED' })
  const get = vi.fn(async () => {
    throw denied
  })
  const reader = read(legacy + 'static.js').createReader(get)
  const run = read(legacy + 'service.js').createService(reader)
  expect(await run({ action: 'snapshot', file: 'version.json' })).toMatchObject({
    code: 'FORBIDDEN',
  })
  expect(await run({ action: 'snapshot', file: 'list-' + 'f'.repeat(64) + '.json' })).toMatchObject(
    { code: 'FORBIDDEN' },
  )
  expect(get).toHaveBeenCalledTimes(2)
  expect(
    await run({ action: 'shareCode', target: 'announcement', id: '1796885370428028800' }),
  ).toMatchObject({ code: 'FORBIDDEN' })
})

it('第一時間發現已撤回的文章時不領取也不發送，即使指標仍含相同版本', async () => {
  const files = new Map<string, unknown>()
  const id = '1796885370428028800'
  await read(sync + 'static.js').seed(
    { put: async (name: string, data: unknown) => files.set(name, data) },
    [{ id, title: '示例', publishedAt: 1, body: [{ type: 'text', text: '公告' }] }],
    2,
  )
  const h = files.get('version.json') as { current: string; withdrawn: string[] }
  const list = files.get('list-' + h.current + '.json') as { items: object[] }
  vi.stubEnv('TENCENTCLOUD_SECRETID', 'fixture-access')
  vi.stubEnv('TENCENTCLOUD_SECRETKEY', 'fixture-secret')
  vi.stubEnv('TENCENTCLOUD_SESSIONTOKEN', 'fixture-session')
  vi.stubGlobal(
    'fetch',
    async (url: string) =>
      new Response(
        JSON.stringify(files.get(new URL(url).pathname.slice('/announcements/v1/'.length))),
      ),
  )
  const { visible } = read(sync + 'storage.js')
  expect(await visible(h.current, list.items, Infinity)).toBe(true)
  h.withdrawn.push(id)
  expect(await visible(h.current, list.items, Infinity)).toBe(false)
})
