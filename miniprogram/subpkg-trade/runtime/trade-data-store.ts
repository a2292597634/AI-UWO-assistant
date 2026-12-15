/**
 * 貿易品分包 Data Store。
 *
 * 搜尋頁與詳情頁共用這個入口，不直接從頁面 require 生成資料。
 */

import type {
  RuntimeTradeGoodIndexEntry,
  RuntimeTradeReference,
} from '../../contracts/runtime-data'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const _tradeReference = require('../trade-reference') as RuntimeTradeReference

export function getTradeGoods(): readonly RuntimeTradeGoodIndexEntry[] {
  // 時刻表只使用參照表，交易品清單由首次查詢按需載入。
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../trade-goods') as RuntimeTradeGoodIndexEntry[]
}

export function getTradeReference(): RuntimeTradeReference {
  return _tradeReference
}
