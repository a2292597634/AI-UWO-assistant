import { expect, it } from 'vitest'
import { require, reference } from './helpers'

const { planTick } = require('../../cloudfunctions/major-event-reminder-worker/schedule.js')
const { LEADS } = require('../../cloudfunctions/major-event-reminder-worker/shared/policy.js')
const worker = require('../../cloudfunctions/major-event-reminder-worker/config.json')
const sync = require('../../cloudfunctions/game-announcements-sync/config.json')
const delivery = require('../../cloudfunctions/game-announcement-subscriptions/config.json')

it('公告只在北京 08 至 23 時每十五分鐘檢查，停止推送，大流行清理不變', () => {
  expect(sync.triggers).toEqual([
    { name: 'game-announcements-every-10-minutes', type: 'timer', config: '0 */15 8-23 * * * *' },
  ])
  expect(delivery.triggers).toEqual([])
  const times = Array.from({ length: 120 }, (_, minute) => minute).filter(
    (minute) => planTick(minute * 60).maintain,
  )
  expect(times).toEqual([2])
})

it('所有海域和提前量都在計時器涵蓋範圍，包含秒數偏移及五分鐘補送', () => {
  expect(worker.triggers).toEqual([
    { name: 'major-reminder-minute', type: 'timer', config: '0 0-15,50-59 * * * * *' },
  ])
  for (const zone of reference.zones)
    for (const lead of LEADS) {
      const due = reference.anchorEpochSeconds + zone.delaySeconds - lead
      for (let tick = Math.ceil(due / 60); tick * 60 <= due + 300; tick++) {
        const minute = tick % 60
        expect(minute <= 15 || minute >= 50).toBe(true)
      }
    }
})
it('以獨立逐小時正推法核對整個 31 天週期，任何可投遞的秒數都不會因冷啟動漏掃', () => {
  const start = Date.parse('2026-12-25T00:00:00+08:00') / 1000
  const anchor = reference.anchorEpochSeconds
  const first = (start - anchor) / 3600
  const due = new Set<number>()
  for (let h = first - 1; h <= first + 31 * 24 + 3; h++)
    for (const zone of reference.zones) {
      if (
        !reference.eventTypes.some(
          (t: { periodHours: number }) => (h + 401 * zone.phaseHours) % t.periodHours === 0,
        )
      )
        continue
      due.add(anchor + h * 3600 + zone.delaySeconds - 3600)
    }
  expect(due.size).toBeGreaterThan(300)
  for (let now = start; now < start + 31 * 86400; now += 60) {
    const tick = planTick(now)
    if (tick.due !== null && !due.has(tick.due)) throw new Error('額外掃描 ' + now)
    if (tick.scan && !tick.maintain && tick.due === null) throw new Error('意外查庫 ' + now)
  }
  for (const at of due)
    for (const offset of [0, 1, 29, 30, 59, 60, 120, 180, 240, 299, 300]) {
      const tick = planTick(at + offset)
      if (!tick.scan || tick.due < at) throw new Error('漏掃到期秒 ' + at + '+' + offset)
    }
})
