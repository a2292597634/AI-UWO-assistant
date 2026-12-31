import { expect, it } from 'vitest'
import { configured, require } from './helpers'

const { createHandler } = require('../../cloudfunctions/major-event-reminder-worker/handler.js')
const base = Date.parse('2026-12-25T00:00:00Z') / 1000
const timer = { Type: 'timer', TriggerName: 'major-reminder-minute', Time: '2026-01-01T00:00:00Z' }
const context = {
  request_id: 'request',
  function_name: 'major-event-reminder-worker',
  time_limit_in_ms: 60000,
}
function fixture(probe: () => unknown[] = () => []) {
  let time = base
  const reads: string[] = []
  const cloud = {
    getWXContext: () => ({ SOURCE: 'wx_trigger', APPID: 'wx' }),
    database: () => ({
      command: { lte: (n: number) => n, in: (list: string[]) => list },
      collection: (name: string) => {
        let probing = false
        const query = {
          where: (filter: { status: unknown }) => {
            probing = Array.isArray(filter.status)
            return query
          },
          orderBy: () => query,
          limit: () => query,
          field: () => query,
          get: async () => {
            reads.push(name)
            return { data: probing ? probe() : [] }
          },
        }
        return query
      },
    }),
  }
  const handler = createHandler(
    cloud,
    {
      MAJOR_REMINDER_TEMPLATE_ID: configured.templateId,
      MAJOR_REMINDER_TEMPLATE_FIELDS: JSON.stringify(configured.fields),
      MAJOR_REMINDER_MINIPROGRAM_STATE: 'trial',
      MAJOR_REMINDER_APPID: 'wx',
      WX_API_TOKEN: 'present',
      MAJOR_REMINDER_TRIGGER_NAME: timer.TriggerName,
    },
    () => time,
  )
  return async (minute: number) => {
    reads.length = 0
    time = base + minute * 60
    expect(await handler(timer, context)).toMatchObject({ ok: true })
    return reads.slice()
  }
}
it('沒有可能到期的分鐘不查庫，維護時段仍會清理，首個到期分鐘立刻執行', async () => {
  const tick = fixture()
  expect(await tick(30)).toEqual([])
  expect(await tick(2)).toContain('major_reminder_operations')
  // zone_59 在 04:04 開始，只在 03:04 處理，原 01:04 不查庫。
  expect(await tick(64)).toEqual([])
  expect(await tick(184)).toContain('major_reminder_jobs')
  expect(await tick(185)).not.toContain('major_reminder_operations')
})
it('首輪空查不遮蓋跨到期秒提交的任務，複核為空才跳過剩餘空輪，冷啟動仍可補送', async () => {
  const tick = fixture()
  expect((await tick(184)).length).toBeGreaterThan(0)
  expect((await tick(185)).length).toBeGreaterThan(0)
  expect(await tick(186)).toEqual([])
  expect(await tick(189)).toEqual([])
  expect(await fixture()(189)).toContain('major_reminder_jobs')
  expect(await tick(243)).toContain('major_reminder_jobs')
})
it('偵測到退避或在途任務，或查詢異常，都不能抑制下一分鐘的重試', async () => {
  for (const probe of [
    () => [{}],
    () => {
      throw new Error('查詢暫時不可用')
    },
  ]) {
    const tick = fixture(probe)
    await tick(185)
    expect(await tick(186)).toContain('major_reminder_jobs')
  }
})
