import type { OfficerErrorReport } from '../../miniprogram/contracts/officer-error-report'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  fixtureInstallSource,
  fixtureRestoreSource,
  parseReviewFixtureName,
} from '../../tools/miniprogram-review/fixtures'
import { createAutomatorAdapter } from '../../tools/miniprogram-review/adapter'
import { createWechatIdeAdapter } from '../../tools/miniprogram-review/wechatide'

const runtime = () => {
  const realCloud = vi.fn(() => {
    throw new Error('禁止真雲')
  })
  const realWrite = vi.fn((_key: string, _value: unknown) => {
    throw new Error('禁止真儲存')
  })
  const wx = {
    request: realCloud,
    cloud: { callFunction: realCloud, uploadFile: realCloud, getTempFileURL: realCloud },
    getStorageSync: vi.fn((_key: string) => '原值'),
    setStorageSync: realWrite,
  }
  return {
    wx,
    realCloud,
    realWrite,
    evaluate: async (source: string) => runInNewContext(`(${source})()`, { wx, Promise }),
  }
}

describe('固定 UI fixture 安全邊界', () => {
  it.each([
    'coupon-recovery',
    'coupon-retry',
    'fleet-full',
    'fleet-guest',
    'fleet-ad',
    'fleet-ad-error',
    'error-report-conflict',
    'error-report-retry',
    'report-connection',
    'notice-connection',
    'notice-public-detail',
  ] as const)('%s 在舊端或無法核對 AppID 時，先拒絕再安裝', async (name) => {
    for (const legacy of [true, false]) {
      const state = runtime()
      const original = state.wx.cloud
      if (legacy)
        Object.assign(state.wx, {
          getAccountInfoSync: () => ({ miniProgram: { appId: 'wx8f961bcd8b26996a' } }),
        })
      await expect(state.evaluate(fixtureInstallSource(name))).rejects.toThrow('新端')
      expect(state.wx.cloud).toBe(original)
      expect(state.wx).not.toHaveProperty('__uwoReviewFixture')
    }
  })
  it('海報驗收使用靜態替身，制碼、訂閱、任意 ID 及上傳不會外送', async () => {
    const state = runtime()
    const original = state.wx.cloud
    const read = vi.fn().mockResolvedValue({ result: { ok: true, data: '已核對' } })
    Object.assign(original, { init: vi.fn(), callFunction: read })
    Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    await state.evaluate(fixtureInstallSource('notice-public-detail'))
    const api = state.wx.cloud as unknown as {
      callFunction: (v: object) => Promise<unknown>
      uploadFile: (v: object) => Promise<unknown>
    }
    const id = '1796885370428028800'
    const query = { name: 'game-announcements', data: { action: 'detail', id } }
    expect(
      await api.callFunction({ ...query, data: { ...query.data, extra: '不送出' } }),
    ).toMatchObject({ result: { ok: false } })
    for (const action of ['shareCode', 'subscribe', 'cancel', 'save']) {
      expect(await api.callFunction({ ...query, data: { action, id } })).toMatchObject({
        result: { ok: false },
      })
    }
    expect(await api.callFunction({ ...query, name: 'other' })).toMatchObject({
      result: { ok: false },
    })
    expect(
      await api.callFunction({ ...query, data: { action: 'detail', id: '0000000000000000001' } }),
    ).toMatchObject({ result: { ok: false } })
    await expect(api.uploadFile({})).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
    await state.evaluate(fixtureRestoreSource)
    expect(state.wx.cloud).toBe(original)
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.realWrite).not.toHaveBeenCalled()
  })
  it.each([
    ['report-connection', 'officer-maintenance', 'pageMyReports'],
    ['notice-connection', 'game-announcements', 'list'],
  ] as const)('%s 只允許列表先失敗後恢復，禁止寫入', async (name, service, action) => {
    const state = runtime()
    const real = state.wx.cloud
    Object.assign(real, { init: vi.fn() })
    Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    await state.evaluate(fixtureInstallSource(name))
    const cloud = state.wx.cloud as unknown as { callFunction(input: object): Promise<unknown> }
    const call = (a: string) => cloud.callFunction({ name: service, data: { action: a } })
    if (name === 'notice-connection') {
      const status = await cloud.callFunction({
        name: 'game-announcement-subscriptions',
        data: { action: 'status' },
      })
      expect(status).toMatchObject({
        result: { ok: true, data: { state: 'idle', templateId: '' } },
      })
      expect(
        await cloud.callFunction({
          name: 'game-announcement-subscriptions',
          data: { action: 'subscribe' },
        }),
      ).toMatchObject({ result: { ok: false } })
    }
    await expect(call(action)).rejects.toThrow('離線驗收中斷')
    expect(await call('createReport')).toMatchObject({ result: { ok: false } })
    expect(await call(action)).toMatchObject({
      result: { ok: true, data: { items: [expect.any(Object)] } },
    })
    await state.evaluate(fixtureRestoreSource)
    expect(state.wx.cloud).toBe(real)
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.realWrite).not.toHaveBeenCalled()
  })
  it.each(['error-report-conflict', 'error-report-retry'] as const)(
    '回報 %s 只操作隔離的清單、計數與證據',
    async (name) => {
      const state = runtime()
      const api = state.wx.cloud
      Object.assign(api, { init: vi.fn() })
      Object.assign(state.wx, {
        getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
      })
      await state.evaluate(fixtureInstallSource(name))
      const cloud = state.wx.cloud as unknown as {
        callFunction: (i: object) => Promise<{
          result: {
            code: string
            data: {
              count: number
              items: OfficerErrorReport[]
              nextCursor: string
              reviewReply: string
            }
          }
        }>
        uploadFile: (i: object) => Promise<{ fileID: string }>
      }
      const call = async (action: string, input = {}) =>
        (await cloud.callFunction({ name: 'officer-maintenance', data: { action, ...input } }))
          .result
      expect((await call('countPendingReports')).data.count).toBe(101)
      const page = (await call('pageMyReports')).data
      expect(page.items[0]).not.toHaveProperty('description')
      const reportId = page.items[0]!.reportId
      if (name === 'error-report-conflict') {
        expect(page.items[0]?.status).toBe('needsInfo')
        expect((await call('requestReportInfo', { reportId, revision: 2, reply: '甲' })).code).toBe(
          'conflict',
        )
        expect((await call('getReportForAdmin', { reportId })).data).toMatchObject({
          status: 'needsInfo',
          revision: 3,
          reviewReply: expect.stringContaining('乙'),
        })
        expect(
          (await call('requestReportInfo', { reportId, revision: 3, reply: '甲乙合併' })).data,
        ).toMatchObject({ status: 'needsInfo', revision: 4, reviewReply: '甲乙合併' })
      } else {
        expect(
          (await call('pageMyReports', { cursor: page.nextCursor })).data.items[0]?.reportId,
        ).not.toBe(reportId)
        const nonce = '1'.repeat(48)
        expect(
          (await call('prepareReportScreenshot', { nonce, index: 0, suffix: 'png' })).data,
        ).toEqual({ cloudPath: 'officer-error-reports/' + nonce + nonce + '-0.png', fileID: null })
        const one = { filePath: '/assets/ui/share-action-icon.png' }
        const two = { filePath: '/assets/ui/config-paper-texture.png' }
        expect((await cloud.uploadFile(one)).fileID).toBe(one.filePath)
        await expect(cloud.uploadFile(two)).rejects.toThrow()
        expect((await cloud.uploadFile(two)).fileID).toBe(two.filePath)
        await expect(cloud.uploadFile(one)).rejects.toThrow()
      }
      await state.evaluate(fixtureRestoreSource)
      expect(state.wx.cloud).toBe(api)
      expect(state.realCloud).not.toHaveBeenCalled()
      expect(state.realWrite).not.toHaveBeenCalled()
    },
  )
  it('玩家復原僅備份虛擬原件，同時隔離編輯標記與兌換服務', async () => {
    const state = runtime()
    const spy = vi.fn()
    const wx = Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
      removeStorageSync: spy,
    })
    Object.assign(wx.cloud, { init: vi.fn() })
    await state.evaluate(fixtureInstallSource('coupon-recovery'))
    const data = wx.getStorageSync('coupon_profiles_v1')
    expect(data).toMatchObject({
      profiles: [expect.any(Object), expect.objectContaining({ gameServerId: 'retired' })],
    })
    const key = 'coupon_profiles_v1_backup_test'
    wx.setStorageSync(key, data)
    expect(wx.getStorageSync(key)).toEqual(data)
    const marker = 'uwo-operation-marker-v1-coupon-redeem-test'
    wx.setStorageSync(marker, 'temp')
    expect(wx.getStorageSync(marker)).toEqual('temp')
    wx.removeStorageSync(marker)
    expect(wx.getStorageSync(marker)).toBeUndefined()
    await state.evaluate(fixtureRestoreSource)
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.realWrite).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })
  it.each(['major-reminder-conflict', 'announcement-reminder-recovery'] as const)(
    '提醒場景 %s 不觸達真雲、授權或廣告，恢復所有原生入口',
    async (name) => {
      const state = runtime()
      const original = state.wx.cloud
      const spy = vi.fn(() => {
        throw Error('禁止原生呼叫')
      })
      Object.assign(original, { init: vi.fn() })
      const wx = Object.assign(state.wx, {
        getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
        requestSubscribeMessage: spy,
        createRewardedVideoAd: spy,
      })
      expect(await state.evaluate(fixtureInstallSource(name))).toBe('uwo-review-fixture:' + name)
      const invoke = wx.cloud.callFunction as unknown as (arg: unknown) => Promise<{
        result: {
          ok: boolean
          code: string
          data: {
            state: string
            subscription: { version: number }
            subscriptions: { version: number }[]
          }
        }
      }>
      const call = async (service: string, action: string, input: object = {}) =>
        (await invoke({ name: service, data: { action, ...input } })).result
      const notice = 'game-announcement-subscriptions',
        major = 'major-event-reminder'
      expect((await call(major, 'subscribeBatch')).ok).toBe(false)
      expect((await call(notice, 'subscribe')).ok).toBe(false)
      if (name === 'announcement-reminder-recovery') {
        const list = await call('game-announcements', 'list')
        expect(list.data).toHaveProperty('items.length', 20)
        expect((await call(notice, 'status')).data).toMatchObject({
          state: 'pending',
          templateId: '',
        })
        expect((await call(notice, 'cancel', { revision: 1 })).data.state).toBe('idle')
        const fail = vi.fn()
        const templateId = 'fixture-template-00000001'
        const prompt = wx.requestSubscribeMessage as unknown as (o: object) => void
        const paid = { templateId, revision: 2, includeUpdates: true }
        const success = vi.fn()
        prompt({ tmplIds: [templateId], fail, success })
        expect(fail).toHaveBeenCalledOnce()
        prompt({ tmplIds: [templateId], fail, success })
        expect(success).toHaveBeenCalledWith({ [templateId]: 'accept' })
        expect((await call(notice, 'subscribe', paid)).ok).toBe(false)
        const video = (
          wx.createRewardedVideoAd as unknown as () => {
            onClose(cb: unknown): void
            show(): Promise<void>
          }
        )()
        const closed = vi.fn()
        video.onClose(closed)
        await video.show()
        expect(closed).toHaveBeenCalledWith({ isEnded: true })
        expect((await call(notice, 'subscribe', paid)).data).toMatchObject({
          state: 'pending',
          revision: 3,
          includeUpdates: true,
        })
        expect((await call(notice, 'subscribe', paid)).ok).toBe(false)
        expect((await call(notice, 'cancel', { revision: 3 })).data.state).toBe('idle')
      } else {
        const key = 'zone_1:pop1:2000000000'
        expect((await call(major, 'list', { key })).data.subscriptions[0]!.version).toBe(5)
        expect((await call(major, 'cancel', { key, expectedVersion: 5 })).code).toBe(
          'version-conflict',
        )
        expect((await call(major, 'list', { key })).data.subscriptions[0]!.version).toBe(7)
        expect(
          (await call(major, 'cancel', { key, expectedVersion: 7 })).data.subscription.version,
        ).toBe(8)
      }
      await state.evaluate(fixtureRestoreSource)
      expect(wx.cloud).toBe(original)
      expect(wx.requestSubscribeMessage).toBe(spy)
      expect(wx.createRewardedVideoAd).toBe(spy)
      expect(spy).not.toHaveBeenCalled()
      expect(state.realCloud).not.toHaveBeenCalled()
      expect(state.realWrite).not.toHaveBeenCalled()
    },
  )
  it('戰鬥分享長圖使用七艘滿員船，七十七位航海士都不同', async () => {
    const state = runtime()
    Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    Object.assign(state.wx.cloud, { init: vi.fn() })
    await state.evaluate(fixtureInstallSource('fleet-full'))
    const call = state.wx.cloud.callFunction as unknown as (
      input: object,
    ) => Promise<{ result: { data: { fleetState: { ships: { officerIds: string[] }[] } } } }>
    const { result } = await call({
      name: 'fleet-config',
      data: { action: 'loadConfig', scope: 'battle', configId: 'available' },
    })
    const ships = result.data.fleetState.ships
    expect(ships).toHaveLength(7)
    for (const ship of ships) expect(ship.officerIds).toHaveLength(11)
    expect(new Set(ships.flatMap((ship) => ship.officerIds)).size).toBe(77)
    await state.evaluate(fixtureRestoreSource)
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.realWrite).not.toHaveBeenCalled()
  })

  it.each(['battle', 'adventure'])('%s 壞檔及備用配置均在內存執行，禁止寫雲端', async (scope) => {
    const state = runtime()
    Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    const original = state.wx.cloud
    Object.assign(original, { init: vi.fn() })
    const run = (source: string) =>
      runInNewContext('(' + source + ')()', {
        wx: state.wx,
        Promise,
        setTimeout: (f: () => void) => f(),
      })
    expect(run(fixtureInstallSource('fleet-config-load'))).toBe(
      'uwo-review-fixture:fleet-config-load',
    )
    const invoke = state.wx.cloud.callFunction as unknown as (
      i: object,
    ) => Promise<{ result: { ok: boolean; data: unknown } }>
    const call = (action: string, configId?: string) =>
      invoke({ name: 'fleet-config', data: { action, scope, configId } })
    expect((await call('listMyConfigs')).result.data).toMatchObject([
      { configId: 'available', scope },
      { configId: 'invalid', scope },
    ])
    expect((await call('loadConfig', 'invalid')).result).toMatchObject({
      ok: false,
      code: 'invalid-state',
    })
    expect(structuredClone((await call('loadConfig', 'available')).result.data)).toMatchObject({
      configId: 'available',
      scope,
      fleetState: {
        ships: expect.arrayContaining([
          expect.objectContaining({
            officerIds: ['officer_chast089', 'officer_chast093', 'officer_chast095'],
            targets:
              scope === 'adventure'
                ? expect.arrayContaining([
                    expect.objectContaining({ skillId: 'skill_skill200921' }),
                  ])
                : [],
          }),
        ]),
      },
    })
    expect((await call('deleteConfig', 'available')).result.ok).toBe(false)
    state.wx.setStorageSync('fleet-exit-draft-v1-' + scope, '測試')
    run(fixtureRestoreSource)
    expect(state.wx.cloud).toBe(original)
    expect(state.realWrite).not.toHaveBeenCalled()
    expect(state.realCloud).not.toHaveBeenCalled()
  })
  it('共享 AppID 的實例通道未被攔截前拒絕安裝原生 fixture', async () => {
    const state = runtime()
    Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    await expect(state.evaluate(fixtureInstallSource('coupon-success'))).rejects.toThrow('共享連線')
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.wx.cloud.callFunction).toBe(state.realCloud)
  })
  it('名單驗收隔離雲端及本機持有資料', async () => {
    const state = runtime()
    const api = state.wx.cloud
    const remove = vi.fn()
    const device = Object.assign(state.wx, { removeStorageSync: remove })
    Object.defineProperty(state.wx, 'cloud', { configurable: true, get: () => api })
    await state.evaluate(fixtureInstallSource('ownership'))
    const operation = 'uwo-operation-marker-v1-fleet-calculation'
    device.setStorageSync(operation, 'once')
    expect(device.getStorageSync(operation)).toBe('once')
    device.removeStorageSync(operation)
    expect(device.getStorageSync(operation)).toBeUndefined()
    expect(remove).not.toHaveBeenCalled()
    const call = state.wx.cloud.callFunction as unknown as (
      i: object,
    ) => Promise<{ result: { data: { owned: string[] } } }>
    const { result } = await call({ name: 'fleet-config', data: { action: 'ownership' } })
    expect(result.data.owned).toHaveLength(228)
    await call({
      name: 'fleet-config',
      data: {
        action: 'ownership',
        version: 1,
        owned: result.data.owned,
        regularExcluded: ['officer_chacbb028'],
      },
    })
    expect(
      (await call({ name: 'fleet-config', data: { action: 'ownership' } })).result.data,
    ).toMatchObject({ regularExcluded: ['officer_chacbb028'] })
    expect(state.wx.getStorageSync('fleet_calculations_v1')).toBe(10)
    state.wx.setStorageSync('fleet_calculations_v1', 9)
    expect(state.wx.getStorageSync('fleet_calculations_v1')).toBe(9)
    state.wx.setStorageSync('fleet-ownership-v1', 123)
    state.wx.setStorageSync('fleet-ownership-manual-v2:review', 456)
    expect(state.wx.getStorageSync('fleet-ownership-v1')).toBe(123)
    expect(state.wx.getStorageSync('fleet-ownership-manual-v2:review')).toBe(456)
    expect(state.wx.getStorageSync('fleet-exit-draft-v1-battle-1')).toBeUndefined()
    state.wx.setStorageSync('fleet-exit-draft-v1-adventure-1', 123)
    await state.evaluate(fixtureRestoreSource)
    expect(state.wx.cloud).toBe(api)
    expect(state.realWrite).not.toHaveBeenCalled()
    expect(state.realCloud).not.toHaveBeenCalled()
  })
  it('名稱僅接受工具固定白名單', () => {
    expect(() => parseReviewFixtureName('evil.js')).toThrow('不支持')
    expect(() => fixtureInstallSource('evil.js' as never)).toThrow('不支持')
  })
  it('wechatide 的批次入口收到完整單行 fixture 腳本', async () => {
    const state = runtime()
    const adapter = await createWechatIdeAdapter(
      { projectPath: 'fixture-project', automationPort: 9420 },
      {
        openProject: false,
        runner: {
          async call(tool, args) {
            if (tool === 'automation_runtime_info')
              return { currentPage: { route: '/pages/catalog/index' } }
            if (tool === 'automation_evaluate') {
              const source = args[args.indexOf('--fn-source') + 1]!
              // Windows cmd 批次入口會把換行拆成獨立命令。
              expect(source).not.toMatch(/[\r\n]/)
              return state.evaluate(source)
            }
            return undefined
          },
        },
      },
    )
    await adapter.installFixture!('coupon-success')
    await adapter.disconnect()
    expect(state.realCloud).not.toHaveBeenCalled()
    expect(state.realWrite).not.toHaveBeenCalled()
  })
  it.each(['coupon-known-failure', 'coupon-unknown'] as const)(
    '%s 保留固定錯誤語義且不調用真兌換',
    async (name) => {
      const state = runtime()
      const adapter = createAutomatorAdapter({
        evaluate: state.evaluate,
        disconnect: () => undefined,
      } as never)
      await adapter.installFixture!(name)
      const cloud = state.wx.cloud.callFunction as unknown as (
        input: unknown,
      ) => Promise<{ result: { ok: boolean; code: string } }>
      expect((await cloud({ name: 'coupon-redemption', data: {} })).result).toMatchObject({
        ok: false,
        code: name === 'coupon-unknown' ? 'unknown' : 'coupon-used',
      })
      expect(
        (await cloud({ name: 'officer-maintenance', data: { action: 'acceptReport' } })).result.ok,
      ).toBe(false)
      await adapter.disconnect()
      expect(state.realCloud).not.toHaveBeenCalled()
      expect(state.realWrite).not.toHaveBeenCalled()
    },
  )
  it('marker 存儲只讀時不得替換任何 API', async () => {
    const state = runtime()
    Object.defineProperty(state.wx, '__uwoReviewFixture', { value: undefined, writable: false })
    const adapter = createAutomatorAdapter({
      evaluate: state.evaluate,
      disconnect: () => undefined,
    } as never)
    await expect(adapter.installFixture!('coupon-success')).rejects.toThrow('marker')
    expect(state.wx.cloud.callFunction).toBe(state.realCloud)
    expect(state.realCloud).not.toHaveBeenCalled()
  })
  it('marker 缺失或 API 只讀時安裝失敗且恢復已替換 API', async () => {
    const state = runtime()
    const adapter = createAutomatorAdapter({
      evaluate: async (source: string) => {
        const result = await state.evaluate(source)
        return source.includes('var name =') ? null : result
      },
      disconnect: () => undefined,
    } as never)
    await expect(adapter.installFixture!('coupon-success')).rejects.toThrow('marker')
    expect(state.wx.cloud.callFunction).toBe(state.realCloud)
    Object.defineProperty(state.wx.cloud, 'uploadFile', { writable: false })
    const readonlyAdapter = createAutomatorAdapter({
      evaluate: state.evaluate,
      disconnect: () => undefined,
    } as never)
    await expect(readonlyAdapter.installFixture!('error-report-review')).rejects.toThrow('安裝失敗')
    expect(state.wx.cloud.callFunction).toBe(state.realCloud)
    expect(state.realCloud).not.toHaveBeenCalled()
  })

  it.each(['automator', 'wechatide'])(
    '%s 安裝、記憶體更新與恢復均不觸及真 API',
    async (platform) => {
      const state = runtime()
      const disconnected = vi.fn()
      const adapter =
        platform === 'automator'
          ? createAutomatorAdapter({ evaluate: state.evaluate, disconnect: disconnected } as never)
          : await createWechatIdeAdapter(
              { projectPath: 'E:/fixture', automationPort: 9420 },
              {
                openProject: false,
                runner: {
                  async call(tool, args) {
                    if (tool === 'automation_runtime_info')
                      return { currentPage: { route: '/pages/catalog/index' } }
                    if (tool === 'automation_evaluate')
                      return state.evaluate(args[args.indexOf('--fn-source') + 1])
                    return undefined
                  },
                },
              },
            )
      await adapter.installFixture!('error-report-mine')
      const cloud = state.wx.cloud.callFunction as unknown as (
        input: unknown,
      ) => Promise<{ result: { ok: boolean; data: unknown } }>
      const list = await cloud({ name: 'officer-maintenance', data: { action: 'listMyReports' } })
      expect((list.result.data as OfficerErrorReport[])[0]).toMatchObject({
        status: 'needsInfo',
        revision: 2,
        supplements: expect.anything(),
        history: expect.anything(),
      })
      const report = (list.result.data as OfficerErrorReport[])[0]
      expect(report.screenshotFileIds).toEqual(['/assets/ui/share-action-icon.png'])
      expect(
        report.supplements.map(({ text, sourceUrl, screenshotFileIds }) => ({
          text,
          sourceUrl,
          screenshotFileIds,
        })),
      ).toEqual([
        {
          text: '第一次補充',
          sourceUrl: 'https://example.invalid/first',
          screenshotFileIds: ['/assets/ui/config-paper-texture.png'],
        },
        { text: '', sourceUrl: 'https://example.invalid/second', screenshotFileIds: [] },
        { text: '', sourceUrl: '', screenshotFileIds: ['/assets/ui/share-action-icon.png'] },
        { text: '', sourceUrl: '', screenshotFileIds: [] },
      ])
      const upload = state.wx.cloud.uploadFile as unknown as () => Promise<{ fileID: string }>
      expect(await upload()).toEqual({ fileID: '/assets/ui/share-action-icon.png' })

      const appended = await cloud({
        name: 'officer-maintenance',
        data: {
          action: 'appendReportSupplement',
          reportId: report.reportId,
          revision: report.revision,
          text: '新的補充',
          sourceUrl: '',
          screenshotFileIds: [],
        },
      })
      expect((appended.result.data as OfficerErrorReport).supplements.slice(-1)[0].text).toBe(
        '新的補充',
      )
      expect((await cloud({ name: 'danger', data: { action: 'delete' } })).result.ok).toBe(false)
      await adapter.disconnect()
      expect(state.wx.cloud.callFunction).toBe(state.realCloud)
      expect(state.realCloud).not.toHaveBeenCalled()
      expect(state.realWrite).not.toHaveBeenCalled()
      await adapter.installFixture!('coupon-success')
      expect(state.wx.getStorageSync('coupon_profiles_v1')).toMatchObject({
        activeProfileId: 'fixture-player-a',
      })
      state.wx.setStorageSync('coupon_profiles_v1', { profiles: [] } as never)
      const couponCloud = state.wx.cloud.callFunction as unknown as typeof cloud
      const redeemed = await couponCloud({ name: 'coupon-redemption', data: {} })
      expect(redeemed.result.data).toMatchObject({ code: 'success' })
      expect(state.realWrite).not.toHaveBeenCalled()
      await adapter.restoreFixture!()
      expect(state.wx.setStorageSync).toBe(state.realWrite)
    },
  )
})

it.each([
  'major-event-reminder-unconfigured',
  'error-report-mine',
  'error-report-review',
  'coupon-success',
] as const)('新端離線場景 %s 完整取代原生雲入口及暫存，還原後無殘留', async (name) => {
  const state = runtime()
  const api = { ...state.wx.cloud, init: vi.fn() }
  Object.assign(state.wx, {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
  })
  Object.defineProperty(state.wx, 'cloud', { configurable: true, get: () => api })
  const original = state.wx.getStorageSync
  const marker = await state.evaluate(fixtureInstallSource(name))
  expect(marker).toBe('uwo-review-fixture:' + name)
  expect(state.wx.cloud).not.toBe(api)
  const call = state.wx.cloud.callFunction as unknown as (
    i: object,
  ) => Promise<{ result: { ok: boolean } }>
  expect((await call({ name: 'other-service', data: { action: 'write' } })).result.ok).toBe(false)
  if (name === 'major-event-reminder-unconfigured') {
    expect(
      (await call({ name: 'major-event-reminder', data: { action: 'getBatchConfig' } })).result.ok,
    ).toBe(true)
    state.wx.setStorageSync('major_event_reminder_operation_v1', { test: true })
    expect(state.wx.getStorageSync('major_event_reminder_operation_v1')).toEqual({ test: true })
  }
  expect(state.wx.getStorageSync('fleet-ownership-v1:private')).not.toBe('原值')
  await state.evaluate(fixtureRestoreSource)
  expect(state.wx.cloud).toBe(api)
  expect(state.wx.getStorageSync).toBe(original)
  expect(state.realCloud).not.toHaveBeenCalled()
  expect(state.realWrite).not.toHaveBeenCalled()
})

it('初次審核的待確認工單沒有預填回覆，才能實際測試空白回覆的錯誤', async () => {
  const state = runtime()
  await state.evaluate(fixtureInstallSource('error-report-review'))
  const call = state.wx.cloud.callFunction as unknown as (
    input: object,
  ) => Promise<{ result: { data: OfficerErrorReport[] } }>
  const r = await call({
    name: 'officer-maintenance',
    data: { action: 'listReportsForAdmin', status: 'pending' },
  })
  expect(r.result.data[0].reviewReply).toBeNull()
  await state.evaluate(fixtureRestoreSource)
  expect(state.realCloud).not.toHaveBeenCalled()
})

it('已預熱的提醒模板不能跨過新端離線替身，還原後也不能沿用替身資料', async () => {
  const { createMajorEventReminderService } =
    await import('../../miniprogram/runtime/major-event-reminder-service')
  const state = runtime()
  const config = {
    enabled: true,
    adUnitId: 'ad',
    reason: null,
    templates: [10800, 3600, 600].map((leadSeconds, i) => ({
      leadSeconds,
      templateId: 't' + i,
      title: '標題' + i,
    })),
  }
  const calls: string[] = []
  const call = vi.fn(async ({ data }: { data: { action: string } }) => {
    calls.push(data.action)
    return {
      result: { ok: true, data: data.action === 'getBatchConfig' ? config : { subscriptions: [] } },
    }
  })
  Object.assign(state.wx, {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    cloud: { init: vi.fn(), callFunction: call },
  })
  vi.stubGlobal('wx', state.wx)
  try {
    const service = createMajorEventReminderService()
    expect((await service.readDisplay!()).config.enabled).toBe(true)
    await state.evaluate(fixtureInstallSource('major-event-reminder-unconfigured'))
    const mock = await createMajorEventReminderService().readDisplay!()
    expect(mock.config.enabled).toBe(false)
    expect(mock.reused).toBe(false)
    expect(calls).toEqual(['getBatchConfig', 'list'])
    await state.evaluate(fixtureRestoreSource)
    const restored = await service.readDisplay!()
    expect(restored.config.enabled).toBe(true)
    expect(restored.reused).toBe(false)
  } finally {
    await state.evaluate(fixtureRestoreSource)
    vi.unstubAllGlobals()
  }
})

it.each(['coupon-success', 'coupon-retry', 'fleet-ad'] as const)(
  '%s 模擬觀看完成並還原廣告工廠',
  async (name) => {
    const state = runtime()
    const realAd = vi.fn()
    const wx = Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
      createRewardedVideoAd: realAd,
    })
    Object.assign(wx.cloud, { init: vi.fn() })
    await state.evaluate(fixtureInstallSource(name))
    const ad = wx.createRewardedVideoAd()
    const close = vi.fn()
    ad.onClose(close)
    if (name === 'fleet-ad') await ad.load()
    await ad.show()
    expect(close).toHaveBeenCalledWith({ isEnded: true })
    expect(realAd).not.toHaveBeenCalled()
    await state.evaluate(fixtureRestoreSource)
    expect(wx.createRewardedVideoAd).toBe(realAd)
  },
)

it.each(['fleet-guest', 'fleet-ad', 'coupon-retry'] as const)(
  '%s 隔離配置、廣告次數及重試回包',
  async (name) => {
    const state = runtime()
    const wx = Object.assign(state.wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
      removeStorageSync: vi.fn(),
    })
    Object.assign(wx.cloud, { init: vi.fn() })
    await state.evaluate(fixtureInstallSource(name))
    const call: (i: object) => Promise<{ result: { ok: boolean; data: unknown } }> =
      wx.cloud.callFunction
    try {
      wx.setStorageSync(
        name === 'coupon-retry'
          ? 'uwo-operation-marker-v1-coupon-redeem-test'
          : 'fleet_calculations_v1',
        9,
      )
      if (name === 'coupon-retry') {
        const request = (data: object) => call({ name: 'coupon-redemption', data })
        expect(
          (
            await request({
              action: 'redeemBatch',
              players: [{ userNo: 'fixture-user-a' }, { userNo: 'fixture-user-b' }],
            })
          ).result.data,
        ).toMatchObject([{ code: 'retry-later' }, { code: 'rate-limited' }])
        expect((await request({ userNo: 'fixture-user-a' })).result.ok).toBe(false)
        expect((await request({ userNo: 'fixture-user-b' })).result.data).toMatchObject({
          code: 'success',
        })
      } else {
        const request = (action: string) => call({ name: 'fleet-config', data: { action } })
        expect((await request('ownership')).result.ok).toBe(name === 'fleet-ad')
        expect((await request('authenticate')).result.ok).toBe(name === 'fleet-guest')
        expect((await request('createConfig')).result.ok).toBe(false)
        expect(wx.getStorageSync('fleet_calculations_v1')).toBe(9)
      }
      expect(state.realCloud).not.toHaveBeenCalled()
      expect(state.realWrite).not.toHaveBeenCalled()
    } finally {
      await state.evaluate(fixtureRestoreSource)
    }
  },
)
it.each(['notice-public-detail', 'notice-connection', 'announcement-reminder-recovery'] as const)(
  '公告靜態驗收 %s 隔離公告轉發、拒絕私有狀態並恢復',
  async (name) => {
    const state = runtime()
    const request = vi.fn(() => {
      throw Error('不准連網')
    })
    const wx = Object.assign(state.wx, {
      request: request as (args: object) => void,
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    Object.assign(wx.cloud, { init: vi.fn() })
    await state.evaluate(fixtureInstallSource(name))
    const call = wx.cloud.callFunction as unknown as (
      args: object,
    ) => Promise<{ result: { ok: boolean; data: { schema: number } } }>
    const read = (file: string) =>
      call({ name: 'game-announcements', data: { action: 'snapshot', file } })
    expect((await read('../announcement-private/state.json')).result.ok).toBe(false)
    if (name === 'notice-connection') expect((await read('version.json')).result.ok).toBe(false)
    expect((await read('version.json')).result.data.schema).toBe(1)
    expect(request).not.toHaveBeenCalled()
    await state.evaluate(fixtureRestoreSource)
    expect(wx.request).toBe(request)
  },
)

it('配隊缺廣告的隔離測試能預載並在展示時回傳 1004，不觸碰真實廣告', async () => {
  const state = runtime()
  const realAd = vi.fn()
  const wx = Object.assign(state.wx, {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    createRewardedVideoAd: realAd,
  })
  Object.assign(wx.cloud, { init: vi.fn() })
  await state.evaluate(fixtureInstallSource('fleet-ad-error'))
  const ad = wx.createRewardedVideoAd()
  const error = vi.fn()
  ad.onError(error)
  await ad.load()
  expect(error).not.toHaveBeenCalled()
  await expect(ad.show()).rejects.toEqual({ errCode: 1004 })
  expect(error).toHaveBeenCalledWith({ errCode: 1004 })
  await state.evaluate(fixtureRestoreSource)
  expect(wx.createRewardedVideoAd).toBe(realAd)
  expect(realAd).not.toHaveBeenCalled()
})
