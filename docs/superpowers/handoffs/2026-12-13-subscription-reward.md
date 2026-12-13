# 大流行與遊戲公告提醒的激勵影片

## 接手摘要

- 任務 `phase-20261213-17411301-subscription-reward`，2026-12-13 18:20 +08:00，本機 Codex。狀態為 blocked，待共享連線安全測試及真機驗收。
- 使用者要求兩個訂閱入口觀看廣告後才可新增訂閱。以使用者提供的流量主截圖及後台名稱為準，公告使用 `adunit-32c4d12ff2748431`，大流行使用 `adunit-0c96c266d2c6d94d`，兩者顯示已開啟。
- 微信 [激勵影片 API](https://developers.weixin.qq.com/miniprogram/dev/api/ad/wx.createRewardedVideoAd.html) 沒有設定秒數的參數。以 [onClose](https://developers.weixin.qq.com/miniprogram/dev/api/ad/RewardedVideoAd.onClose.html) 的 `isEnded === true` 判定，不能保證固定 30 秒。先顯示可取消的觀看提示，完整觀看後再由使用者點「確認訂閱」觸發[訂閱授權](https://developers.weixin.qq.com/miniprogram/dev/api/open-api/subscribe-message/wx.requestSubscribeMessage.html)。

## 候選身份與保護

- 17:41 +08:00 從遠端 main `d498b3b6289cd5038e74a12efce96853dd88290e` 建立獨立工作樹 `E:\UWO-worktrees\phase-20261213-17411301-subscription-reward`，分支 `codex/phase-20261213-17411301-subscription-reward`，繼續使用，未提交。固定新端聯結缺失，已核對實體倉庫及新 AppID。原有名鑒樣式修改保留。
- 復用相同鎖檔的 node_modules 與三張已發布的 staging PNG，依公告採集函數既有鎖檔離線恢復缺少的依賴。保留本機 `artifacts/miniprogram-review/`，其中 `subscription-verification/` 保存測試、獨立驗證日誌、補測場景和檔案雜湊。候選為上述基線加下列源碼、測試、場景及本文件與 HANDOFF 索引。

## 實作與決策

- 依維護手冊、Design Foundation 與小程序 HTML 驗收規範實作。新增 runtime 的 `subscription-ad-units.ts`，在既有廣告模組統一提示與確認。複用 `major-event-reminder-platform.ts` 的單頁廣告實例、失敗重試、嚴格回調與卸載清理，關閉分享替代頁。
- 更新大流行控制器與 popularity、公告 list 兩頁 TS／WXML。按流行、日程和詳情使用相同場次鍵，一次完整觀看解鎖該場尚有效的提醒時點。公告鎖定下一則及當前訂閱版本。拒絕授權可在同頁重試，成功後消耗，取消免廣告。未確認的資格只存於本頁，卸載後失效。
- 更新提醒控制器、頁面、平台及本地整合測試，新增 `tests/pages/announcement-reward.test.ts`，補兩個場景的 watchPaths。沿用現有雲端登記與取消協議，沒有新增網路例外或部署。這是新版按鈕限制，舊包或直接呼叫既有接口不受此限制，服務端無獨立驗簽。關聯長期決策無。

## 驗證與限制

- 紅測試重現原按鈕直接進入授權。兩個 ID 配置後，6 個專項檔案共 103 項測試通過。相關日誌見 `subscription-verification/compact-tests.log`。
- 第一次完整門禁遇到兩個 5 秒測試超時與公告採集缺少 cheerio，按原限制重跑三檔 76 項通過。初版主包超出預算約 42 位元組，合併提示函式並精簡文案後，含 32 KiB 預留共 1,992,183 位元組，未調寬預算。第二輪有三項 5 秒超時。公告採集依賴從本輪雲函數目錄移至 `artifacts/miniprogram-review/subscription-verification/node_modules`，避免留言板測試遞迴複製整份依賴。以 `NODE_PATH` 指向該目錄，四個用例檔按原時限 90/90 通過。Node 22.23.4 下獨立運行 `npm run verify` 退出碼 0（`subscription-verification/verify-isolated.log`）。266 個測試檔案共 3,898 項通過，另含 101 項資料契約，網路、素材、包體與唯讀生成均通過。沒有變更時限或鎖檔。
- 微信工具第一次視窗連線失敗，保留 `2026-12-13T094608186Z-kzagln`。SDK 首輪 final 首頁跳轉超時，保留 `2026-12-13T095215608Z-7eipge`，獨立重跑 `2026-12-13T095611380Z-zd7ise` 通過。大流行未開通場次的真實點擊在 `2026-12-13T100454062Z-4k11pe/report.html`，實拍至「觀看廣告後訂閱」即停止，沒有點擊廣告。開發者工具 SDK 3.18.2，346 × 714，既有端點未獨立綁定編譯包。
- 精簡後的頁面迭代 `2026-12-13T100413159Z-0hwc0p` 通過。完整批次 `2026-12-13T100506493Z-809blm` 與 `2026-12-13T100759526Z-an989v` 在矩陣轉日程查詢 `.journey__event` 時超時，狀態 blocked；公告及按流行通過。原矩陣場景獨立重跑 `2026-12-13T101312239Z-t728fo/report.html` 通過。完整門禁結束後再次單獨執行 final，`2026-12-13T101944991Z-jbmw7f/report.html` 中 5/6 通過，僅無模板場景 blocked。總覽見 `subscription-verification/index.html`。新端共享連線禁止舊版無模板 fixture，見 `tools/miniprogram-review/fixtures.ts`，未解除保護。截圖來源 SHA-256 `338e3219fee63fc5f0c949f82e15a41c10b92d16eecf622c01efa647b83896f5`，本輪未變。
- 未做乾淨 checkout、遠端 CI、真機廣告與原生訂閱、真雲寫入和通知實收。沒有更改後台設定。

## 授權與後續

- 僅獲本地實施授權。提交、推送、合併、上傳、部署及發布均未執行，需另行確認。擬用提交訊息 `feat(reminders): 大流行與遊戲公告完整觀看激勵廣告後確認訂閱`。
- 接手先核對分支、雜湊與報告。待新端安全測試支援後重跑受阻場景。真機驗收需用正確 AppID，確認兩個入口先取消、提前關閉、完整觀看、拒絕重試、接受後登記與取消、通知實收；實際廣告供應及首次組件審核以微信後台為準。

- 2026-12-13 18:23 +08:00 使用者已確認提交、推送、PR 合併至 main 及上傳微信開發版供手機測試。未授權變更體驗版、送審、正式發布或雲函數部署。實際整合與上傳結果另見同任務的本機交付記錄。
