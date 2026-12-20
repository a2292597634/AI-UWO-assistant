import { it, expect, vi, afterEach } from 'vitest'
import { createFleetExitGuard } from '../../miniprogram/runtime/fleet-exit-guard'
import { createFleetState } from '../../miniprogram/domain/battle-fleet'

afterEach(() => {
  vi.unstubAllGlobals()
})
it('已核身的私人草稿不在冷啟或別人的帳號提供，回原身分才可恢復', () => {
  const saved = new Map<string, unknown>()
  const showModal = vi.fn()
  vi.stubGlobal('wx', {
    setStorageSync: (k: string, v: unknown) => saved.set(k, v),
    getStorageSync: (k: string) => saved.get(k),
    getStorageInfoSync: () => ({ keys: [...saved.keys()] }),
    showModal,
  })
  const a = createFleetExitGuard('battle')
  a.bindOwner('a')
  const fleet = createFleetState()
  a.update(fleet, 'ship-1')
  a.unload(fleet)
  const b = createFleetExitGuard('battle')
  const restore = vi.fn()
  b.offer(() => true, restore)
  expect(showModal).not.toHaveBeenCalled()
  b.bindOwner('b')
  expect(showModal).not.toHaveBeenCalled()
  b.unload(null)
  const c = createFleetExitGuard('battle')
  c.offer(() => true, restore)
  c.bindOwner('a')
  expect(showModal).toHaveBeenCalledTimes(1)
  showModal.mock.calls[0][0].success({ confirm: true })
  expect(restore).toHaveBeenCalledWith(fleet, 'ship-1')
  c.unload(null)
})

function device() {
  const records = new Map<string, unknown>()
  const modal = vi.fn()
  let hide = () => {},
    show = () => {}
  vi.stubGlobal('wx', {
    onAppHide: (f: () => void) => {
      hide = f
    },
    onAppShow: (f: () => void) => {
      show = f
    },
    getStorageSync: (k: string) => structuredClone(records.get(k)),
    setStorageSync: (k: string, v: unknown) => records.set(k, structuredClone(v)),
    removeStorageSync: (k: string) => records.delete(k),
    getStorageInfoSync: () => ({ keys: [...records.keys()] }),
    showModal: modal,
    showToast: vi.fn(),
  })
  return {
    records,
    modal,
    back: () => {
      hide()
      show()
    },
  }
}
it('同一前台先編輯再核身，也要補上這份新草稿的歸屬，其他帳號不會收到恢復提示', () => {
  const { records, modal, back } = device()
  const a = createFleetExitGuard('battle')
  const fleet = createFleetState()
  a.update(fleet, 'ship-3')
  a.bindOwner('a')
  expect([...records.values()][0]).toMatchObject({ owner: 'a', selectedShipId: 'ship-3' })
  a.unload(fleet)
  back()
  const b = createFleetExitGuard('battle')
  b.offer(() => true, vi.fn())
  b.bindOwner('b')
  expect(modal).not.toHaveBeenCalled()
  b.unload(null)
})
it.each([true, false])('舊草稿彈窗跨前台後返回 confirm=%s，不恢復也不放棄原件', (confirm) => {
  const { records, modal, back } = device()
  const a = createFleetExitGuard('battle')
  const fleet = createFleetState()
  a.update(fleet, 'ship-2')
  a.unload(fleet)
  const b = createFleetExitGuard('battle')
  const restore = vi.fn()
  b.offer(() => true, restore)
  expect(modal).toHaveBeenCalledTimes(1)
  back()
  b.bindOwner('b')
  modal.mock.calls[0][0].success({ confirm, cancel: !confirm })
  expect(restore).not.toHaveBeenCalled()
  expect(records.size).toBe(1)
  expect([...records.values()][0]).not.toHaveProperty('owner')
  b.unload(null)
})
it('遲到的另一身分不會取得之前未完成核對的新草稿', () => {
  const { records, back } = device()
  const a = createFleetExitGuard('battle')
  a.update(createFleetState())
  back()
  a.bindOwner('b')
  expect([...records.values()][0]).not.toHaveProperty('owner')
  a.unload(null)
})
