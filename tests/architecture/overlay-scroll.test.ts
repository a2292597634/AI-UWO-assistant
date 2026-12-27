import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync('miniprogram/' + file, 'utf8')

describe('長內容必須在視口內捲動', () => {
  it('分享圖有明確高度，圖片與底部留白一起捲動，操作列在外', () => {
    const path = 'components/fleet-share-preview/index'
    const style = read(path + '.wxss')
    expect(style).toMatch(/\.fleet-share-preview--ready\s*\{[^}]*\sheight:\s*88vh/)
    expect(style).toMatch(/\.fleet-share-preview__content\s*\{[^}]*\sheight:\s*0;[^}]*flex:\s*1;/)
    expect(read(path + '.wxml')).toMatch(
      /<scroll-view[^>]*fleet-share-preview__content[^>]*scroll-y[^>]*>[\s\S]*__image[\s\S]*__bottom-anchor[\s\S]*<\/scroll-view>[\s\S]*__actions/,
    )
  })

  it('港口月份表與換貨同屬一個整頁捲動區', () => {
    const path = 'subpkg-trade/pages/detail/index'
    expect(read(path + '.wxml')).toMatch(
      /^<scroll-view class="trade-detail__scroll" scroll-y>[\s\S]*trade-exchange[\s\S]*trade-port-card[\s\S]*<\/scroll-view>\s*$/,
    )
    expect(read(path + '.wxss')).toMatch(/\.trade-detail__scroll\s*\{[^}]*\sheight:\s*100vh/)
  })

  it.each([
    ['subpkg-fleet/pages/index', 'battle-copy'],
    ['subpkg-trade/pages/popularity', 'major-event-detail'],
    ['subpkg-game-announcements/reminder', 'notice-reminder__sheet'],
    ['subpkg-maintenance/pages/work-orders', 'supplement-sheet'],
    ['components/officer-action-sheet', 'officer-action-sheet__panel'],
  ])('%s 使用原生縱向捲動區', (dir, panel) => {
    const wxml = read(dir + '/index.wxml')
    expect(wxml).toMatch(new RegExp('<scroll-view[^>]*scroll-y[^>]*class="[^"]*' + panel + '"'))
    expect(wxml).not.toMatch(/class="notice-reminder__overlay"[^>]*catchtouchmove/)
  })
})
