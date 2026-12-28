# 兌換頁官方禮包指引

## 接手摘要

- 任務 phase-20261228-09295801-coupon-official-guide，Codex，2026-12-28 09:52 +08:00。狀態 ready。使用者提供拒審截圖，要求在遊戲禮包領取頁提供官方啟用與兌換網址和詳細路徑。已完成本機驗收。後續授權整合與開發版上傳，送審另行確認。
- 以[國際服繁中官網](https://uwo.floor.line.games/tw/main)的「兌換券」選單確認[官方表單](https://coupon-front.line.games/sbc/UWOGL)。2026-12-28 繁中 GET 回應 200，核對伺服器、船團名稱、兌換券代碼和確認按鈕。未提交真實資料。

## 候選身份與保護

Dell 固定入口與遠端 main 開工時同為 a02b36c5a23972c355bf38e376de513198af7b84。按 [D-0017](../../../DECISIONS.md#d-0017) 從乾淨主線建立 E:/UWO-worktrees/phase-20261228-09295801-coupon-official-guide，分支 codex/phase-20261228-09295801-coupon-official-guide。固定入口及私有設定未改。保留工作樹與 ignored 依賴、測試素材和截圖。Dell 本機證據位於 E:/AI-UWO-verification/phase-20261228-09295801-coupon-official-guide。inputs.sha256 列出十個未提交檔案，另有本記錄和 HANDOFF.md。小程序指紋 b3a71cf6f324a2cf31ef05f2064856ab5d1e50de72616450f1d02fbb44d8b6d9。

## 實作與決策

遵循[介面規範](../specs/2026-08-09-design-foundation-design.md)及[頁面驗收](../specs/2026-09-16-miniprogram-review-html-report-design.md)。兌換碼頁 WXML、WXSS 在所有狀態的表單與結果前常駐兩個可選取網址及三步操作。按[兌換架構](../../architecture/coupon-redemption-cloudbase.md)僅允許此頁兩行精確靜態文字，其他路徑、網路 API、資源屬性及查詢參數仍受檢查。未新增聯網、剪貼簿或跳轉 API。既有兌換、廣告和雲函數不變。

## 驗證與限制

- red.log 先見兩項預期失敗，首輪啟動模擬器逾時，初次架構掃描逾時。維持時限重跑 233 項通過，另核對 SDK 3.18.3 與首頁真實元素。兩輪迭代見本機 iterate.log、iterate2.log。empty-final.png 為無玩家狀態，390 × 753 首屏網址及步驟完整。
- 首輪 final 六場景通過但 Vitest 子進程退出，保留 final.log。重跑 devtools:changed --mode final 通過，工作樹 artifacts/miniprogram-review/2026-12-28T014520195Z-nb1ptu/report.html 共六個場景與十二張已綁定截圖。npm run verify 通過，322 檔 5,204 項測試、13 檔 105 項資料契約及網路、體積、素材、生成檢查均通過。見 final2.log 與 final2.exit.json。
- 未驗獨立乾淨副本、遠端 CI、其他尺寸、iOS／Android 長按複製、真實廣告、兌換或領取。未代選平台回覆、送審、發布或部署。重新送审说明草稿.txt 僅本機保存，不保證審核結果。

## 授權與後續

使用者其後授權提交、推送、合併並上傳開發版，結果以 PR 和本機 release 目錄回執為準。擬用提交訊息為「fix(coupon): 在兌換頁顯示官方禮包網址與啟用步驟」。接手先讀 AGENTS、HANDOFF 及本記錄，核對檔案與驗收指紋。L-09 仍適用，結果不明不自動重送。
