import { readFileSync } from 'node:fs'

const priority = ['高風險', '重複', '一般']

// 只比對編號及標籤，避免歷史敘述、測試檔名和連結造成誤命中。
export function findLessons(markdown: string, queries: string[]): string[] {
  const keys = new Set(
    queries.flatMap((q) => {
      const key = q.trim().toLowerCase().replace(/\\/g, '/')
      return key.includes('/') ? [key] : key.split(/\s+/).filter(Boolean)
    }),
  )
  const hits: { title: string; score: number; rank: number }[] = []

  for (const block of markdown.split(/^### /m).slice(1)) {
    const [title, labels] = block.trim().split(/\r?\n\s*/, 2)
    const [id, level] = title.split(/[ ｜]/)
    const rank = priority.indexOf(level)
    if (rank < 0) continue
    const tags = [
      id.toLowerCase(),
      ...Array.from((labels ?? '').matchAll(/`([^`]+)`/g), (m) => m[1].toLowerCase()),
    ]
    let score = 0
    for (const key of keys) {
      if (tags.some((tag) => `/${key}/`.includes(`/${tag}/`))) score++
    }
    if (score) hits.push({ title, score, rank })
  }

  // 只取最符合的條目，同分時高風險優先，其次依原文順序。
  const best = Math.max(0, ...hits.map((hit) => hit.score))
  return hits
    .filter((hit) => hit.score === best)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map((hit) => hit.title)
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/workflow/lessons.ts')) {
  const results = findLessons(readFileSync('LESSONS.md', 'utf8'), process.argv.slice(2))
  if (results.length) console.log(results.join('\n'))
}
