import { describe, expect, it, vi } from 'vitest'
import {
  measureScrollHints,
  updateScrollHint,
  clearScrollHints,
} from '../../miniprogram/controllers/horizontal-scroll-hints'

function fixture() {
  const callbacks: Array<(results: unknown[]) => void> = []
  const query = {
    selectAll: () => query,
    fields: () => query,
    exec: (callback: (results: unknown[]) => void) => callbacks.push(callback),
  }
  const page = {
    data: { moreOnRight: {} as Record<string, boolean> },
    createSelectorQuery: () => query as unknown as WechatMiniprogram.SelectorQuery,
    setData: vi.fn((patch: { moreOnRight: Record<string, boolean> }) =>
      Object.assign(page.data, patch),
    ),
  }
  return { page, callbacks }
}

const frame = (id: string, width: number, scrollLeft = 0) => ({ id, width, scrollLeft })
describe('橫向捲動提示', () => {
  it('分開量度寬表與窄表，只在右側尚有內容時顯示', () => {
    const { page, callbacks } = fixture()
    measureScrollHints(page, '.viewport', '.content')
    callbacks[0]!([
      [frame('wide', 320), frame('narrow', 320)],
      [{ width: 484 }, { width: 320 }],
    ])
    expect(page.data.moreOnRight).toEqual({ wide: true })
    page.setData.mockClear()
    updateScrollHint(page, 'wide', 484, 90)
    expect(page.setData).not.toHaveBeenCalled()
    updateScrollHint(page, 'wide', 484, 163.75)
    expect(page.data.moreOnRight.wide).toBeFalsy()
    updateScrollHint(page, 'wide', 484, 30)
    expect(page.data.moreOnRight.wide).toBe(true)
  })

  it('重新排版只採用最新量度，卸載後不再更新', () => {
    const { page, callbacks } = fixture()
    measureScrollHints(page, '.viewport', '.content')
    measureScrollHints(page, '.viewport', '.content')
    callbacks[1]!([[frame('filters', 500)], [{ width: 486 }]])
    callbacks[0]!([[frame('filters', 320)], [{ width: 486 }]])
    expect(page.data.moreOnRight.filters).toBeFalsy()
    measureScrollHints(page, '.viewport', '.content')
    clearScrollHints(page)
    callbacks[2]!([[frame('filters', 320)], [{ width: 486 }]])
    expect(page.setData).not.toHaveBeenCalled()
  })

  it('量度期間已滑到底時以最新位置判定', () => {
    const { page, callbacks } = fixture()
    measureScrollHints(page, '.viewport', '.content')
    updateScrollHint(page, 'filters', 510, 190)
    callbacks[0]!([[frame('filters', 320)], [{ width: 510 }]])
    expect(page.data.moreOnRight.filters).toBeFalsy()
  })
})
