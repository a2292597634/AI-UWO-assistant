import { searchCharacterVariantRows } from './search-character-variants'

/** 依實際可搜尋字形選取對應組，讓同一組的查詢異體也可命中。 */
export function buildSearchVariants(searchableTexts: readonly string[]): {
  sourceDeltas: string
  targetCharacters: string
} {
  const characters = new Set(searchableTexts.join('').normalize('NFKC'))
  const pairs = searchCharacterVariantRows.flatMap((row) => row.split(' '))
  // 即使索引內只有某一個繁體異體，該字形、簡體及其他繁體異體也屬同一組。
  for (const pair of pairs) {
    const [source, target] = pair
    if (characters.has(source)) characters.add(target)
  }

  let previousCodePoint = 0
  let sourceDeltas = ''
  let targetCharacters = ''
  for (const pair of pairs) {
    const [source, target] = pair
    if (!characters.has(target)) continue
    const codePoint = source.codePointAt(0)!
    const delta = codePoint - previousCodePoint
    // 常見的小間距用一個可列印 ASCII 字元表示；~ 後保存完整原字。
    sourceDeltas += delta < 94 ? String.fromCharCode(32 + delta) : `~${source}`
    targetCharacters += target
    previousCodePoint = codePoint
  }
  return { sourceDeltas, targetCharacters }
}
