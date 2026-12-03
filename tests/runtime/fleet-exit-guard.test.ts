import { afterEach, expect, it, vi } from 'vitest'
import { createFleetExitGuard } from '../../miniprogram/runtime/fleet-exit-guard'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'

afterEach(() => vi.unstubAllGlobals())

const withStorage = () => {
  const records = new Map<string, unknown>()
  const api = {
    enableAlertBeforeUnload: vi.fn(),
    disableAlertBeforeUnload: vi.fn(),
    showToast: vi.fn(),
    showModal: vi.fn<(options: WechatMiniprogram.ShowModalOption) => void>(),
    getStorageInfoSync: () => ({ keys: [...records.keys()] }),
    getStorageSync: (key: string) => records.get(key),
    setStorageSync: vi.fn((key: string, data: unknown) => {
      records.set(key, data)
    }),
    removeStorageSync: (key: string) => records.delete(key),
  }
  vi.stubGlobal('wx', api)
  return { api, records }
}

it('每個編輯實例各自留草稿，未離開的配置及另一分包不會被讀取或刪除', () => {
  const { api, records } = withStorage()
  const first = createFleetExitGuard('battle')
  const second = createFleetExitGuard('battle')
  const fleet = createFleetState()
  first.update(fleet, 'ship-1')
  second.update(fleet, 'ship-2')
  expect(records.size).toBe(2)
  const open = createFleetExitGuard('battle')
  open.offer(() => true, vi.fn())
  expect(api.showModal).not.toHaveBeenCalled()
  second.unload(fleet)
  createFleetExitGuard('adventure').offer(() => true, vi.fn())
  expect(api.showModal).not.toHaveBeenCalled()
  const restore = vi.fn()
  open.offer(() => true, restore)
  api.showModal.mock.calls[0][0].success!({
    confirm: true,
    cancel: false,
    content: '',
    errMsg: 'showModal:ok',
  })
  expect(restore).toHaveBeenCalledWith(fleet, 'ship-2')
  open.update(null)
  expect(records.size).toBe(1)
  first.unload(fleet)
  open.offer(() => true, restore)
  api.showModal.mock.calls[1][0].success!({
    confirm: false,
    cancel: true,
    content: '',
    errMsg: 'showModal:ok',
  })
  expect(records.size).toBe(0)
})

it('儲存失敗保留原生提醒並在卸載時重試；過期的恢復回覆不能改寫下一個頁面', () => {
  const { api, records } = withStorage()
  api.setStorageSync.mockImplementationOnce(() => {
    throw new Error('暫時無法寫入')
  })
  const original = createFleetExitGuard('battle')
  const fleet = createFleetState()
  original.update(fleet)
  expect(api.enableAlertBeforeUnload).toHaveBeenCalled()
  expect(api.showToast).toHaveBeenCalled()
  original.unload(fleet)
  expect(records.size).toBe(1)
  const pending = createFleetExitGuard('battle')
  const staleRestore = vi.fn()
  pending.offer(() => true, staleRestore)
  pending.unload(null)
  const current = createFleetExitGuard('battle')
  const currentRestore = vi.fn()
  current.offer(() => true, currentRestore)
  const confirm = { confirm: true, cancel: false, content: '', errMsg: 'showModal:ok' }
  api.showModal.mock.calls[0][0].success!(confirm)
  expect(staleRestore).not.toHaveBeenCalled()
  api.showModal.mock.calls[1][0].success!(confirm)
  expect(currentRestore).toHaveBeenCalledOnce()
  current.update(null)
})

it('隱藏頁面的保存完成不會取消前景頁的原生返回提示，返回原頁才同步', () => {
  const { api } = withStorage()
  const background = createFleetExitGuard('battle')
  const foreground = createFleetExitGuard('adventure')
  const fleet = createFleetState()
  background.update(fleet)
  background.setVisible(false)
  foreground.update(fleet)
  const before = api.disableAlertBeforeUnload.mock.calls.length
  background.update(null)
  expect(api.disableAlertBeforeUnload).toHaveBeenCalledTimes(before)
  foreground.setVisible(false)
  background.setVisible(true)
  expect(api.disableAlertBeforeUnload).toHaveBeenCalledTimes(before + 1)
  foreground.unload(fleet)
})
