# 首頁、公告與配隊多渠道分享

## 接手摘要

- 任務 ID 為 phase-20261218-15410001-multi-share。2026-12-18 16:40 +08:00 由 Codex 更新。狀態 ready。M 版已通過本機門禁並上傳新端開發版 1.1.30，待真機驗收。
- 範圍為首頁、單篇公告、冒險與戰鬥配隊。頁面分享、圖片分享、保存與掃碼落地分開驗證。首頁只保留原生選單。使用者選定官網 M 聖誕活動畫面。
- 下一步查閱最終報告，核對外部授權與實機驗收安排。

## 候選身份與保護

- 本機獨立工作樹，分支 codex/phase-20261218-15410001-multi-share。15:41 由 origin/main 59b8122eb232bb6d8ed3d4df021dcc89e74d6858 建立，開發版上傳時未提交。固定入口的 .codex/config.toml、名鑑樣式和 .agents/ 保持原狀，其他任務分支獨立保留。
- 保留工作樹、三份依 manifest 預檢的 staging PNG、鎖檔還原的依賴與 artifacts/miniprogram-review/。以任務 ID 命名的本機證據目錄內含 covers/、候選清單 candidate.json 及各階段日誌。公告同步測試依賴位於工作樹父目錄下的 node_modules，避免複製 cloudfunctions 的測試帶入依賴。

## 實作與決策

- 已讀[介面設計](../specs/2026-08-09-design-foundation-design.md)及[頁面驗收](../specs/2026-09-16-miniprogram-review-html-report-design.md)，關聯 [D-0011](../../../DECISIONS.md#d-0011)。
- 首頁聊天封面 500 × 400，朋友圈 240 × 240。兩輪生成圖及商店候選未採用。選用 [國際服官網](https://uwo.floor.line.games/tw/main) 的 [2026 年 12 月聖誕活動橫幅](https://static.pcs.line.games/banner/gamesite/GAMESITE_MAIN_TOP_BANNER/202612/gamesite_1796772436898.mp4) 第 1 秒，以左上 (1310,0) 擷取 525 × 420 畫面，保留人物與禮盒。公開使用授權尚未核實。素材流程同時優化配隊底板 JPEG，尺寸不變。直接放入主包曾超出預算，已改走既有 UI 生成與清單校驗。
- 公告分享選單與長圖預覽共用底部元件。用 ID 跳轉，掃碼解析 scene。朋友圈單頁無登入態時，若無法讀取正文則僅標示分享標題預覽，完整小程序按 ID 重讀，未放寬身分檢查。
- 客戶端沿用 game-announcements-service.ts 的既有函數。game-announcements 的 shareCode 只用新端身分及現有 ID，兩個配隊目標均不含玩家資訊。wxacode.getUnlimited 只申請正式版路徑。服務不可用時顯示搜尋提示，避免使用舊端碼。

## 驗證與限制

- 紅測試覆蓋未開啟首頁選單、缺少朋友圈回調、無效場景、制碼權限和圖片輸出。首次資產預檢缺三張 PNG，已用本地既有副本恢復並預檢。初測等待場景計數更新為 27，拷貝公告依賴導致的探測包測試逾時已隔離，兩者與公告測試共 58 項通過。
- 兩次 iterate 的本機報告為 2026-12-18T074830475Z-1cz1fu、2026-12-18T075207974Z-buyloh。開發者工具檢視公告分享選項與無碼海報。實際候選以最終報告和清單為準。
- 首輪 final（2026-12-18T075322974Z-w7chom）在兩個 WXSS 格式檢查失敗，已修正。C 盤 junction 下執行另有路徑保護及動態匯入錯誤，已改用同一工作樹的 E 盤實體路徑，未修改保護。商店圖版與 M 版分開驗收。
- 配隊原繪圖程式只識別舊網域。實際套用配隊發現頭像與技能均顯示占位圖，已改為與主資料 store 登記的完整圖址比對。主包、新舊端身分及網路白名單均未放寬。未更換遊戲名稱和技能。
- M 版 iterate 報告 [2026-12-18T080715404Z-eacynq](../../../artifacts/miniprogram-review/2026-12-18T080715404Z-eacynq/report.html) 通過。預設場景內的配隊截圖有恢復草稿彈窗，不能單靠該圖判斷。以 SDK 3.18.3、390 × 753 另跑 M-check/check.cjs，臨時隔離 getStorageInfoSync 和 setStorageSync，結束還原。實點新增目標、選擇、計算、應用、分享、直接生成、滾動及關閉。兩種長圖已見真實頭像、技能圖示和無碼搜尋說明。獨立視圖與日誌見本機證據 real-fleet/index.html、M-check/run.log，離線權限測試見 code-check.log。
- 最終版 [M 版 HTML 報告](../../../artifacts/miniprogram-review/2026-12-18T080816673Z-eneaw2/report.html) 已開啟核對，14 個場景與 34 張截圖，頁面與倉庫檢查通過。npm run devtools:changed -- --mode final 退出碼 0，內含 npm run verify，4060 項測試、105 項資料契約、2362 個 manifest 素材、網路和唯讀生成檢查通過。主包含工程預留估計 1944.1 KiB，上限 1945.6 KiB。主資料 0 錯誤，工具列 5305 個待複核項，未改角色或技能資料。詳見本機 finalM.log。門禁後僅補齊交接文件與索引，另跑格式和連結核對。
- 乾淨提交、遠端 CI、新端真機轉發、手機相冊、正式版碼掃描、QQ 群落地及雲端制碼未驗。使用者已在既有版本實測公告能發到 QQ 群，本候選仍需核對同一手機、同一群中首頁和公告兩種卡片。

## 授權與後續

- 使用者確認本地實施，另同意僅在本地增加新端公告函數制碼權限與測試。其後使用者要求先上傳小程序真機驗證。16:40 使用者另確認提交、推送並經 PR 合併至 main。整合結果以 GitHub PR 及 Verify 記錄為準。未授權設定體驗版、部署、送審、發布或代發任何訊息。
- 擬用提交訊息為「feat(share): 擴展首頁、公告與配隊分享渠道」。核對 L-02 兩個公告 ID，若另獲部署授權，先比較與備份線上新端函數及權限，再核對正式小程序碼分別落地到公告與兩種配隊。需先確認正式包已能解析公告 scene。

## 2026-12-18 16:35 +08:00　開發版 1.1.30

- 依使用者「先上传小程序我真机验证」上傳已驗收的 M 版開發候選。check-target 正確識別新端，任務分支未提交，回報 BRANCH_MISMATCH 和 UNCOMMITTED_CHANGES，正式主線門禁未通過。未修改檢查器、未整合其他配隊分支，不含 1.1.29 獨有變更。
- 開發者工具 CLI upload 退出碼 0 並返回成功，總包 7645399 bytes，主包 1838928 bytes。上傳前後與 M 版驗收指紋一致，候選 SHA-256 為 0b3a3e0c2e90268952db438351e7248d229e636bd53f5946d6b0a5475abee18a。微信正式版前後均為 1.1.24，開發版及體驗版即時清單未讀回。選號依同 AppID 最近本機回執 1.1.29 順延。
- 僅本機證據見前述目錄的 upload-request.json、upload-official-receipt.json、upload-verified.json 及 formal-after.json。未部署制碼，先驗證首頁右上角分享至 QQ 群、微信、朋友圈及公告和配隊圖片。保留 candidate.json 為上傳前清單，交接文件與索引於上傳後另補記。
