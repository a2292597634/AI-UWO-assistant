import type { RuntimeTradeGoodIndexEntry } from '../../contracts/runtime-data'
import { normalizeSearchText } from '../../domain/search-text'

export interface TradeQueryCriteria {
  searchText: string
  categoryId: string | null
}

export const queryTradeGoods = (
  entries: readonly RuntimeTradeGoodIndexEntry[],
  criteria: TradeQueryCriteria,
): RuntimeTradeGoodIndexEntry[] => {
  const searchText = normalizeSearchText(criteria.searchText)

  return entries.filter((entry) => {
    if (criteria.categoryId !== null && entry.categoryId !== criteria.categoryId) {
      return false
    }

    if (searchText === '') {
      return true
    }

    return [entry.name, ...entry.searchAliases].some((value) =>
      normalizeSearchText(value).includes(searchText),
    )
  })
}
