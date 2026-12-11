# 遊戲公告第一期實作計畫

**目標**　從 LINE Games 繁中公告欄定時同步到新端 CloudBase，小程序提供倒序列表、標題及正文搜尋、圖文詳情。

**架構**　`game-announcements-sync` 由可信 Timer 觸發，從官網讀取資料並寫入伺服器專用集合。`game-announcements` 只提供分頁查詢和詳情。UI 透過專用 runtime service 呼叫既有共享客戶端。

- [x] 建立採集和同步測試。固定官方文章 ID、絕對發布時間、正文結構及來源圖片契約，涵蓋重複 ID、官方改稿、網路失敗、寫入競態和非可信觸發。
- [x] 實作 `cloudfunctions/game-announcements-sync`。從 `notice_tw` 取樣本與真實資料，集中限制來源、解析正文、處理有界抓取與重試。以 ID 原子寫入，保留已成功資料。
- [x] 建立查詢契約測試。搜尋使用標題與正文的常值關鍵字。固定依 `publishedAt DESC, _id DESC` 分頁，返回列表摘要及按 ID 讀取的詳情。
- [x] 實作 `cloudfunctions/game-announcements` 與 `miniprogram/runtime/game-announcements-service.ts`。僅為新端允許固定函數名，驗證入參及返回資料，限制圖片來源。
- [x] 新增首頁入口、獨立分包列表與詳情。在列表頂部提供搜尋、清除及錯誤／空結果提示，回復分頁時以搜尋請求代數防止舊回覆覆蓋。正文保留圖文閱讀層級。
- [ ] 完成官網唯讀整合檢查、靜態契約、完整門禁和正式模擬器。驗證後按具體授權建立新端雲集合、部署函數、開定時觸發器並讀回同步內容。獨立記錄尚未執行的真雲及真機驗收。
- [ ] 第一期跑通後核對新 AppID 的真實公告訂閱模板、欄位和可用類型，再記錄提醒接入需要的接口與發送授權。

基線及使用者授權見[任務交接](../handoffs/2026-12-11-game-announcements.md)。本期不得改變已有共享功能或提交／推送未確認變更。
