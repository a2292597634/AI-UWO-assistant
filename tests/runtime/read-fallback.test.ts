import { afterEach, it, expect, vi } from 'vitest'
import * as session from '../../miniprogram/runtime/foreground'
import { createOwnership } from '../../miniprogram/runtime/ownership-service'
import { createFleetConfigService } from '../../miniprogram/runtime/fleet-config-service'
import { createMajorEventReminderService } from '../../miniprogram/runtime/major-event-reminder-service'
import { readStatus } from '../../miniprogram/subpkg-game-announcements/status'
import { announcements } from '../../miniprogram/subpkg-game-announcements/reading'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('隨版關閉個別複用，公用內容不落盤且私人先前的結果不會擋住真正的讀取', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-20T09:20:00+08:00'))
  const topics: string[] = []
  const setStorageSync = vi.fn()
  const fn = vi.fn(async ({ name, data }: { name: string; data: { action: string } }) => {
    topics.push(name + '/' + data.action)
    const values: Record<string, unknown> = {
      authenticate: { authenticated: true },
      listMyConfigs: [],
      status: { templateId: 'fixture-template-00000001', state: 'idle', revision: 3 },
      list: name === 'game-announcements' ? { items: [], nextCursor: null } : { subscriptions: [] },
      getBatchConfig: {
        enabled: true,
        reason: null,
        adUnitId: 'ad',
        templates: [10800, 3600, 600].map((leadSeconds, i) => ({
          leadSeconds,
          templateId: 'i' + i,
          title: '時間' + i,
        })),
      },
    }
    return { result: { ok: true, data: values[data.action] } }
  })
  vi.stubGlobal('wx', {
    request: ({ url, success }: { url: string; success: (response: unknown) => void }) => {
      const version = 'a'.repeat(64)
      success({
        statusCode: 200,
        data: url.includes('version.json')
          ? { schema: 1, current: version, previous: null, withdrawn: [], at: Date.now() }
          : { version, items: [] },
      })
    },
    cloud: { init: vi.fn(), callFunction: fn },
    getStorageSync: vi.fn(),
    setStorageSync,
    getStorageInfoSync: () => ({ keys: [], currentSize: 0, limitSize: 10000 }),
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
  })
  const flags = session.localReadOptions
  const previous = { ...flags }
  try {
    Object.assign(flags, {
      persistNews: false,
      newsStatus: false,
      ownership: false,
      fleetSummaries: false,
      reminderTemplates: false,
    })
    const reader = announcements()
    await reader.list('', null)
    expect(setStorageSync).not.toHaveBeenCalled()
    const get = vi
      .fn()
      .mockResolvedValue({ key: 'owner', version: 1, known: [], owned: [], regularExcluded: [] })
    const ownership = createOwnership(get)
    const config = createFleetConfigService()
    const reminders = createMajorEventReminderService()
    await config.authenticate()
    for (let n = 0; n < 2; n++) {
      await readStatus()
      await ownership.refresh()
      await config.listMyConfigs('battle')
      await reminders.readDisplay!()
    }
    expect(get).toHaveBeenCalledTimes(2)
    expect(ownership.snapshot().ready).toBe(true)
    expect(setStorageSync).toHaveBeenCalledWith(
      'fleet-ownership-manual-v2:owner',
      expect.any(Object),
    )
    for (const k of [
      'game-announcement-subscriptions/status',
      'major-event-reminder/getBatchConfig',
      'major-event-reminder/list',
      'fleet-config/listMyConfigs',
    ])
      expect(
        topics.filter((x) => x === k),
        k,
      ).toHaveLength(2)
  } finally {
    Object.assign(flags, previous)
  }
})
