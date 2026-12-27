import { expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
const tool = 'tools/release/prepare-announcement-files.mjs'
const now = 1798372800000
const row = {
  _id: '1796885370428028800',
  title: '維護公告',
  publishedAt: now - 10000,
  checkedAt: now - 1000,
  firstSeenAt: now - 2000,
  body: [{ type: 'text', text: '內容' }],
}
it('離線轉出歷史資料，公開和私有檔案分開，原始欄位不外流，不得覆寫或把授權檔當公告', () => {
  const dir = mkdtempSync(join(tmpdir(), 'news-files-'))
  try {
    const input = join(dir, 'export.ndjson'),
      output = join(dir, 'files')
    function run() {
      return spawnSync(process.execPath, [tool, input, output, String(now)], { encoding: 'utf8' })
    }
    writeFileSync(input, JSON.stringify({ _id: 'actor', openid: 'x', state: 'pending' }))
    expect(run().status).toBe(1)
    expect(existsSync(output)).toBe(false)
    writeFileSync(input, JSON.stringify({ ...row, openid: 'private-value' }) + '\n')
    const generated = run()
    expect(generated.status, generated.stderr).toBe(0)
    const receipt = JSON.parse(generated.stdout)
    expect(receipt.articles).toBe(1)
    expect(receipt.pending).toBe(0)
    const read = (path: string) => JSON.parse(readFileSync(join(output, path), 'utf8'))
    expect(read('announcement-private/state.json').pending).toEqual([])
    const { current } = read('announcements/v1/version.json')
    expect(read('announcements/v1/list-' + current + '.json').items[0]).toEqual({
      id: row._id,
      title: row.title,
      publishedAt: row.publishedAt,
      contentRevision: expect.any(String),
    })
    expect(run().status).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
