import { it, expect, vi, beforeAll, afterEach } from 'vitest'

const id = '1796885370428028800'
const title = '臨時維護'
const article = {
  id,
  title,
  publishedAt: Date.UTC(2026, 11, 18),
  body: [{ type: 'text', text: '已確認的正文' }],
}
const status = { templateId: 'fixture-template-00000001', state: 'idle', revision: 1 }
type Definition = {
  data: Record<string, unknown>
  onShow(): void
  onLoad?(query: Record<string, string>): void
  onHide?(): void
  onUnload(): void
  onOpen(e: unknown): void
  onShareAppMessage(): unknown
  onPullDownRefresh(): Promise<void>
  onReminderTap(): Promise<void>
  onLoadMore(): void
  loadList(keyword: string, append?: boolean): Promise<void>
  setData(patch: Record<string, unknown>, done?: () => void): void
}
let list: Definition, detail: Definition
beforeAll(async () => {
  let definition!: Definition
  vi.stubGlobal('Page', (d: Definition) => {
    definition = d
  })
  await import('../../miniprogram/subpkg-game-announcements/pages/list/index')
  list = definition
  await import('../../miniprogram/subpkg-game-announcements/pages/detail/index')
  detail = definition
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const tick = async () => {
  await vi.advanceTimersByTimeAsync(1)
}
const at = (clock: string) => Date.parse('2026-12-20T' + clock + '+08:00')
function mount(definition: Definition, query: Record<string, string> = {}) {
  const page: Definition = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, done) {
      Object.assign(this.data, patch)
      done?.()
    },
  }
  page.onLoad?.(query)
  page.onShow()
  return page
}
function fixture(storage = new Map<string, unknown>()) {
  vi.useFakeTimers()
  vi.setSystemTime(at('09:20:00'))
  const calls: string[] = []
  let offline = false
  const hide: Array<() => void> = []
  const show: Array<() => void> = []
  const cloud = vi.fn(async (data: Record<string, unknown>): Promise<unknown> => {
    if (offline) throw new Error('offline')
    if (data.action === 'status') return status
    if (data.action === 'list')
      return { items: [{ title, id, publishedAt: article.publishedAt }], nextCursor: null }
    if (data.action === 'detail') return article
    throw Error('不應修改資料')
  })
  vi.stubGlobal('wx', {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    onAppHide: (fn: () => void) => hide.push(fn),
    onAppShow: (fn: () => void) => show.push(fn),
    getStorageSync: (k: string) => structuredClone(storage.get(k)),
    setStorageSync: (k: string, v: unknown) => storage.set(k, structuredClone(v)),
    removeStorageSync: (k: string) => storage.delete(k),
    getStorageInfoSync: () => ({ keys: [...storage.keys()], currentSize: 100, limitSize: 10240 }),
    getNetworkType: ({ success }: { success: (o: unknown) => void }) =>
      success({ networkType: offline ? 'none' : 'wifi' }),
    showShareMenu: vi.fn(),
    hideShareMenu: vi.fn(),
    navigateTo: vi.fn(),
    stopPullDownRefresh: vi.fn(),
    cloud: {
      init: vi.fn(),
      callFunction: async ({ data }: { data: Record<string, unknown> }) => {
        calls.push(String(data.action))
        return { result: { ok: true, data: await cloud(data) } }
      },
    },
  })
  return {
    calls,
    cloud,
    storage,
    setOffline: (v: boolean) => {
      offline = v
    },
    resume: () => {
      hide.forEach((f) => f())
      show.forEach((f) => f())
    },
  }
}
async function readFrom(page: Definition) {
  page.onOpen({ currentTarget: { dataset: { id } } })
  page.onHide?.()
  const child = mount(detail, { id })
  await tick()
  return child
}
it('同次瀏覽列表、正文、返回、重看，只讀列表和正文各一次，訂閱只核對一次', async () => {
  const { calls } = fixture()
  const page = mount(list)
  await tick()
  expect(page.data.items).toHaveLength(1)
  const first = await readFrom(page)
  expect(first.data.title).toBe(title)
  first.onUnload()
  page.onShow()
  await tick()
  const second = await readFrom(page)
  expect(second.data.title).toBe(title)
  second.onUnload()
  page.onUnload()
  expect(calls.sort()).toEqual(['detail', 'list', 'status'])
})

it('重新啟動只核對私人訂閱，已存列表和普通正文仍可用，通知直達另查正文', async () => {
  const a = fixture()
  const page = mount(list)
  await tick()
  const child = await readFrom(page)
  child.onUnload()
  page.onUnload()
  const b = fixture(a.storage)
  vi.setSystemTime(at('09:21:00'))
  const again = mount(list)
  await tick()
  const saved = await readFrom(again)
  expect(saved.data.title).toBe(title)
  expect(b.calls).toEqual(['status'])
  saved.onUnload()
  again.onUnload()
  const direct = mount(detail, { id })
  await tick()
  expect(b.calls.filter((n) => n === 'detail')).toHaveLength(1)
  expect(direct.data.title).toBe(title)
  direct.onUnload()
})
it('拒絕雲端回傳與請求不同 ID 的正文且不准分享', async () => {
  const { cloud } = fixture()
  cloud.mockImplementation(async (data) =>
    data.action === 'detail' ? { ...article, id: '1796885370428028888' } : status,
  )
  const p = mount(detail, { id })
  await tick()
  expect(p.data.title).toBe('')
  expect(p.onShareAppMessage()).toBeUndefined()
  p.onUnload()
})

it('公告過期後離線顯示上次時間和已讀正文，禁分享，7 日後不再展示', async () => {
  const a = fixture()
  const page = mount(list)
  await tick()
  ;(await readFrom(page)).onUnload()
  page.onUnload()
  const b = fixture(a.storage)
  b.setOffline(true)
  vi.setSystemTime(at('12:30:00'))
  const list2 = mount(list)
  await tick()
  expect(list2.data.items).toHaveLength(1)
  expect(list2.data.noticeHint).toContain('上次更新')
  const cached = await readFrom(list2)
  expect(cached.data.title).toBe(title)
  expect(cached.onShareAppMessage()).toBeUndefined()
  cached.onUnload()
  list2.onUnload()
  vi.setSystemTime(at('12:30:00') + 7 * 86400_000)
  const old = mount(list)
  await tick()
  expect(old.data.items).toEqual([])
  old.onUnload()
})
it('強刷取得新標題後，即使同一輪也要重讀正文', async () => {
  const { calls, cloud } = fixture()
  const page = mount(list)
  await tick()
  ;(await readFrom(page)).onUnload()
  page.onShow()
  await tick()
  cloud.mockImplementation(async (data: Record<string, unknown>) =>
    data.action === 'status'
      ? status
      : data.action === 'list'
        ? { items: [{ ...article, title: '新標題' }], nextCursor: null }
        : { ...article, title: '新標題' },
  )
  await page.onPullDownRefresh()
  const child = await readFrom(page)
  expect(child.data.title).toBe('新標題')
  expect(calls.filter((c) => c === 'detail')).toHaveLength(2)
  child.onUnload()
  page.onUnload()
})
it('09:58 讀過，10:01 進入短暫複查，10:05 仍在頁面才補驗一次', async () => {
  const { calls } = fixture()
  vi.setSystemTime(at('09:58:00'))
  const page = mount(list)
  await tick()
  page.onHide?.()
  vi.setSystemTime(at('10:01:00'))
  page.onShow()
  await tick()
  expect(calls.filter((c) => c === 'list')).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(4 * 60_000)
  expect(calls.filter((c) => c === 'list')).toHaveLength(3)
  page.onUnload()
})
it('跨整點翻頁不能延長首頁，舊搜尋不能冒充新搜尋，過期正文不能分享', async () => {
  const { calls, cloud } = fixture()
  vi.setSystemTime(at('09:59:20'))
  cloud.mockImplementation(async (data) => {
    if (data.action === 'status') return status
    if (data.action === 'detail') return article
    if (data.cursor) return { items: [{ ...article, id: '1796885370428028889' }], nextCursor: null }
    return { items: [article], nextCursor: { id, publishedAt: article.publishedAt } }
  })
  const page = mount(list)
  await tick()
  vi.advanceTimersByTime(20000)
  page.onLoadMore()
  await tick()
  expect(page.data.items).toHaveLength(2)
  const child = await readFrom(page)
  vi.advanceTimersByTime(26000)
  expect(child.onShareAppMessage()).toBeUndefined()
  child.onUnload()
  page.onShow()
  await tick()
  expect(page.data.items).toHaveLength(1)
  expect(calls.filter((c) => c === 'list')).toHaveLength(3)
  page.onUnload()
})
it('超出可用空間仍能讀文章，不佔用私人待辦或把搜尋詞寫進本機', async () => {
  const { storage } = fixture()
  storage.set('fleet-ownership-v1', '不可動')
  wx.getStorageInfoSync = () => ({ keys: [...storage.keys()], currentSize: 9999, limitSize: 10240 })
  const page = mount(list)
  await tick()
  await page.loadList('搜尋字')
  const child = await readFrom(page)
  expect(child.data.title).toBe(title)
  expect([...storage.entries()]).toEqual([['fleet-ownership-v1', '不可動']])
  child.onUnload()
  page.onUnload()
})
it('同頁下拉刷新不能被較慢的舊讀取覆蓋，重新進入看到的也是最新值', async () => {
  const { cloud } = fixture()
  let reply!: (v: unknown) => void
  let first = true
  cloud.mockImplementation(async (data) => {
    if (data.action === 'status') return status
    if (first) {
      first = false
      return new Promise((r) => {
        reply = r
      })
    }
    return { items: [{ ...article, title: '最新版' }], nextCursor: null }
  })
  const page = mount(list)
  await tick()
  await page.onPullDownRefresh()
  reply({ items: [article], nextCursor: null })
  await tick()
  expect(page.data.items).toMatchObject([{ title: '最新版' }])
  page.onUnload()
  const next = mount(list)
  await tick()
  expect(next.data.items).toMatchObject([{ title: '最新版' }])
  next.onUnload()
})

it('撤稿後舊頁立刻收起海報、正文和分享，離線直達也不能回退舊文章', async () => {
  const { storage } = fixture()
  const page = mount(list)
  await tick()
  const child = await readFrom(page)
  expect(child.onShareAppMessage()).toBeDefined()
  child.setData({ shareStatus: 'ready', shareImagePath: 'stale' })
  wx.cloud.callFunction = vi.fn(async () => ({
    result: { ok: false, code: 'NOT_FOUND' },
  })) as unknown as typeof wx.cloud.callFunction
  await child.onPullDownRefresh()
  expect(child.onShareAppMessage()).toBeUndefined()
  expect(child.data.shareStatus).toBe('idle')
  expect(child.data.title).toBe('')
  expect([...storage.values()].join('')).not.toContain('已確認的正文')
  page.onShow()
  await tick()
  expect(page.data.items).toHaveLength(0)
  child.onUnload()
  page.onUnload()
})
it('離線分享直達不拿手機舊正文當成可被轉發的公告', async () => {
  const a = fixture()
  const p = mount(list)
  await tick()
  ;(await readFrom(p)).onUnload()
  p.onUnload()
  a.setOffline(true)
  const direct = mount(detail, { id })
  await tick()
  expect(direct.data.title).toBe('')
  expect(direct.onShareAppMessage()).toBeUndefined()
  direct.onUnload()
})
it('網路變更後立即停用已開啟的分享，回到頁面後再次確認', async () => {
  fixture()
  let changed!: (state: { isConnected: boolean }) => void
  wx.onNetworkStatusChange = vi.fn((fn) => {
    changed = fn
  })
  wx.offNetworkStatusChange = vi.fn()
  const child = mount(detail, { id })
  await tick()
  child.setData({ shareStatus: 'ready' })
  expect(child.onShareAppMessage()).toBeDefined()
  changed({ isConnected: false })
  expect(child.onShareAppMessage()).toBeUndefined()
  expect(child.data.shareStatus).toBe('idle')
  child.onUnload()
  expect(wx.offNetworkStatusChange).toHaveBeenCalled()
})
it('已查到的開關不跨前台，發送中也不共用舊值，投遞期每次顯示要核對', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  p.onShow()
  await tick()
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(1)
  f.resume()
  p.onShow()
  await tick()
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(2)
  vi.setSystemTime(at('10:02:00'))
  p.onShow()
  await tick()
  p.onShow()
  await tick()
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(4)
  p.onUnload()
})
it('公告送出中不鎖死按鈕，過了租約自動確認一次，隱藏後取消計時', async () => {
  const f = fixture()
  let state = 'sending'
  f.cloud.mockImplementation(async (data) =>
    data.action === 'status' ? { ...status, state } : { items: [], nextCursor: null },
  )
  const p = mount(list)
  await tick()
  expect(p.data.reminder).toMatchObject({ state: 'sending' })
  state = 'sent'
  await vi.advanceTimersByTimeAsync(121000)
  expect(p.data.reminder).toMatchObject({ state: 'sent' })
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(2)
  p.onUnload()
})

it('服務拒絕後不再用上一份文章或列表，重新核實之前不能離線取回', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  const child = await readFrom(p)
  const call = wx.cloud.callFunction
  wx.cloud.callFunction = vi.fn(async () => ({
    result: { ok: false, code: 'FORBIDDEN' },
  })) as unknown as typeof wx.cloud.callFunction
  await p.onPullDownRefresh()
  wx.cloud.callFunction = call
  f.setOffline(true)
  expect(child.onShareAppMessage()).toBeUndefined()
  expect(child.data.title).toBe('')
  expect([...f.storage.values()].join('')).not.toContain('已確認的正文')
  child.onUnload()
  p.onUnload()
})
it('同頁強刷被確認為離線時保留已開啟的正文，但不提供分享', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  const child = await readFrom(p)
  f.setOffline(true)
  await child.onPullDownRefresh()
  expect(child.data.title).toBe(title)
  expect(child.data.noticeHint).toContain('上次更新')
  expect(child.onShareAppMessage()).toBeUndefined()
  child.onUnload()
  p.onUnload()
})
it('不同搜尋保存於記憶體，不因換關鍵字而混用或寫入磁碟', async () => {
  const f = fixture()
  const page = mount(list)
  await tick()
  await page.loadList('罕見查詢甲')
  await page.loadList('罕見查詢乙')
  await page.loadList('罕見查詢甲')
  expect(f.calls.filter((x) => x === 'list')).toHaveLength(3)
  expect([...f.storage].flat().join('')).not.toContain('罕見查詢')
  page.onUnload()
})
it('快取中同長度的外站圖片和未允許標籤都要再次校驗', async () => {
  const a = fixture()
  a.cloud.mockImplementation(async (data) =>
    data.action === 'detail'
      ? {
          ...article,
          body: [
            {
              name: 'img',
              attrs: { src: 'https://static-bbs.line.games/floor/bbs/article/20261210/q.png' },
            },
          ],
        }
      : data.action === 'status'
        ? status
        : { items: [article], nextCursor: null },
  )
  const p = mount(list)
  await tick()
  const first = await readFrom(p)
  expect(first.data.blocks).toHaveLength(1)
  first.onUnload()
  p.onUnload()
  for (const [k, value] of a.storage)
    if (typeof value === 'string' && value.includes('static-bbs'))
      a.storage.set(k, value.replace('static-bbs', 'forged-bbs'))
  const b = fixture(a.storage)
  vi.setSystemTime(at('09:21:00'))
  const again = mount(list)
  await tick()
  const cached = await readFrom(again)
  expect(JSON.stringify(cached.data.blocks)).not.toContain('forged-bbs')
  expect(b.calls).toEqual(['status'])
  cached.onUnload()
  again.onUnload()
})

it('確認狀態暫時失敗時，已知的 pending 不能當成已核對的開關或變成離線無法重試', async () => {
  const f = fixture()
  let ok = true
  f.cloud.mockImplementation(async (data) => {
    if (data.action !== 'status') return { items: [article], nextCursor: null }
    if (!ok) throw Error('暫時失敗')
    return { ...status, state: 'pending' }
  })
  const p = mount(list)
  await tick()
  expect(p.data.reminder).toMatchObject({ state: 'pending' })
  ok = false
  await p.onPullDownRefresh()
  expect(p.data.reminderFailed).toBe(true)
  expect(p.data.items).toHaveLength(1)
  ok = true
  await p.onReminderTap()
  expect(f.calls).not.toContain('cancel')
  expect(p.data.reminderFailed).toBe(false)
  expect(p.data.reminder).toMatchObject({ state: 'pending' })
  p.onUnload()
})
it('不把離線時的空搜尋副本冒充本次全站搜尋無結果', async () => {
  const f = fixture()
  f.cloud.mockImplementation(async (data) =>
    data.action === 'status' ? status : { items: [], nextCursor: null },
  )
  const page = mount(list)
  await tick()
  await page.loadList('曾經沒找到')
  f.setOffline(true)
  await page.loadList('曾經沒找到')
  expect(page.data.error).toContain('連線')
  page.onUnload()
})
it('上一個雙數小時發出的讀取遲到，不准獲得下一輪的三十秒豁免', async () => {
  const f = fixture()
  vi.setSystemTime(at('09:59:59'))
  let reply!: (v: unknown) => void
  f.cloud.mockImplementationOnce(
    () =>
      new Promise((r) => {
        reply = r
      }),
  )
  const p = mount(list)
  await tick()
  vi.setSystemTime(at('10:06:01'))
  reply({ ...status, state: 'pending' })
  await tick()
  p.onShow()
  await tick()
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(2)
  p.onUnload()
})

it.each([
  ['版本相同', 'a', 'a', 1],
  ['同 ID 同標題改正文', 'a', 'b', 2],
  ['使用新雲讀取歷史記錄', '', '', 2],
  ['新端配合舊雲', 'a', '', 2],
  ['記錄舊版不含指紋', '', 'a', 2],
  ['無效的短版號', '?', '?', 2],
] as const)('%s，跨採集時段只沿用可由新清單證實的內容', async (_, before, after, expected) => {
  const f = fixture()
  let changed = false
  const revision = (s: string) => (s === '?' ? '?' : s.repeat(64))
  f.cloud.mockImplementation(async (data) => {
    const current = changed ? after : before
    const summary = {
      id,
      title,
      publishedAt: article.publishedAt,
      ...(current ? { contentRevision: revision(current) } : {}),
    }
    if (data.action === 'status') return status
    if (data.action === 'list') return { items: [summary], nextCursor: null }
    return {
      ...summary,
      body: [{ type: 'text', text: changed && before !== after ? '重新載入正文' : '初次正文' }],
    }
  })
  const p = mount(list)
  await tick()
  ;(await readFrom(p)).onUnload()
  changed = true
  vi.setSystemTime(at('10:06:00'))
  p.onShow()
  await tick()
  const later = await readFrom(p)
  expect(f.calls.filter((x) => x === 'detail')).toHaveLength(expected)
  expect(f.calls.filter((x) => x === 'list')).toHaveLength(2)
  expect(JSON.stringify(later.data.blocks)).toContain(
    before === after ? '初次正文' : '重新載入正文',
  )
  later.onUnload()
  p.onUnload()
})
it('同一輪下拉刷新發現可靠內容版號不同，立刻收起舊正文、分享及碼', async () => {
  const f = fixture()
  let rev = 'a'
  f.cloud.mockImplementation(async (data) => {
    const info = { ...article, contentRevision: rev.repeat(64) }
    return data.action === 'list'
      ? { items: [info], nextCursor: null }
      : data.action === 'detail'
        ? info
        : status
  })
  const p = mount(list)
  await tick()
  const first = await readFrom(p)
  expect(first.onShareAppMessage()).toBeDefined()
  rev = 'b'
  await p.onPullDownRefresh()
  expect(first.onShareAppMessage()).toBeUndefined()
  expect(first.data.title).toBe('')
  first.onUnload()
  const second = await readFrom(p)
  expect(f.calls.filter((x) => x === 'detail')).toHaveLength(2)
  second.onUnload()
  p.onUnload()
})

const switchNewsStorage = () => {
  const storage = new Map<string, unknown>()
  Object.assign(wx, {
    getStorageSync: (key: string) => storage.get(key),
    setStorageSync: (key: string, value: unknown) => storage.set(key, value),
    removeStorageSync: (key: string) => storage.delete(key),
    getStorageInfoSync: () => ({ keys: [...storage.keys()], currentSize: 0, limitSize: 10000 }),
  })
  return storage
}
it('首開正文尚未完成就換區，回到同一個頁面時立刻載入新區且忽略舊回包', async () => {
  fixture()
  let release!: () => void
  let started = 0
  const old = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = wx.cloud.callFunction
  Object.assign(wx.cloud, {
    callFunction: async (opts: { data: { action: string } }) => {
      if (opts.data.action !== 'detail') return original(opts as never)
      const round = ++started
      if (round === 1) await old
      return {
        result: { ok: true, data: { ...article, title: round === 1 ? '舊公告' : '新公告' } },
      }
    },
  })
  const page = mount(detail, { id })
  await tick()
  expect(started).toBe(1)
  page.onHide?.()
  switchNewsStorage()
  page.onShow()
  await tick()
  try {
    expect(started).toBe(2)
    expect(page.data.title).toBe('新公告')
  } finally {
    release()
    await tick()
  }
  expect(page.data.title).toBe('新公告')
  expect(page.data.error).toBe('')
  page.onUnload()
})
it.each(['等畫布', '等制碼'])(
  '%s 時切換資料區，舊頁面不可在新區制碼或清除新區快取',
  async (kind) => {
    fixture()
    const first = mount(detail, { id }) as Definition & { createPoster(): Promise<void> }
    await tick()
    first.setData({ shareStatus: 'options' })
    const canvas = {
      getContext: () => ({}),
      createImage: () => ({
        set src(_: string) {
          ;(this as unknown as { onerror: () => void }).onerror()
        },
      }),
    }
    let resolveCanvas!: () => void, release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const query = {
      select: () => query,
      node: () => query,
      exec: (cb: (list: unknown[]) => void) => {
        resolveCanvas = () => cb([{ node: canvas }])
        if (kind === '等制碼') resolveCanvas()
      },
    }
    Object.assign(first, { createSelectorQuery: () => query })
    const call = wx.cloud.callFunction
    let codes = 0
    Object.assign(wx.cloud, {
      callFunction: async (opts: { data: { action: string } }) => {
        if (opts.data.action !== 'shareCode') return call(opts as never)
        codes++
        await pending
        return { result: { ok: false, code: 'FORBIDDEN' } }
      },
    })
    const job = first.createPoster()
    await tick()
    const expected = kind === '等畫布' ? 0 : 1
    expect(codes).toBe(expected)
    first.onHide?.()
    const storage = switchNewsStorage()
    const second = mount(detail, { id })
    await tick()
    const page = mount(list)
    await tick()
    expect(second.data.title).toBe(title)
    const before = [...storage.entries()]
    expect(before.length).toBeGreaterThan(1)
    if (kind === '等畫布') resolveCanvas()
    release()
    await tick()
    await job
    expect(codes).toBe(expected)
    expect(second.data.title).toBe(title)
    expect([...storage.entries()]).toEqual(before)
    first.onUnload()
    second.onUnload()
    page.onUnload()
  },
)

it('製作分享圖前必須再次確認可見，不能讓讀取後撤回的文章用無碼圖降級', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  const child = await readFrom(p)
  child.setData({ shareStatus: 'options' })
  const buildCanvas = vi.fn()
  Object.assign(child, { createSelectorQuery: buildCanvas })
  wx.cloud.callFunction = vi.fn(async () => ({
    result: { ok: false, code: 'NOT_FOUND' },
  })) as unknown as typeof wx.cloud.callFunction
  await (child as Definition & { createPoster(): Promise<void> }).createPoster()
  expect(buildCanvas).not.toHaveBeenCalled()
  expect(child.data.title).toBe('')
  expect(child.data.shareStatus).toBe('idle')
  expect(child.onShareAppMessage()).toBeUndefined()
  expect([...f.storage.values()].join('')).not.toContain('已確認的正文')
  child.onUnload()
  p.onUnload()
})
it('生成公告碼時才收到拒絕也要收起舊正文和分享圖', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  const child = await readFrom(p)
  child.setData({ shareStatus: 'options' })
  const canvas = {
    getContext: () => ({}),
    createImage: () => ({
      set src(_: string) {
        ;(this as unknown as { onerror: () => void }).onerror()
      },
    }),
  }
  const query = {
    select: () => query,
    node: () => query,
    exec: (cb: (a: unknown[]) => void) => cb([{ node: canvas }]),
  }
  Object.assign(child, { createSelectorQuery: () => query })
  const original = wx.cloud.callFunction
  wx.cloud.callFunction = vi.fn(async (opts: { data: { action: string } }) =>
    opts.data.action === 'shareCode'
      ? { result: { ok: false, code: 'FORBIDDEN' } }
      : original(opts as never),
  ) as unknown as typeof wx.cloud.callFunction
  await (child as Definition & { createPoster(): Promise<void> }).createPoster()
  expect(child.data.title).toBe('')
  expect(child.data.shareStatus).toBe('idle')
  expect(child.onShareAppMessage()).toBeUndefined()
  expect([...f.storage.values()].join('')).not.toContain('已確認的正文')
  child.onUnload()
  p.onUnload()
})

it('離開詳情時網路中斷，返回尚在有效期的正文仍要禁分享，判斷網路不多下載正文', async () => {
  const f = fixture()
  const p = mount(list)
  await tick()
  const d = await readFrom(p)
  expect(d.onShareAppMessage()).toBeDefined()
  d.onHide?.()
  f.setOffline(true)
  d.onShow()
  await tick()
  expect(d.onShareAppMessage()).toBeUndefined()
  expect(d.data.noticeHint).toContain('離線閱讀')
  expect(f.calls.filter((x) => x === 'detail')).toHaveLength(1)
  d.onUnload()
  p.onUnload()
})
it('對跨過時間邊界的可見頁，確認舊文章過期後不允許匯出已生成的分享圖', async () => {
  const f = fixture()
  vi.setSystemTime(at('09:59:58'))
  const p = mount(list)
  await tick()
  const d = await readFrom(p)
  d.setData({ shareStatus: 'ready', shareImagePath: 'stale' })
  await vi.advanceTimersByTimeAsync(2100)
  expect(d.onShareAppMessage()).toBeUndefined()
  expect(d.data.shareStatus).toBe('idle')
  expect(f.calls.filter((x) => x === 'detail')).toHaveLength(1)
  d.onUnload()
  p.onUnload()
})

it.each(['關閉彈層', '卸載詳情', '制碼逾時'])(
  '%s 後制碼才回報撤稿，所有頁及磁碟仍須失效',
  async (kind) => {
    const f = fixture()
    const p = mount(list)
    await tick()
    const d = (await readFrom(p)) as Definition & {
      createPoster(): Promise<void>
      closeShare(): void
    }
    const canvas = {
      getContext: () => ({}),
      createImage: () => ({
        set src(_: string) {
          ;(this as unknown as { onerror: () => void }).onerror()
        },
      }),
    }
    const query = {
      select: () => query,
      node: () => query,
      exec: (cb: (a: unknown[]) => void) => cb([{ node: canvas }]),
    }
    Object.assign(d, { createSelectorQuery: () => query })
    d.setData({ shareStatus: 'options' })
    let reply!: (v: unknown) => void
    const call = wx.cloud.callFunction
    wx.cloud.callFunction = vi.fn(async (opts: { data: { action: string } }) =>
      opts.data.action === 'shareCode'
        ? new Promise((r) => {
            reply = r
          })
        : call(opts as never),
    ) as unknown as typeof wx.cloud.callFunction
    const job = d.createPoster()
    await tick()
    expect(reply).toBeDefined()
    if (kind === '卸載詳情') d.onUnload()
    else if (kind === '關閉彈層') d.closeShare()
    else await vi.advanceTimersByTimeAsync(4200)
    reply({ result: { ok: false, code: 'NOT_FOUND' } })
    await tick()
    await job
    if (kind !== '卸載詳情') {
      expect(d.onShareAppMessage()).toBeUndefined()
      expect(d.data.title).toBe('')
      d.onUnload()
    }
    expect([...f.storage.values()].join('')).not.toContain('已確認的正文')
    f.setOffline(true)
    p.onShow()
    await tick()
    expect(p.data.items).toHaveLength(0)
    p.onUnload()
  },
)
it.each([7 * 86400_000, -60_000])(
  '時鐘變動 %i 毫秒後離線重顯同一個列表，必須清除過期項目與游標',
  async (delta) => {
    const f = fixture()
    f.cloud.mockImplementation(async (data) =>
      data.action === 'status'
        ? status
        : { items: [article], nextCursor: { publishedAt: article.publishedAt, id } },
    )
    const p = mount(list)
    await tick()
    expect(p.data.items).toHaveLength(1)
    p.onHide?.()
    vi.setSystemTime(at('09:20:00') + delta)
    f.setOffline(true)
    f.cloud.mockRejectedValue(Error('已離線'))
    p.onShow()
    await tick()
    expect(p.data.items).toHaveLength(0)
    expect(p.data.cursor).toBeNull()
    expect(p.data.error).toContain('載入')
    p.onUnload()
  },
)

it.each(['無法取得目錄', '暫停公開落盤'])(
  '%s時直達收到 NOT_FOUND，下一次正常啟動仍不能恢復舊副本',
  async (mode) => {
    const first = fixture()
    const p = mount(list)
    await tick()
    ;(await readFrom(p)).onUnload()
    p.onUnload()
    const second = fixture(first.storage)
    const { localReadOptions } = await import('../../miniprogram/runtime/foreground')
    const original = localReadOptions.persistNews
    try {
      if (mode === '暫停公開落盤') Object.assign(localReadOptions, { persistNews: false })
      else
        wx.getStorageInfoSync = () => {
          throw Error('無法列舉')
        }
      wx.cloud.callFunction = vi.fn(async () => ({
        result: { ok: false, code: 'NOT_FOUND' },
      })) as unknown as typeof wx.cloud.callFunction
      const direct = mount(detail, { id })
      await tick()
      expect(direct.data.title).toBe('')
      direct.onUnload()
    } finally {
      Object.assign(localReadOptions, { persistNews: original })
    }
    const next = fixture(second.storage)
    next.setOffline(true)
    const again = mount(list)
    await tick()
    expect(again.data.items).toHaveLength(0)
    const d = await readFrom(again)
    expect(d.data.title).toBe('')
    expect(d.onShareAppMessage()).toBeUndefined()
    d.onUnload()
    again.onUnload()
  },
)
it('送出結果不明也要跳過狀態複用，不能把舊的未知當作可重新訂閱', async () => {
  const f = fixture()
  let state = 'unknown'
  f.cloud.mockImplementation(async (d) =>
    d.action === 'status' ? { ...status, state } : { items: [], nextCursor: null },
  )
  const p = mount(list)
  await tick()
  expect(p.data.reminder).toMatchObject({ state: 'unknown' })
  state = 'pending'
  vi.advanceTimersByTime(15000)
  p.onShow()
  await tick()
  expect(p.data.reminder).toMatchObject({ state: 'pending' })
  expect(f.calls.filter((x) => x === 'status')).toHaveLength(2)
  p.onUnload()
})
