import { describe, expect, it } from 'vitest'
import { buildAnnouncementBlocks } from '../../miniprogram/subpkg-game-announcements/pages/detail/article-blocks'
import type { ArticleNode } from '../../miniprogram/runtime/game-announcements-service'

describe('公告正文區塊', () => {
  it('讓巢狀寬表格獨立捲動，保留上下文與跨欄資料', () => {
    const before: ArticleNode = { name: 'strong', children: [{ type: 'text', text: '表格前' }] }
    const after: ArticleNode = { type: 'text', text: '表格後' }
    const table: ArticleNode = {
      name: 'table',
      children: [
        {
          name: 'tbody',
          children: [
            { name: 'tr', children: [{ name: 'th', attrs: { rowspan: '2' } }, { name: 'th' }] },
            { name: 'tr', children: [{ name: 'td', attrs: { colspan: '4' } }] },
          ],
        },
      ],
    }
    const wrapper = { name: 'div', attrs: { style: 'text-align:center;' } }

    expect(buildAnnouncementBlocks([{ ...wrapper, children: [before, table, after] }])).toEqual([
      { key: 0, kind: 'content', nodes: [{ ...wrapper, children: [before] }] },
      { key: 1, kind: 'table', nodes: [table], minWidth: 340 },
      { key: 2, kind: 'content', nodes: [{ ...wrapper, children: [after] }] },
    ])
  })
})
