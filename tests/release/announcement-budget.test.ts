import { it, expect } from 'vitest'
import { announcementBudget } from '../../tools/release/announcement-budget'
it('按月檢查公告分項及總額，重疊 PG 段只列出不再加總', () => {
  const result = announcementBudget({
    month: '2026-12',
    collection: 312.05,
    files: 199.99,
    subscriptions: 1499.9,
    sharedWindows: 24,
  })
  expect(result).toMatchObject({ known: 2011.94, over: ['collection', 'total'], sharedWindows: 24 })
})
it('未完成計費歸因不當成零，僅完整且沒有超標才回覆符合', () => {
  expect(
    announcementBudget({
      month: '2026-12',
      collection: 0,
      files: 1,
      subscriptions: null,
      sharedWindows: 0,
    }),
  ).toMatchObject({ status: 'incomplete', known: null })
  expect(
    announcementBudget({
      month: '2027-01',
      collection: 300,
      files: 200,
      subscriptions: 1500,
      sharedWindows: 0,
    }),
  ).toMatchObject({ status: 'within', known: 2000 })
  expect(() =>
    announcementBudget({
      month: '2027-01',
      collection: -1,
      files: 0,
      subscriptions: 0,
      sharedWindows: 0,
    }),
  ).toThrow()
})
