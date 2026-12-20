import { afterEach, it, vi, expect } from 'vitest'
import { createShelf } from '../../miniprogram/subpkg-game-announcements/shelf'
const key = (n: number) => 'a' + String(n).padStart(19, '0')
const read = (v: unknown) => String(v)
const at = Date.parse('2026-12-20T09:21:03+08:00')
function hook() {
  vi.useFakeTimers()
  vi.setSystemTime(at)
  const files = new Map<string, unknown>([
    ['fleet-ownership-v1', '保護'],
    ['major_event_reminder_operation_v1', '回執'],
  ])
  const set = vi.fn((name: string, value: unknown) => {
    files.set(name, value)
  })
  const remove = vi.fn((name: string) => {
    files.delete(name)
  })
  vi.stubGlobal('wx', {
    getAccountInfoSync: () => ({ miniProgram: { appId: 'wxd0bc7afdc9cd334a' } }),
    getStorageSync: (name: string) => files.get(name),
    setStorageSync: set,
    removeStorageSync: remove,
    getStorageInfoSync: () => ({ keys: [...files.keys()], currentSize: 10, limitSize: 10240 }),
  })
  return { files, set, remove }
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('UTF-8 容量、單篇與 30 篇上限互不取代，保留閱讀過的最近文章', () => {
  const { files } = hook()
  const shelf = createShelf()
  for (let n = 0; n < 30; n++) shelf.put(key(n), { at, value: '內容' + n })
  expect(shelf.get(key(0), read)).toBeDefined()
  shelf.put(key(30), { at, value: '第31篇' })
  expect(shelf.get(key(1), read)).toBeUndefined()
  expect(shelf.get(key(0), read)?.value).toBe('內容0')
  const huge = '航'.repeat(100000)
  shelf.put(key(31), { at, value: huge })
  expect(shelf.get(key(31), read)).toBeUndefined()
  for (let n = 50; n < 75; n++) shelf.put(key(n), { at, value: huge.slice(0, 60000) })
  expect(
    [...files.values()].reduce<number>((sum, v) => sum + Buffer.byteLength(String(v), 'utf8'), 0),
  ).toBeLessThanOrEqual(2 * 1024 * 1024)
  expect(files.get('fleet-ownership-v1')).toBe('保護')
  expect(files.get('major_event_reminder_operation_v1')).toBe('回執')
})
it('下次啟動發現同一篇更新中斷，不接受半份或回退舊稿', () => {
  const { files } = hook()
  const a = createShelf()
  a.put(key(1), { at, value: '舊版' })
  const name = [...files.keys()].find((x) => x.includes(key(1)))!
  expect(name).toContain('wxd0bc7afdc9cd334a')
  files.set(name.replace(String(at), String(at + 1)), '未完成')
  vi.advanceTimersByTime(2)
  expect(createShelf().get(key(1), read)).toBeUndefined()
  expect(files.get('fleet-ownership-v1')).toBe('保護')
})
it('撤回時設備無法刪除或覆寫該鍵，重新啟動必須先隔離，不能重新顯示', () => {
  const { files, set, remove } = hook()
  const shelf = createShelf()
  shelf.put(key(0), { at, value: '撤回' })
  const blocked = [...files.keys()].find((x) => x.includes(key(0)))!
  remove.mockImplementation((name) => {
    if (name === blocked) throw Error('移除失敗')
    files.delete(name)
  })
  set.mockImplementation((name, value) => {
    if (name === blocked) throw Error('不可覆寫')
    files.set(name, value)
  })
  shelf.drop(key(0))
  expect(createShelf().get(key(0), read)).toBeUndefined()
  expect(files.get('major_event_reminder_operation_v1')).toBe('回執')
})
it('無法驗證本機新寫入後停用落盤，後續仍可讀記憶體，不再反覆寫入', () => {
  const { set } = hook()
  const shelf = createShelf()
  set.mockImplementationOnce(() => {
    throw Error('空間不足')
  })
  shelf.put(key(42), { at, value: '一' })
  shelf.put(key(43), { at, value: '二' })
  expect(shelf.get(key(42), read)?.value).toBe('一')
  expect(shelf.get(key(43), read)?.value).toBe('二')
  expect(set).toHaveBeenCalledTimes(1)
})
it('五頁含搜尋結果、游標互不混用，啟動恢復不包含搜尋字，時間倒退及七日到期失效', () => {
  const { files } = hook()
  const shelf = createShelf()
  for (let n = 0; n < 5; n++)
    shelf.put('p' + (at - n) + '-' + key(n).slice(1), { at, value: String(n) })
  shelf.put('s秘密', { at, value: '秘密' })
  expect(shelf.get('p' + at + '-' + key(0).slice(1), read)).toBeUndefined()
  expect([...files.values()].join('')).not.toContain('秘密')
  shelf.put(key(25), { at, value: '測試' })
  vi.setSystemTime(at - 1)
  expect(shelf.get(key(25), read)).toBeUndefined()
  vi.setSystemTime(at)
  shelf.put(key(26), { at, value: '測試' })
  vi.advanceTimersByTime(7 * 86400_000)
  expect(createShelf().get(key(26), read)).toBeUndefined()
})
