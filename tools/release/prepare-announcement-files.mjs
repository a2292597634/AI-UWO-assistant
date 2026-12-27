// 僅離線建立切換基線。輸入為完整 game_announcements 匯出，不連雲端或產生任何投遞。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import pipeline from '../../cloudfunctions/game-announcements-sync/static.js'

async function main() {
  const [input, output, stamp] = process.argv.slice(2)
  if (process.argv.length !== 5 || !/^[1-9]\d{12}$/.test(stamp)) throw Error('參數無效')
  const raw = readFileSync(input, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
  const rows = raw.startsWith('[')
    ? JSON.parse(raw)
    : raw
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
  const files = new Map()
  await pipeline.seed(
    {
      put: async (path, data) => {
        const name = path.startsWith('private/')
          ? 'announcement-' + path
          : 'announcements/v1/' + path
        files.set(name, Buffer.from(JSON.stringify(data)))
      },
    },
    rows,
    Number(stamp),
  )
  const index = JSON.parse(files.get('announcements/v1/version.json'))
  const state = JSON.parse(files.get('announcement-private/state.json'))
  if (index.current !== state.current || state.pending.length || files.size !== rows.length + 5)
    throw Error('快照筆數或版本錯誤')
  mkdirSync(output)
  let bytes = 0
  const digest = createHash('sha256')
  for (const name of [...files.keys()].sort()) {
    const data = files.get(name)
    const destination = join(output, name)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, data, { flag: 'wx' })
    if (!readFileSync(destination).equals(data)) throw Error('檔案回讀失敗')
    bytes += data.length
    digest.update(name).update('\0').update(data).update('\0')
  }
  process.stdout.write(
    JSON.stringify({
      articles: rows.length,
      pending: 0,
      files: files.size,
      bytes,
      current: index.current,
      sha256: digest.digest('hex'),
    }) + '\n',
  )
}

try {
  await main()
} catch {
  process.stderr.write(
    '轉出失敗。請核對匯出的公告內容、全新輸出目錄與基線毫秒時間。請勿發布不完整目錄。\n',
  )
  process.exitCode = 1
}
