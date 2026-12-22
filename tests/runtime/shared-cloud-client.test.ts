import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCloudConnection } from '../../miniprogram/runtime/shared-cloud-client'

afterEach(() => vi.unstubAllGlobals())

const setup = (initialize: () => Promise<void> = async () => {}) => {
  const calls: unknown[] = []
  const nativeCalls: unknown[] = []
  const init = vi.fn(initialize)
  const construct = vi.fn()
  class Cloud {
    constructor(config: unknown) {
      construct(config)
    }
    init = init
    async callFunction(input: unknown) {
      calls.push(input)
      return { result: { ok: true, data: '共享結果' } }
    }
    async uploadFile(input: unknown) {
      calls.push(input)
      return { fileID: '共享檔案' }
    }
  }
  vi.stubGlobal('wx', {
    cloud: {
      Cloud,
      init,
      async callFunction(input: unknown) {
        nativeCalls.push(input)
        return { result: { ok: true, data: '原生結果' } }
      },
      async uploadFile(input: unknown) {
        nativeCalls.push(input)
        return { fileID: '原生檔案' }
      },
    },
  })
  return { calls, nativeCalls, init, construct }
}

describe('小程序原生環境連線', () => {
  it('等待初始化時已換儲存區，不再發出上一個前台的寫入或上傳', async () => {
    let done!: () => void
    const f = setup(
      () =>
        new Promise<void>((resolve) => {
          done = resolve
        }),
    )
    Object.assign(wx, { getStorageSync: () => '' })
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    const calls = Promise.allSettled([
      connection.callFunction({ name: 'officer-maintenance', data: { action: 'createReport' } }),
      connection.uploadFile({
        cloudPath: 'officer-error-reports/123-0.png',
        filePath: '/temp.png',
      }),
    ])
    Object.assign(wx, { getStorageSync: () => '' })
    done()
    expect((await calls).map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(f.nativeCalls).toEqual([])
  })

  it('已經依賴平台身分時，失去查詢能力不能繼續重連', async () => {
    const f = setup()
    f.init.mockRejectedValueOnce({ code: 'ETIMEDOUT' })
    Object.assign(wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    await expect(connection.init()).rejects.toBeDefined()
    Reflect.deleteProperty(wx, 'getAccountInfoSync')
    await expect(connection.retryInitialization()).rejects.toBeDefined()
    expect(f.init).toHaveBeenCalledOnce()
  })

  it.each(['ETIMEDOUT', 'ECONNRESET', 'ENETUNREACH'])(
    '暫時故障 %s 等待明確重試，合併並行重連且不帶出先前業務',
    async (code) => {
      let recover!: () => void
      const f = setup()
      f.init
        .mockRejectedValueOnce(Object.assign(Error('network'), { code }))
        .mockImplementationOnce(
          () =>
            new Promise<void>((done) => {
              recover = done
            }),
        )
      const connection = createCloudConnection('wxd0bc7afdc9cd334a')
      const upload = { cloudPath: 'officer-error-reports/100-0.png', filePath: 'local.png' }
      await expect(connection.uploadFile(upload)).rejects.toThrow('network')
      await expect(connection.callFunction({ name: 'coupon-redemption' })).rejects.toThrow(
        'network',
      )
      expect(f.init).toHaveBeenCalledTimes(1)
      const first = connection.retryInitialization()
      const second = connection.retryInitialization()
      expect(f.init).toHaveBeenCalledTimes(2)
      expect(f.init).toHaveBeenLastCalledWith({ env: 'uwo-staging-d4guwh8hyd3932655' })
      await expect(connection.callFunction({ name: 'coupon-redemption' })).rejects.toThrow()
      await expect(connection.uploadFile(upload)).rejects.toThrow()
      recover()
      await Promise.all([first, second])
      expect(f.nativeCalls).toEqual([])
      await connection.callFunction({ name: 'game-announcements', data: { action: 'list' } })
      expect(f.nativeCalls).toHaveLength(1)
      await connection.retryInitialization()
      expect(f.init).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    new Error('環境未授權'),
    { errCode: -501001, errMsg: 'timeout' },
    { code: 'AUTH_DENIED', errMsg: 'cloud.init:fail timeout' },
    new Error('設定異常'),
  ])('未知或永久失敗封閉，不切到其他環境 %#', async (error) => {
    const f = setup(async () => {
      throw error
    })
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    await expect(connection.init()).rejects.toBe(error)
    await expect(connection.retryInitialization()).rejects.toBe(error)
    expect(f.init).toHaveBeenCalledOnce()
    expect(f.nativeCalls).toEqual([])
  })

  it('同步拋錯亦可受控重試，平台身分已換時拒絕連線', async () => {
    const f = setup()
    f.init.mockImplementationOnce(() => {
      throw Object.assign(Error(), { errMsg: 'cloud.init:fail timeout' })
    })
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    await expect(connection.init()).rejects.toBeDefined()
    Object.assign(wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wx8f961bcd8b26996a' } }),
    })
    await expect(connection.retryInitialization()).rejects.toBeDefined()
    expect(f.init).toHaveBeenCalledTimes(1)
    Object.assign(wx, {
      getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    })
    await connection.retryInitialization()
    expect(f.init).toHaveBeenCalledTimes(2)
    expect(f.construct).not.toHaveBeenCalled()
  })
  it('等初始化完成後才發起並發業務請求，且僅初始化一次', async () => {
    let release!: () => void
    const f = setup(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    const first = connection.callFunction({ name: 'fleet-config', data: { action: 'list' } })
    const second = connection.callFunction({
      name: 'major-event-reminder',
      data: { action: 'getConfig' },
    })
    await Promise.resolve()
    expect(f.calls).toEqual([])
    expect(f.nativeCalls).toEqual([])
    expect(f.init).toHaveBeenCalledTimes(1)
    release()
    expect(await first).toEqual({ result: { ok: true, data: '原生結果' } })
    await second
    expect(f.init).toHaveBeenCalledExactlyOnceWith({ env: 'uwo-staging-d4guwh8hyd3932655' })
    expect(f.construct).not.toHaveBeenCalled()
    expect(f.nativeCalls).toEqual([
      { name: 'fleet-config', data: { action: 'list' } },
      { name: 'major-event-reminder', data: { action: 'getConfig' } },
    ])
    expect(f.calls).toEqual([])
  })

  it('新環境原生初始化失敗時禁止業務呼叫且不切換到舊環境', async () => {
    const f = setup(async () => {
      throw new Error('環境未授權')
    })
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    await expect(connection.callFunction({ name: 'fleet-config' })).rejects.toThrow('環境未授權')
    await expect(connection.callFunction({ name: 'fleet-config' })).rejects.toThrow('環境未授權')
    expect(f.init).toHaveBeenCalledTimes(1)
    expect(f.calls).toEqual([])
    expect(f.nativeCalls).toEqual([])
  })

  it('舊 AppID 使用原生呼叫，不建立共享實例', async () => {
    const f = setup()
    const connection = createCloudConnection('wx8f961bcd8b26996a')
    expect(await connection.callFunction({ name: 'fleet-config' })).toEqual({
      result: { ok: true, data: '原生結果' },
    })
    expect(f.construct).not.toHaveBeenCalled()
    expect(f.nativeCalls).toEqual([{ name: 'fleet-config', data: undefined }])
  })

  it('舊 AppID 啟動時同步初始化，初始化失敗後不發出業務', async () => {
    const f = setup()
    const order: string[] = []
    const connection = createCloudConnection('wx8f961bcd8b26996a')
    vi.mocked(wx.cloud.init).mockImplementation(() => {
      order.push('init')
      throw new Error('初始化失敗')
    })
    const starting = connection.init()
    void starting.catch(() => {})
    expect(order).toEqual(['init'])
    await expect(starting).rejects.toThrow('初始化失敗')
    await expect(connection.callFunction({ name: 'fleet-config' })).rejects.toThrow('初始化失敗')
    await expect(
      connection.uploadFile({
        cloudPath: 'officer-error-reports/1793600000000-0.png',
        filePath: '/tmp/a.png',
      }),
    ).rejects.toThrow('初始化失敗')
    expect(f.nativeCalls).toEqual([])
  })

  it('未知 AppID 不會取得任何連線', () => {
    const f = setup()
    expect(() => createCloudConnection('wx-unknown')).toThrow()
    expect(f.construct).not.toHaveBeenCalled()
    expect(f.nativeCalls).toEqual([])
  })

  it('拒絕未登記函數與非回報截圖路徑，保留允許的上傳結果', async () => {
    const f = setup()
    const connection = createCloudConnection('wxd0bc7afdc9cd334a')
    await expect(connection.callFunction({ name: 'major-event-reminder-worker' })).rejects.toThrow()
    await expect(
      connection.uploadFile({ cloudPath: 'public/admin.png', filePath: '/tmp/a.png' }),
    ).rejects.toThrow()
    expect(f.calls).toEqual([])
    expect(
      await connection.uploadFile({
        cloudPath: 'officer-error-reports/1793600000000-0.png',
        filePath: '/tmp/a.png',
      }),
    ).toEqual({ fileID: '原生檔案' })
    expect(f.nativeCalls).toEqual([
      { cloudPath: 'officer-error-reports/1793600000000-0.png', filePath: '/tmp/a.png' },
    ])
  })
})
