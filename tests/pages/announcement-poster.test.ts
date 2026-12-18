import { describe, it, expect } from 'vitest'
import { posterLines } from '../../miniprogram/subpkg-game-announcements/pages/detail/poster'
describe('公告海报排版', () => {
  it('保留繁体原文和完整码点，超长标题在最后一行省略', () => {
    const width = (line: string) => Array.from(line).length * 10
    expect(posterLines('臨時維護公告', width, 30, 2)).toEqual(['臨時維', '護公告'])
    expect(posterLines('臨時維護🌊公告', width, 30, 2)).toEqual(['臨時維', '護🌊…'])
  })
})
