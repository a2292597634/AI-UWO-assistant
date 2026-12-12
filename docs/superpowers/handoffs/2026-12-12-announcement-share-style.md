# 公告分享按鈕樣式調整

- 原任務 ID 為 `phase-20261212-13390101-announcement-share-style`。本輪從遠端 main `a2b386b32cd5d60fd48e002ec798c9e3ff22e21f` 建立驗證工作樹及分支 `codex/phase-20261212-16064101-announcement-share-navy`，沿用新主線的公告寬表格橫滑提示。
- 第一輪淺底細邊及第二輪深銅色曾用於本地實拍。使用者看過三張生圖概念稿後選擇 A 海軍藍短牌。舊工作樹中的候選、頁面證據與交接草稿保留。
- A 方案採局部海軍藍底、細亮藍邊、暖白圖示與「分享」文字，定位在正文右下的上層。可見輪廓約 33 px 高，按鈕觸控區至少 44 px 高。原生轉發與公告 ID 跳轉沿用原功能。
- 新版號要求沿用使用者指示。同 AppID 最新可核驗的官方開發版回執為 1.1.15，這次選用新版本 1.1.16。
- 本輪狀態為 `ready`。微信開發者工具 SDK 3.18.2、390 × 753，三個公告場景通過；首屏及捲動到底實測熱區 81.3 × 44 px，座標一致。實拍能辨識海軍藍按鈕及新版寬表格橫滑提示。報告為 `artifacts/miniprogram-review/2026-12-12T081340386Z-bxwxtm/report.html`（本機）。改版前實拍另存於 `artifacts/miniprogram-review/2026-12-12T081016279Z-pqh1cu/report.html`。
- 完整 `npm run verify` 通過，包含 3881 項測試與 101 項資料契約。真機微信聊天的卡片收發仍待驗證。舊候選的四個修改文件逐一核對 SHA-256，均保持原位。
- 擬用提交訊息 `fix(game-announcements): 採用海軍藍分享按鈕`。使用者已授權提交、推送、PR 合併 main 及上傳開發版。整合 SHA、Verify 和官方回執留存在本機任務驗證目錄 `phase-20261212-16064101-announcement-share-navy` 的 `delivery.json`。
