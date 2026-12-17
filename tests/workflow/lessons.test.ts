import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findLessons } from '../../tools/workflow/lessons'

const index = readFileSync('LESSONS.md', 'utf8')

const sample = [
  '### L-01 一般｜先查來源',
  '`公告` `資料`',
  '歷史背景含另一個詞：報表。',
  '### L-02 重複｜確認邊界',
  '`公告` `公告寬表` `寬表` `pages/detail`',
  '### L-03 高風險｜確認授權',
  '`公告` `授權`',
  '### L-04 重複｜別漏了明暗兩態',
  '`公告` `主題`',
  '### L-05 已替代｜不再適用的舊做法',
  '`公告` `舊做法`',
].join('\r\n')

describe('按需查經驗', () => {
  it('只取最相關的交集，不輸出原文或湊滿三條', () => {
    expect(findLessons(sample, ['公告', '寬表', '寬表'])).toEqual(['L-02 重複｜確認邊界'])
  })

  it('按路徑段匹配，兼容 Windows 及倉庫相對路徑，不誤中同名前綴', () => {
    expect(findLessons(sample, ['E:\\UWO\\pages\\detail\\index.wxss'])).toEqual([
      'L-02 重複｜確認邊界',
    ])
    expect(findLessons(sample, ['pages/detail/index.ts'])).toHaveLength(1)
    expect(findLessons(sample, ['pages/detail-old/index.ts'])).toEqual([])
  })

  it('空查詢、無關字詞、只存在於原文的用詞與已替代做法都不帶出清單', () => {
    for (const q of [[], ['  '], ['.*'], ['報表'], ['舊做法']]) {
      expect(findLessons(sample, q)).toEqual([])
    }
  })

  it('同分按風險排序，最多三條，也可以按編號精確查找', () => {
    expect(findLessons(sample, ['公告', '授權'])).toEqual(['L-03 高風險｜確認授權'])
    expect(findLessons(sample, ['l-01'])).toEqual(['L-01 一般｜先查來源'])
    expect(findLessons(sample, ['公告'])).toEqual([
      'L-03 高風險｜確認授權',
      'L-02 重複｜確認邊界',
      'L-04 重複｜別漏了明暗兩態',
    ])
  })

  it('相同查詢詞重複輸入不會改變排序', () => {
    expect(findLessons(sample, ['公告', '寬表', '授權', '寬表'])).toEqual([
      'L-03 高風險｜確認授權',
      'L-02 重複｜確認邊界',
    ])
  })

  it('僅傳入一個帶空格的查詢仍能定位公告分享，保留空格路徑的層級', () => {
    expect(findLessons(index, ['公告 分享'])).toContainEqual(expect.stringMatching(/公告分享/))
    expect(findLessons(sample, ['E:\\AI UWO assistant\\pages\\detail\\index.ts'])).toHaveLength(1)
  })

  it('新任務只給簡體詞或真實檔案路徑也能查到主線的公告提醒', () => {
    const matches = findLessons(index, ['订阅'])
    expect(matches).toContainEqual(expect.stringMatching(/訂閱.*授權/))
    expect(matches.length).toBeLessThanOrEqual(3)
    expect(
      findLessons(index, ['miniprogram/subpkg-game-announcements/pages/detail/index.wxml']),
    ).toContainEqual(expect.stringMatching(/公告.*(浮|按鈕)/))
  })

  it('按完整檔名或常見簡體詞能找到上傳前的目標核對', () => {
    for (const query of ['上傳', '微信上传', '小程序上传', 'tools/release/check-target.ts']) {
      expect(findLessons(index, [query])).toContainEqual(expect.stringMatching(/上傳.*AppID/))
    }
  })

  it('實際索引的每個有效編號與至少一個查詢標籤均可定位，無重號或失聯條目', () => {
    const seen = new Set<string>()
    for (const block of index.split(/^### /m).slice(1)) {
      const [title, labels] = block.trim().split(/\r?\n\s*/, 2)
      const id = title.split(' ')[0]
      expect(id).toMatch(/^L-\d+$/)
      expect(seen.has(id), id).toBe(false)
      seen.add(id)
      if (title.startsWith(id + ' 已替代｜')) {
        expect(findLessons(index, [id])).toEqual([])
        continue
      }
      expect(findLessons(index, [id])).toEqual([title])
      const keys = [...labels.matchAll(/`([^`]+)`/g)].map((m) => m[1])
      expect(
        keys.some((key) => findLessons(index, [key]).includes(title)),
        id,
      ).toBe(true)
    }
  })

  it('經驗來源及複製到交接目錄後的模板連結可用', () => {
    const template = readFileSync('docs/development/task-record-template.md', 'utf8')
      .split('```markdown')[1]
      .split('```')[0]
    for (const [root, content] of [
      ['.', index],
      ['docs/superpowers/handoffs', template],
    ]) {
      for (const [, target] of content.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
        if (!/^https?:/.test(target)) expect(existsSync(resolve(root, target)), target).toBe(true)
      }
    }
  })
})
