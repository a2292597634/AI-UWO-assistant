const { createHash } = require('node:crypto')
const day = 24 * 60 * 60 * 1000
const idFor = (cloudPath) => createHash('sha256').update(cloudPath).digest('hex').slice(0, 32)

function createPortraitJournal(repo, cloud, now = Date.now) {
  const begin = ({ workOrderId, cloudPath, base64 }) =>
    repo.beginPortraitIntent(idFor(cloudPath), {
      portraitWorkOrderId: workOrderId,
      portraitPath: cloudPath,
      base64,
      portraitCleanupAt: now() + day,
    })
  const identify = (cloudPath, fileID) => repo.identifyPortraitIntent(idFor(cloudPath), fileID)
  const confirm = (cloudPath) => repo.removePortraitIntent(idFor(cloudPath))

  async function recoverOne(candidate) {
    // 一小時的獨佔期長於雲函數執行期限。中斷的清理可於後續保存恢復。
    const intent = await repo.claimPortraitIntent(
      candidate._id,
      candidate.portraitCleanupAt,
      now() + 3600000,
    )
    if (!intent) return
    const order = await repo.findByWorkOrderId(intent.portraitWorkOrderId)
    const matches = (id) =>
      typeof id === 'string' && (id === intent.fileID || id.endsWith('/' + intent.portraitPath))
    if (
      !matches(order?.portraitFileId) &&
      !order?.history?.some((entry) => matches(entry.snapshot?.portraitFileId))
    ) {
      // 上傳回應若遺失，以相同內容重放到本次獨占路徑，取得可刪除的 fileID。
      let fileID = intent.fileID
      if (fileID) {
        // 刪除與回執不能原子提交。先保留「需重取」狀態，若刪除成功但回應遺失，
        // 下輪可重放本意圖的同一路徑再刪除，不會把任何未知錯誤當作已刪除。
        await identify(intent.portraitPath, null)
      } else {
        const uploaded = await cloud.uploadFile({
          cloudPath: intent.portraitPath,
          fileContent: Buffer.from(intent.base64, 'base64'),
        })
        if (!uploaded?.fileID) throw new Error('無法取得待回收頭像編號')
        fileID = uploaded.fileID
      }
      const result = await cloud.deleteFile({ fileList: [fileID] })
      if (!result?.fileList?.some((file) => file.fileID === fileID && file.status === 0))
        throw new Error('待回收頭像刪除失敗')
    }
    await confirm(intent.portraitPath)
  }

  async function recover() {
    try {
      for (const candidate of await repo.listDuePortraitIntents(now())) {
        try {
          await recoverOne(candidate)
        } catch {
          console.warn('[officer-maintenance] 頭像意圖待重試')
        }
      }
    } catch {
      console.warn('[officer-maintenance] 頭像回收掃描暫不可用')
    }
  }

  return { begin, identify, confirm, recover }
}

module.exports = { createPortraitJournal }
