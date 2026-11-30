import { sourceDeltas, targetCharacters } from '../generated/search-variants'

const searchCharacters = new Map<string, string>()
const sources = sourceDeltas[Symbol.iterator]()
const targets = targetCharacters[Symbol.iterator]()
let codePoint = 0
for (const delta of sources) {
  // 還原生成器保存的碼位間距；~ 後一個 Unicode 字元為完整原字。
  codePoint =
    delta === '~' ? sources.next().value!.codePointAt(0)! : codePoint + delta.charCodeAt(0) - 32
  searchCharacters.set(String.fromCodePoint(codePoint), targets.next().value!)
}

/** 將查詢與候選文字轉為同一種字形，只用於比較。 */
export function normalizeSearchText(value: string): string {
  const text = value.normalize('NFKC').trim().toLowerCase()
  let normalized = ''
  for (const character of text) {
    normalized += searchCharacters.get(character) ?? character
  }
  return normalized
}
