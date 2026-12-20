import { foreground, inVisit, type Visit } from './foreground'
import type { FleetState } from '../contracts/battle-fleet'
import {
  parseFleetState,
  serializeFleetState,
  type ClassifiedConfigScope,
} from '../contracts/fleet-config'

const openDrafts = new Set<string>()

/** 微信本機儲存隨帳號與小程序隔離。每個編輯實例獨立存放，草稿只恢復為未保存副本。 */
export const createFleetExitGuard = (scope: ClassifiedConfigScope) => {
  const prefix = 'fleet-exit-draft-v1-' + scope + '-'
  let key = ''
  let owner: string | undefined
  let createdIn: Visit | undefined
  let beforeOwner: { fleet: string; selectedShipId: string } | undefined
  let afterIdentity: (() => void) | undefined
  let offeredKey = ''
  let visible = true
  let dirty = false
  let alertEnabled = false
  let writeFailed = false

  const setAlert = (enabled: boolean): void => {
    if (!visible || alertEnabled === enabled) return
    alertEnabled = enabled
    // 原生提示依平台能力提供；不可因舊 SDK 不支援提示而跳過草稿保存。
    try {
      if (enabled) wx.enableAlertBeforeUnload?.({ message: '艦隊配置尚未保存，確定離開？' })
      else wx.disableAlertBeforeUnload?.()
    } catch {
      /* 草稿仍會在本機保留。 */
    }
  }

  const update = (fleet: FleetState | null, selectedShipId = ''): void => {
    dirty = fleet !== null
    setAlert(dirty)
    try {
      if (!fleet) {
        if (key) wx.removeStorageSync(key)
        openDrafts.delete(key)
        key = ''
        beforeOwner = undefined
        createdIn = undefined
      } else if (typeof wx.setStorageSync === 'function') {
        if (!key) {
          createdIn = foreground()
          key =
            prefix +
            Date.now().toString().padStart(15, '0') +
            '-' +
            Math.random().toString(36).slice(2)
        }
        openDrafts.add(key)
        const data = { fleet: serializeFleetState(fleet), selectedShipId }
        wx.setStorageSync(key, { ...data, ...(owner ? { owner } : {}) })
        if (!owner && createdIn && inVisit(createdIn)) beforeOwner = data
      }
      writeFailed = false
    } catch {
      if (!writeFailed)
        wx.showToast({ title: '本機草稿更新失敗，請保存配置後再離開', icon: 'none' })
      writeFailed = true
    }
  }

  return {
    update,
    bindOwner(id: string) {
      if (owner || !id || (createdIn && !inVisit(createdIn))) return
      owner = id
      if (key && beforeOwner && createdIn && inVisit(createdIn)) {
        // 僅補綁此編輯器在同一前台剛寫入的版本，不能替既有無歸屬草稿猜帳號。
        try {
          const current = wx.getStorageSync(key)
          if (
            current &&
            current.fleet === beforeOwner.fleet &&
            current.selectedShipId === beforeOwner.selectedShipId &&
            !('owner' in current)
          ) {
            wx.setStorageSync(key, { ...beforeOwner, owner: id })
          }
        } catch {
          writeFailed = true
          wx.showToast({ title: '草稿身分暫未保存，請保存配置後再離開', icon: 'none' })
        }
        beforeOwner = undefined
      }
      const pending = afterIdentity
      afterIdentity = undefined
      if (!dirty && !offeredKey) pending?.()
    },
    setVisible(value: boolean) {
      visible = value
      if (visible) setAlert(dirty)
    },
    unload(fleet: FleetState | null, selectedShipId = '') {
      visible = false
      afterIdentity = undefined
      if (writeFailed) update(fleet, selectedShipId)
      openDrafts.delete(offeredKey)
      offeredKey = ''
      openDrafts.delete(key)
    },
    offer(isCurrent: () => boolean, restore: (fleet: FleetState, selectedShipId: string) => void) {
      try {
        // 系統側滑不觸發原生返回詢問。僅考慮已離開或前次啟動遺留的草稿。
        const keys = wx
          .getStorageInfoSync?.()
          .keys.filter((item) => item.startsWith(prefix) && !openDrafts.has(item))
          .sort()
          .reverse()
        for (const candidate of keys ?? []) {
          const draft: unknown = wx.getStorageSync(candidate)
          if (
            !draft ||
            typeof draft !== 'object' ||
            !('fleet' in draft) ||
            typeof draft.fleet !== 'string'
          )
            continue
          if ('owner' in draft && draft.owner !== owner) {
            if (!owner)
              afterIdentity = () => {
                if (isCurrent()) this.offer(isCurrent, restore)
              }
            continue
          }
          if (owner && !('owner' in draft)) continue
          const fleet = parseFleetState(draft.fleet, scope)
          if (!fleet) continue
          const selectedShipId =
            'selectedShipId' in draft && typeof draft.selectedShipId === 'string'
              ? draft.selectedShipId
              : ''
          afterIdentity = undefined
          offeredKey = candidate
          openDrafts.add(candidate)
          const releaseOffer = () => {
            openDrafts.delete(offeredKey)
            offeredKey = ''
          }
          const offeredIn = foreground()
          const original = JSON.stringify(draft)
          wx.showModal({
            title: '恢復未保存的艦隊？',
            content: '上次編輯的艦隊仍在此裝置。恢復後可另存為新配置。',
            confirmText: '恢復草稿',
            cancelText: '放棄草稿',
            success: ({ confirm, cancel }) => {
              if (offeredKey !== candidate) return
              releaseOffer()
              if (
                !isCurrent() ||
                !visible ||
                !inVisit(offeredIn) ||
                ('owner' in draft && draft.owner !== owner)
              )
                return
              try {
                if (JSON.stringify(wx.getStorageSync(candidate)) !== original) return
              } catch {
                wx.showToast({ title: '草稿暫時無法核對，請稍後再試', icon: 'none' })
                return
              }
              if (confirm) {
                key = candidate
                openDrafts.add(key)
                restore(fleet, selectedShipId)
              } else if (cancel) {
                try {
                  wx.removeStorageSync(candidate)
                } catch {
                  wx.showToast({ title: '草稿清除失敗，請稍後再試', icon: 'none' })
                }
              }
            },
            fail: releaseOffer,
          })
          break
        }
      } catch {
        openDrafts.delete(offeredKey)
        offeredKey = ''
        wx.showToast({ title: '本機草稿暫時無法讀取', icon: 'none' })
      }
    },
  }
}
