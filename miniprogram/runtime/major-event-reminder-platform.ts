import { subscriptionAdUnits } from './subscription-ad-units'
import {
  createReminderAdDiagnostic,
  ReminderAdError,
  type ReminderAdDiagnostic,
  type ReminderAdPhase,
  type ReminderAdErrorSource,
} from './major-event-reminder-ad-diagnostic'

// 微信首次展示尚未就緒時可能只拒絕 Promise 而沒有數字碼。
export const canRetryFleetAd = ({ code }: ReminderAdDiagnostic) =>
  code === null || code === 1000 || code === 1003

export type ReminderNativeStatus = 'accept' | 'reject' | 'ban' | 'filter' | 'error'
export interface MajorEventReminderPlatform {
  subscribeBatch(templateIds: string[]): Promise<Record<string, ReminderNativeStatus>>
  subscribe(templateId: string): Promise<boolean>
  preloadAd?(adUnitId: string): void
  watchAd(adUnitId: string, canShow?: () => boolean, retryPolicy?: 'fleet'): Promise<boolean>
  cancelPendingAd?(): void
  destroy(): void
}
/** 原生授權必須在點擊堆疊中發起；廣告結束不推測微信授權。 */
export const createMajorEventReminderPlatform = (): MajorEventReminderPlatform => {
  let ad: WechatMiniprogram.RewardedVideoAd | null = null
  let preload: Promise<void> | null = null
  let endPreload: (() => void) | undefined
  let closeHandler: ((value: { isEnded?: boolean }) => void) | undefined
  let errorHandler: ((value?: unknown) => void) | undefined
  let watchTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let cancelPrompt: (() => void) | undefined
  let currentAdUnitId = ''
  let phase: ReminderAdPhase = 'create'
  let failures: ReminderAdDiagnostic[] = []
  let errorTimer: ReturnType<typeof setTimeout> | undefined
  interface Playback {
    resolve(value: boolean): void
    reject(error: Error): void
    retryShow?: () => void
  }
  let active: Playback | null = null
  const detachWatch = () => {
    if (watchTimer !== undefined) clearTimeout(watchTimer)
    watchTimer = undefined
    try {
      if (closeHandler) ad?.offClose(closeHandler)
    } catch {
      /* 舊回調仍受操作代次保護。 */
    }
    closeHandler = undefined
  }
  const finish = (value: boolean) => {
    if (errorTimer !== undefined) clearTimeout(errorTimer)
    errorTimer = undefined
    const pending = active
    active = null
    detachWatch()
    pending?.resolve(value)
  }
  const recordFailure = (error: unknown, source: ReminderAdErrorSource) => {
    const diagnostic = createReminderAdDiagnostic(currentAdUnitId, phase, source, error)
    // 不輸出原始原生錯誤，避免附帶身份或票據。
    console.warn('major-reminder-ad-failure', diagnostic)
    return diagnostic
  }
  const rememberFailure = (diagnostic: ReminderAdDiagnostic) => {
    const previous = failures[failures.length - 1]
    if (previous?.phase !== diagnostic.phase || previous.code !== diagnostic.code)
      failures = [...failures, diagnostic].slice(-5)
  }
  const settleFailure = () => {
    if (!active || errorTimer !== undefined) return
    const pending = active
    // 合併同一輪事件與 Promise 的診斷；等待期間不重試、不接受關閉作為成功。
    errorTimer = setTimeout(() => {
      errorTimer = undefined
      if (active !== pending) return
      // 只有首次 show 確定失敗才可重載。單獨的事件可能發生在影片播放中。
      if (pending.retryShow && failures.every(canRetryFleetAd)) {
        const retry = pending.retryShow
        pending.retryShow = undefined
        retry()
        return
      }
      active = null
      detachWatch()
      pending.reject(new ReminderAdError(failures))
    }, 0)
  }
  const onError = (error?: unknown) => {
    if (disposed) return
    const diagnostic = recordFailure(error, 'event')
    if (endPreload) {
      endPreload()
      return
    }
    if (!active) return
    rememberFailure(diagnostic)
    settleFailure()
  }
  const releaseAd = () => {
    const previous = ad
    const handler = errorHandler
    ad = null
    errorHandler = undefined
    try {
      if (handler) previous?.offError(handler)
    } catch {
      /* 不影響結算。 */
    }
    try {
      previous?.destroy()
    } catch {
      /* 個別 SDK 銷毀失敗也須釋放操作。 */
    }
  }
  const ensureAd = (adUnitId: string) => {
    if (!ad) {
      currentAdUnitId = adUnitId
      phase = 'create'
      ad = wx.createRewardedVideoAd({ adUnitId, disableFallbackSharePage: true })
      const handler = (error?: unknown) => {
        if (errorHandler === handler) onError(error)
      }
      errorHandler = handler
      try {
        ad.onError(handler)
      } catch (error) {
        releaseAd()
        throw error
      }
    }
    return ad
  }
  return {
    preloadAd(adUnitId) {
      if (disposed || active || ad || !adUnitId) return
      // 預載失敗不阻止使用者稍後點擊時的既有展示及重試流程。
      try {
        const current = ensureAd(adUnitId)
        phase = 'preload'
        let release!: () => void
        preload = new Promise<void>((resolve) => {
          release = resolve
        })
        const done = () => {
          if (endPreload !== done) return
          clearTimeout(timer)
          endPreload = undefined
          preload = null
          release()
        }
        endPreload = done
        const timer = setTimeout(done, 10_000)
        void current.load().then(done, (error: unknown) => {
          if (endPreload !== done) return
          recordFailure(error, 'promise')
          done()
        })
      } catch (error) {
        // 不支援廣告的環境留待使用者操作時顯示既有錯誤。
        recordFailure(error, 'throw')
        endPreload?.()
      }
    },
    subscribeBatch(templateIds) {
      const fallback = () => Object.fromEntries(templateIds.map((id) => [id, 'error' as const]))
      if (
        disposed ||
        cancelPrompt ||
        !templateIds.length ||
        templateIds.length > 3 ||
        new Set(templateIds).size !== templateIds.length ||
        templateIds.some((id) => !id)
      )
        return Promise.resolve(fallback())
      return new Promise((resolve) => {
        const settle = (result: Record<string, ReminderNativeStatus>) => {
          if (cancelPrompt !== cancel) return
          cancelPrompt = undefined
          clearTimeout(timer)
          resolve(result)
        }
        const cancel = () => settle(fallback())
        const timer = setTimeout(cancel, 60_000)
        cancelPrompt = cancel
        try {
          wx.requestSubscribeMessage({
            tmplIds: [...templateIds],
            success: (result) =>
              settle(
                Object.fromEntries(
                  templateIds.map((id) => {
                    const status = result[id]
                    return [
                      id,
                      ['accept', 'reject', 'ban', 'filter'].includes(status)
                        ? (status as ReminderNativeStatus)
                        : 'error',
                    ]
                  }),
                ),
              ),
            fail: cancel,
          })
        } catch {
          cancel()
        }
      })
    },
    async subscribe(templateId) {
      return (await this.subscribeBatch([templateId]))[templateId] === 'accept'
    },
    watchAd(adUnitId, canShow, retryPolicy) {
      if (disposed || active || !adUnitId) return Promise.reject(new Error('廣告目前無法開啟。'))
      try {
        ensureAd(adUnitId)
      } catch (error) {
        return Promise.reject(new ReminderAdError([recordFailure(error, 'throw')]))
      }
      const current = ad!
      return new Promise<boolean>((resolve, reject) => {
        failures = []
        active = { resolve, reject }
        const operation = active
        // 預載和重載期間不能領取觀看資格。舊關閉回調只屬於原來那次展示。
        let showStarted = false
        const bindClose = () => {
          const handler = (value: { isEnded?: boolean }) => {
            if (
              closeHandler === handler &&
              showStarted &&
              active === operation &&
              errorTimer === undefined &&
              (phase === 'show' || phase === 'retry-show')
            )
              finish(value?.isEnded === true)
          }
          const previous = closeHandler
          closeHandler = handler
          if (previous) current.offClose(previous)
          current.onClose(handler)
        }
        try {
          bindClose()
        } catch (error) {
          active = null
          detachWatch()
          releaseAd()
          reject(new ReminderAdError([recordFailure(error, 'throw')]))
          return
        }
        watchTimer = setTimeout(() => {
          if (active !== operation) return
          finish(false)
          releaseAd()
        }, 300_000)
        const attempt = (nextPhase: ReminderAdPhase, work: () => Promise<void>) => {
          phase = nextPhase
          showStarted = phase === 'show' || phase === 'retry-show'
          try {
            return work().catch((error: unknown) => {
              if (active === operation) rememberFailure(recordFailure(error, 'promise'))
              throw error
            })
          } catch (error) {
            if (active === operation) rememberFailure(recordFailure(error, 'throw'))
            return Promise.reject(error)
          }
        }
        // 預載或重載可能跨頁。只在展示前核對，已展示的廣告仍由原始關閉回調結算。
        const readyToShow = () => {
          if (disposed || active !== operation || errorTimer !== undefined) return false
          if (!canShow || canShow()) return true
          finish(false)
          return false
        }
        const retry = async () => {
          if (!readyToShow()) return
          try {
            await attempt('retry-load', () => current.load())
            if (readyToShow()) {
              if (retryPolicy === 'fleet') bindClose()
              await attempt('retry-show', () => current.show())
            }
          } catch {
            if (active === operation && errorTimer === undefined) {
              active = null
              detachWatch()
              reject(new ReminderAdError(failures))
            }
          }
        }
        const show = () => {
          if (!readyToShow()) return
          void attempt('show', () => current.show()).catch(() => {
            if (active !== operation) return
            if (retryPolicy !== 'fleet') return retry()
            showStarted = false
            operation.retryShow = () => {
              void retry()
            }
            settleFailure()
          })
        }
        if (preload) void preload.then(show)
        else show()
      })
    },
    cancelPendingAd() {
      if (active && (preload || phase === 'retry-load' || active.retryShow)) finish(false)
    },
    destroy() {
      disposed = true
      cancelPrompt?.()
      endPreload?.()
      finish(false)
      releaseAd()
    },
  }
}

/** 由有明確廣告提示的開關觸發。微信授權通過後才播放，完整觀看才可登記。 */
export async function watchSubscriptionAd(
  platform: Pick<MajorEventReminderPlatform, 'watchAd'>,
  target: keyof typeof subscriptionAdUnits,
  canShow?: () => boolean,
) {
  const adUnitId = subscriptionAdUnits[target]
  if (!adUnitId) return { completed: false, message: '提醒廣告尚未設定，暫時無法訂閱。' }
  try {
    if (await (canShow ? platform.watchAd(adUnitId, canShow) : platform.watchAd(adUnitId)))
      return { completed: true, message: '' }
    return { completed: false, message: '未完整觀看廣告，提醒尚未開啟。' }
  } catch {
    return { completed: false, message: '廣告暫時無法播放，請稍後再試。' }
  }
}
