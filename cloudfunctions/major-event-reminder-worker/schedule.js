const { LEADS, validOccurrence } = require('./shared/policy')
const { reference } = require('./reference-data.json')

// 從提醒登記使用的同一份權威日程反推到期秒數。只找最近一場，
// 一旦命中就掃整個佇列，涵蓋同時段的其他海域、退避和補送。
function latestDue(now) {
  let latest = null
  for (const zone of reference.zones) {
    const anchor = reference.anchorEpochSeconds + zone.delaySeconds
    for (const lead of LEADS) {
      const hour = Math.floor((now + lead - anchor) / 3600)
      const triggerAtUnixSeconds = anchor + hour * 3600
      const due = triggerAtUnixSeconds - lead
      if (now - due > 300 || (latest !== null && due <= latest)) continue
      if (
        reference.eventTypes.some(({ id }) =>
          validOccurrence(reference, { zoneId: zone.id, eventTypeId: id, triggerAtUnixSeconds }),
        )
      )
        latest = due
    }
  }
  return latest
}

function planTick(now, confirmedDue = null) {
  // 整點的公告同步已使用同一五分鐘時段。清理和補掃只在這裡執行。
  const maintain = Math.floor(now / 60) % 120 === 2
  const due = latestDue(now)
  return { maintain, due, scan: maintain || (due !== null && due !== confirmedDue) }
}
// 登記函數時限為 15 秒，預留兩倍時間等到期前已開始的交易落庫。
// 只有同一個到期秒可複用空結果。冷啟動、查詢失敗、其他到期秒均重新掃描。
async function confirmIdle(db, now, due) {
  if (due === null || now - due < 30) return null
  try {
    const { data } = await db
      .collection('major_reminder_jobs')
      .where({
        status: db.command.in(['pending', 'sending']),
        nextRunAt: db.command.lte(now + 300),
      })
      .field({ _id: true })
      .limit(1)
      .get()
    return Array.isArray(data) && data.length === 0 ? due : null
  } catch {
    return null
  }
}

module.exports = { planTick, confirmIdle }
