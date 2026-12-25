import { describe, it, expect, vi, afterEach } from 'vitest'
import { createFleetConfigService } from '../../miniprogram/runtime/fleet-config-service'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'

const summary = {
  configId: 'one',
  name: '單船',
  scope: 'battle',
  version: 1,
  updatedAt: '2026-12-20T08:00:00Z',
  lastUsedAt: '2026-12-20T08:00:00Z',
}
const ok = (data: unknown) => ({ result: { ok: true, data } })
const record = {
  ...summary,
  normalizedName: '單船',
  createdAt: summary.updatedAt,
  schemaVersion: 1,
  fleetState: createFleetState(),
}
function setup() {
  vi.useFakeTimers()
  let hide = () => {},
    show = () => {}
  const call = vi.fn(async ({ data }: { data: Record<string, unknown> }): Promise<unknown> => {
    switch (data.action) {
      case 'authenticate':
        return ok({ authenticated: true })
      case 'listMyConfigs':
        return ok([{ ...summary, scope: data.scope }])
      case 'listUnclassifiedConfigs':
        return ok([{ ...summary, scope: 'unclassified', configId: 'old' }])
      case 'deleteConfig':
        return ok({ deleted: true })
      case 'loadConfig':
      case 'classifyConfig':
        return ok(record)
      default:
        throw Error('不應發出未列出的寫入')
    }
  })
  vi.stubGlobal('wx', {
    cloud: { callFunction: call, init: vi.fn() },
    onAppHide: (fn: () => void) => {
      hide = fn
    },
    onAppShow: (fn: () => void) => {
      show = fn
    },
  })
  const configs = createFleetConfigService()
  return {
    call,
    configs,
    resume() {
      hide()
      show()
    },
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
describe('私人配置只共用已核對的摘要', () => {
  it('換號後舊的清單、開啟及拒絕回包都不能影響新帳號的清單', async () => {
    const { configs, call } = setup()
    expect(configs.useVerifiedOwner('a')).toBe(true)
    let reply!: (value: unknown) => void
    const response = new Promise((resolve) => {
      reply = resolve
    })
    call
      .mockReturnValueOnce(response.then(() => ok([{ ...summary, scope: 'unclassified' }])))
      .mockReturnValueOnce(response.then(() => ok(record)))
      .mockReturnValueOnce(
        response.then(() => ({ result: { ok: false, code: 'forbidden', message: '拒絕' } })),
      )
    const read = configs.listUnclassifiedConfigs()
    const load = configs.loadConfig('battle', 'one')
    const before = configs.listMyConfigs('adventure')
    expect(configs.useVerifiedOwner('b')).toBe(true)
    const current = await configs.listMyConfigs('battle')
    reply(null)
    const replies = await Promise.allSettled([read, load, before])
    expect(replies.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(configs.useVerifiedOwner('b')).toBe(true)
    expect(await configs.listMyConfigs('battle')).toEqual(current)
    expect(call).toHaveBeenCalledTimes(4)
    expect(call.mock.calls.some(([{ data }]) => 'owner' in data || 'key' in data)).toBe(false)
  })

  it('手動登入的摘要沒有名單歸屬，首次自動登入不能直接沿用', async () => {
    const { configs, call } = setup()
    await configs.authenticate()
    await configs.listMyConfigs('battle')
    expect(configs.useVerifiedOwner('b')).toBe(true)
    await configs.listMyConfigs('battle')
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('同時打開合併讀取、分開類別、獨立複本，30 秒與前台為界', async () => {
    const { configs, call, resume } = setup()
    await configs.authenticate()
    const [first, second] = await Promise.all([
      configs.listMyConfigs('battle'),
      configs.listMyConfigs('battle'),
    ])
    expect(call).toHaveBeenCalledTimes(2)
    expect(first).toEqual(second)
    expect(first[0]).not.toBe(second[0])
    await configs.listMyConfigs('adventure')
    await configs.listUnclassifiedConfigs()
    await configs.listUnclassifiedConfigs()
    expect(call).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(29_999)
    await configs.listMyConfigs('battle')
    expect(call).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(1)
    await configs.listMyConfigs('battle')
    expect(call).toHaveBeenCalledTimes(5)
    resume()
    await configs.listMyConfigs('battle')
    expect(call).toHaveBeenCalledTimes(6)
  })
  it('重新開啟一定送達雲端，分類後兩種摘要同步失效，刪除後不再復用', async () => {
    const { configs, call } = setup()
    await configs.authenticate()
    await configs.listMyConfigs('battle')
    await configs.listUnclassifiedConfigs()
    await configs.classifyConfig('old', 1, 'battle')
    await configs.listMyConfigs('battle')
    await configs.listUnclassifiedConfigs()
    await configs.loadConfig('battle', 'one')
    await configs.loadConfig('battle', 'one')
    await configs.deleteConfig('battle', 'one', 1)
    await configs.listMyConfigs('battle')
    expect(call.mock.calls.map(([{ data }]) => data.action)).toEqual([
      'authenticate',
      'listMyConfigs',
      'listUnclassifiedConfigs',
      'classifyConfig',
      'listMyConfigs',
      'listUnclassifiedConfigs',
      'loadConfig',
      'loadConfig',
      'deleteConfig',
      'listMyConfigs',
    ])
  })
  it('刪除先完成，舊清單遲到不能復活資料或覆蓋頁面', async () => {
    const { configs, call } = setup()
    await configs.authenticate()
    let resolve!: (r: unknown) => void
    call.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      }),
    )
    const pending = configs.listMyConfigs('battle')
    await configs.deleteConfig('battle', 'one', 1)
    resolve(ok([summary]))
    await expect(pending).rejects.toThrow()
    call.mockResolvedValueOnce(ok([]))
    expect(await configs.listMyConfigs('battle')).toEqual([])
  })
  it('回前台後忽略舊身分回包，認證失敗後不再共用，錯誤不變成空清單', async () => {
    const { configs, call, resume } = setup()
    await configs.authenticate()
    await configs.listMyConfigs('battle')
    let resolve!: (r: unknown) => void
    call.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      }),
    )
    const p = configs.listUnclassifiedConfigs()
    resume()
    resolve(ok([]))
    await expect(p).rejects.toThrow()
    call.mockRejectedValueOnce(Error('斷線'))
    await expect(configs.authenticate()).rejects.toThrow()
    call.mockRejectedValueOnce(Error('斷線'))
    await expect(configs.listMyConfigs('battle')).rejects.toThrow()
    expect(await configs.listMyConfigs('battle')).toEqual([summary])
  })
  it('強制刷新即使在有效期內也重新讀取，伺服器衝突後也要重讀', async () => {
    const { configs, call } = setup()
    await configs.authenticate()
    await configs.listMyConfigs('battle')
    call.mockResolvedValueOnce(ok([]))
    expect(await configs.listMyConfigs('battle', true)).toEqual([])
    call.mockResolvedValueOnce({ result: { ok: false, code: 'conflict', message: '已改變' } })
    await expect(configs.deleteConfig('battle', 'one', 1)).rejects.toMatchObject({
      code: 'conflict',
    })
    expect(await configs.listMyConfigs('battle')).toEqual([summary])
  })
})

it.each(['unauthenticated', 'forbidden'])('收到 %s 時本前台所有分類摘要立即失效', async (code) => {
  const { configs, call } = setup()
  await configs.authenticate()
  await configs.listMyConfigs('battle')
  await configs.listUnclassifiedConfigs()
  call.mockResolvedValueOnce({ result: { ok: false, code, message: '拒絕' } })
  await expect(configs.listMyConfigs('adventure')).rejects.toThrow()
  await configs.listMyConfigs('battle')
  await configs.listUnclassifiedConfigs()
  expect(call).toHaveBeenCalledTimes(6)
})

it('實際打開成功只更新已核對的摘要，仍沿用原本 30 秒期限，不為打開後立即展開多讀一次', async () => {
  const { configs, call } = setup()
  await configs.authenticate()
  await configs.listMyConfigs('battle')
  vi.advanceTimersByTime(12_000)
  const at = '2026-12-21T00:50:00Z'
  call.mockResolvedValueOnce(ok({ ...record, lastUsedAt: at }))
  await configs.loadConfig('battle', 'one')
  const next = await configs.listMyConfigs('battle')
  expect(next).toEqual([{ ...summary, lastUsedAt: at }])
  expect(call).toHaveBeenCalledTimes(3)
  vi.advanceTimersByTime(18_000)
  await configs.listMyConfigs('battle')
  expect(call).toHaveBeenCalledTimes(4)
})
