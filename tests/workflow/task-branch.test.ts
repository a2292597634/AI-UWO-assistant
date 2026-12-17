import { describe, expect, it } from 'vitest'
import { taskBranch } from '../../tools/workflow/task-branch'

const instant = new Date('2026-12-31T16:00:05Z')
const stem = 'codex/phase-20270101-000005'

describe('任務分支命名', () => {
  it('按北京時間跨年，以同秒第一號開始', () => {
    expect(taskBranch('ui-2', [], instant)).toBe(stem + '01-ui-2')
  })
  it('即使說明不同也跳過本地及遠端同前綴，跨秒不影響', () => {
    expect(
      taskBranch(
        'intake',
        [stem + '01-a', stem + '02-b', stem + '02-b', 'codex/phase-20270101-00000403-a'],
        instant,
      ),
    ).toBe(stem + '03-intake')
  })
  it('不重用已滿的兩位序號', () => {
    const names = Array.from({ length: 99 }, (_, i) => stem + String(i + 1).padStart(2, '0') + '-x')
    expect(() => taskBranch('docs', names, instant)).toThrow(/下一秒/)
  })
  it('只比較日期時間與兩位序號，沒有簡述或其他後綴也佔號', () => {
    expect(taskBranch('next', [stem + '01', stem + '02/wip', stem + '03-old'], instant)).toBe(
      stem + '04-next',
    )
  })
  it.each(['', '中文', 'bad/branch', 'Mixed', 'a b', '--offline', 'a-', 'a_b'])(
    '拒絕無效簡述 %j',
    (slug) => {
      expect(() => taskBranch(slug, [], instant)).toThrow(/簡述/)
    },
  )
})
