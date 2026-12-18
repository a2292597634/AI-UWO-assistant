import { it, expect } from 'vitest'
import {
  reverseChange,
  lockedConflicts,
  changeOwned,
  reconcile,
  validRecord,
} from '../../miniprogram/domain/ownership'
import { paidIds } from '../../miniprogram/runtime/paid-store'
const all = [...paidIds]
const root = 'officer_chast083',
  mid = 'officer_chast084',
  last = 'officer_wo_offline_calix'
it('前置取消、恢復及整組取得都依完整鏈處理', () => {
  expect(changeOwned([last], [], true)).toEqual([])
  const next = changeOwned(all, [mid], false)
  expect(next).not.toContain(last)
  expect(changeOwned(next, [mid], true)).not.toContain(last)
  expect(changeOwned([], [last, mid], true)).toEqual([])
  expect(changeOwned([], [root, last, mid], true)).toHaveLength(4)
  expect(changeOwned(all, [root], false)).not.toContain(last)
})
it('保留清空、標出新增人物，不接受錯誤記錄', () => {
  const data = { version: 1, key: 'abc', known: all.filter((x) => x !== last), owned: [] }
  expect(validRecord(data)).toBe(true)
  expect(validRecord({ ...data, owned: null })).toBe(false)
  expect(reconcile(data)).toMatchObject({ owned: [], fresh: [last] })
})

it('只列參算船的鎖定衝突，缺前置者不能直接取得', () => {
  const conflicts = lockedConflicts(
    [
      { id: '1', label: '旗艦', lockedOfficerIds: [mid, last] },
      { id: '2', label: '二號', lockedOfficerIds: [root] },
    ],
    [mid, last, root],
    ['1'],
  )
  expect(conflicts.map((r) => r.id)).toEqual([mid, last])
  expect(conflicts[1].blocked).toBe('奧雷利')
})

it('撤銷只回退自己的變更', () => {
  expect(reverseChange([], [root, 'officer_chast089'], ['officer_chast089'])).toEqual([root])
  expect(reverseChange([], [mid, last], [])).toEqual([])
})

it('重新勾選提督會選取整組，包含二層前置，未切換的提督保留逐人選擇', () => {
  const grace = 'officer_chasab001',
    cheng = 'officer_chasab008',
    qi = 'officer_chasab009'
  const off = changeOwned(all, [grace, cheng, qi], false)
  expect(off).toHaveLength(all.length - 19)
  expect(changeOwned(off, [cheng], true)).toHaveLength(all.length - 13)
  expect(changeOwned(off, [grace, cheng, qi], true)).toEqual(all)
  expect(changeOwned([root], [root], true)).toEqual([root])
  expect(changeOwned([root], [cheng], true)).not.toContain(mid)
  expect(changeOwned([], [root], true)).toEqual(
    expect.arrayContaining([root, mid, last, 'officer_chast085']),
  )
})
it('撤銷取消提督精確復原原先的部分進度，載入不自動補人', () => {
  const partial = changeOwned(all, [last], false)
  const off = changeOwned(partial, [root], false)
  expect(reverseChange(off, partial, off)).toEqual(partial)
  const restored = changeOwned(off, [root], true)
  expect(restored).toEqual(all)
  expect(reverseChange(restored, off, restored)).toEqual(off)
  expect(reconcile({ key: 'me', version: 1, known: all, owned: partial }).owned).toEqual(partial)
})
