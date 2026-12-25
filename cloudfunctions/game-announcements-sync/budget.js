// 與部署的採集時限相配。只控制下一步能否開始，不中斷已送出的交易。
const fetchMs = 6500
const pageRetryMs = 900
const listRetryMs = 700
const writeReserveMs = 4000
const listMs = fetchMs * 2 + pageRetryMs
const hasTime = (deadline, workMs = 0) => Date.now() + workMs + writeReserveMs < deadline
const retryMs = 300
const deferred = Symbol('deferred')
function requireTime(deadline, workMs = 0) {
  if (!hasTime(deadline, workMs)) throw deferred
}

// 等待已經開始的工作結束。實際失敗且還有餘裕才重試，時間不足不重啟交易。
async function retryOnce(deadline, workMs, operation) {
  requireTime(deadline, workMs)
  try {
    return await operation()
  } catch (error) {
    if (error?.officialStatus === 403 || error === deferred || !hasTime(deadline, workMs + retryMs))
      throw error
    await new Promise((resolve) => setTimeout(resolve, retryMs))
    if (!hasTime(deadline, workMs)) throw error
    return operation()
  }
}
module.exports = {
  fetchMs,
  pageRetryMs,
  listRetryMs,
  listMs,
  hasTime,
  requireTime,
  deferred,
  retryOnce,
}
