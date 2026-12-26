# 配隊登入按鈕

## 接手摘要

- 任務 `phase-20261226-12235201-fleet-login-style`，Codex，2026-12-26 14:04 +08:00，ready。使用者指出開發版 1.1.46 戰鬥和冒險配隊的「登入」樣式與既有按鈕不一致。
- 兩頁都使用共用配置欄。沿用 [D-0018](../../../DECISIONS.md#d-0018)，依使用者追加要求改為「配置登入」，保留航海小圖與緊湊排列，不動身分驗證、載入、儲存與分享行為。保留登入中禁用與文字提示，移除窄按鈕內的轉圈圖示。

## 候選身份與保護

- Dell 工作樹 `E:/UWO-worktrees/phase-20261226-12235201-fleet-login-style`，分支 `codex/phase-20261226-12235201-fleet-login-style`。12:23 從本機與遠端一致的 main `4b1a00d23f1a91f477e5b049f407b1cb94ef5f8a` 建立。保留固定入口與其私有設定，保留上輪工作樹與已上傳的 1.1.46 工程。
- 未提交變更涵蓋共用 config-bar、兩個配隊頁的 WXML 和 WXSS、共用及頁面回歸測試、兩份登入驗收場景、交接索引與本記錄。候選檔案清單和雜湊見本機 `E:/AI-UWO-verification/phase-20261226-12235201-fleet-login-style` 的 files.json。保留該目錄、工作樹、node_modules、data/assets/staging 與 artifacts/miniprogram-review，不清理或歸檔。

## 初版（已由同一工作樹的下方修訂取代）

- 依[設計規範](../specs/2026-08-09-design-foundation-design.md)、[頁面驗收規範](../specs/2026-09-16-miniprogram-review-html-report-design.md)及 L-04。舊按鈕用主要操作樣式撐滿配置區。改為在原區域居中，與「分享」共用外觀 112 × 64 rpx、點擊高度 88 rpx、字級 22 rpx 及描邊、間距、圓角。
- 未改全域設計、資料、依賴、網路規則及雲端。沿用既有規格，無新增長期決策。

## 初版驗證與限制

- red.txt 中新增的樣式檢查在舊版失敗，green.txt 中兩檔 96 項通過。開發者工具 doctor 通過。兩頁[首屏對照](../../../artifacts/miniprogram-review/2026-12-26T042627116Z-5v0foo/report.html)可比較，見本機「配隊登入按鈕對照.html」及 measurements.json。SDK 3.18.3、390 × 753 視窗，縮放截圖為 323 × 699，兩個按鈕的可見高度同為 28 像素，上下邊緣對齊，取樣寬度因像素取整相差 1。
- 隔離資料延遲六秒的[登入狀態補測](../../../artifacts/miniprogram-review/2026-12-26T042915988Z-lcjwno/report.html)使用證據目錄下的工具副本，登入中文字完整，位置不變。
- 首輪 [final](../../../artifacts/miniprogram-review/2026-12-26T042653549Z-ml599w/report.html) 的頁面通過，維護工具 ESLint 路徑測試超過 5 秒。沿用原時限單獨復測通過，見 retry-maintenance.txt。重跑 [final 全部場景與驗證](../../../artifacts/miniprogram-review/2026-12-26T043551334Z-fbza6v/report.html) 退出 0，9 個場景與 32 張截圖，來源穩定，啟動已綁定。指紋 `7554fb1b7c1ae17b7d9197a3f79cc6577b69dc404e1686d6e7b522a0209568b3`。Node 22 的 npm run verify 通過，315 檔 5099 項與 13 檔 105 項資料契約均通過，見 final-retry.txt。
- 未驗其他視口、真機、真雲、乾淨提交副本及遠端 CI。

## 第二版　航海圖示與配置登入

- 初版檔案清單和補丁保存於 first-style。使用者選擇保留航海小圖，左側沿用首頁戰鬥艦船與冒險望遠鏡，摘要分兩行。右側深色「配置登入」與描邊「分享」靠右並排，間距 12rpx。等待時仍顯示「登入中」，清單排序與點擊動作不變，已登入時配置名稱優先，套數和狀態其次。
- 兩頁從 config-bar/fleet-context.wxss 引入相同的插槽樣式，覆寫微信原生按鈕的左右自動外邊距。禁用色只繪於可見按鈕內。字色和背景的對比值見 contrast.json。Impeccable 版面檢查及變更掃描未報項目，WXML／WXSS 以微信實際渲染為準。
- 先前兩字版的 layout-final.txt 通過頁面檢查後，新增測試的檔名類型錯誤令倉庫檢查中止。改用通用檔案讀取函數後，layout-type.txt 與 layout-tests2.txt 通過。改名期間中止兩字版重跑，未計通過。最終四字版新增 WXML、讀屏名稱檢查與兩個實頁文字斷言，見 label-red.txt、label-green.txt 和 label-specific.txt，後者 7 檔 417 項通過。
- [配置登入首屏](../../../artifacts/miniprogram-review/2026-12-26T051322946Z-wayccm/report.html)及本機「配隊配置登入對照.html」可核對兩頁新舊畫面。label-measurements.json 分別記錄舊圖與新圖的像素邊界，模擬器顯示比例不同，僅同張圖內比較按鈕。
- 四字版[最終報告](../../../artifacts/miniprogram-review/2026-12-26T051354498Z-7aap0b/report.html)與 label-final.txt 已核對。devtools:changed --mode final 退出 0，15 個場景、57 張截圖，來源穩定且啟動已綁定。工程指紋 `1ff7a8aac1aeb0ea8abc72db6b84fe5ddcb68dd4decc7d461cd6e99d8315d732`。Node 22.23.4 的 npm run verify 通過，315 檔 5100 項和資料契約 13 檔 105 項，另含包體、網路、素材與只讀生成檢查。
- 微信開發者工具 2.02.2612142、SDK 3.18.3。兩頁均於 390 × 753 點選「配置登入」，另分頁驗證 346、375、393、412、430、744 像素寬度，見 label-viewports.json 及各報告。原機型已恢復。隔離驗收工具副本另做[六秒等待、十套配置和三十字長名稱](../../../artifacts/miniprogram-review/2026-12-26T052110072Z-iawjxq/report.html)。未驗 320 寬、真機、真雲、系統放大或讀屏實際朗讀、乾淨提交副本及遠端 CI。

## 2026-12-26 13:42 上傳準備

- 固定入口與遠端 main 均為 4b1a00d，仍對應 1.1.46。已核實上次開發版回執、本批 14 個檔案及最終驗收指紋，後續僅更新交接及索引。規格複審無缺漏，規範複審無阻斷。「需要重新檢查」沿用原頁 danger 色，建議後續改 warning。圖示測試按頁面陣列位置判斷，後續可改為明確映射。
- 微信登入有效，官方正式版 1.1.40。未讀回開發、體驗與審核清單，1.1.47 為候選。已在本機證據目錄 release/project 準備獨立 main 副本與鎖檔依賴。尚未整合，勿上傳舊副本。接續時先查 release 內的紀錄，確認授權與版本，整合後同步 main 並嚴格核對來源及 CI，再執行一次上傳。

## 授權與下一步

- 使用者已要求上傳含「配置登入」的開發版，14:04 已授權本批提交、推送、建立 PR，審查與 CI 通過後合併。擬用提交訊息為 `fix(fleet): 整理配隊工具列並標明配置登入`。接手先核對 [HANDOFF](../../../HANDOFF.md)、工作樹、候選檔案及報告，依授權處理。前次授權已完成 1.1.46 交付，本輪結果查對應分支 PR 及本機 release/交付.md。核對上傳回執，避免重傳。未授權設體驗版、送審、發布或部署。
