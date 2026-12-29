# 戰鬥與冒險配隊激勵廣告

## 接手摘要

- 任務 `phase-20261229-21240401-fleet-ad-recovery`，2026-12-29 21:46 +08:00，Dell Codex。狀態 ready，本機實作與驗收完成，未提交。
- 使用者回報約 20:50 冒險自動配隊點「看廣告計算」出現通用提示，另有兩個微信號可彈出廣告。缺少當次原始錯誤碼、玩家版本與微信填充資料。模擬 1004 僅為可重現的分支。
- 本輪獲准實施預載、暫時失敗重試與錯誤提示。核對兩個配隊頁、共用播放及獎勵條件，保留兌換與訂閱原有策略。
- 下一步為取得提交確認。整合及上傳另行授權後，依下方清單核對真機。

## 候選身分與保護

- 21:24 核對固定入口和遠端預設分支 main 同為 `92005226ff8203f0f42b081dcc40f3b3867ab87e`。由此建立短期工作樹 `E:\UWO-worktrees\phase-20261229-21240401-fleet-ad-recovery`，分支 `codex/phase-20261229-21240401-fleet-ad-recovery`。保留使用，未提交。
- 基線乾淨。固定入口的私有設定、技能、依賴、舊工作樹與既有驗收目錄保持原狀。獨立工作樹以 Node 22、npm ci、獨立公告依賴及 assets:ci 準備。新證據見本機 `E:\AI-UWO-verification\phase-20261229-21240401-fleet-ad-recovery`，保留測試和頁面驗收記錄。先前只讀調查在同級 `20261229-2109-fleet-ad-readonly`。
- 候選含下列執行檔、測試與工具修改，另有本文件及根目錄 [HANDOFF](../../../HANDOFF.md)。身份以工作樹變更及本機 candidate-files.json 為準。

## 實作與決策

- `miniprogram/pages/adventure-fleet/index.ts`、`miniprogram/subpkg-fleet/pages/index/index.ts`、`miniprogram/runtime/action-ad.ts` 依頁面持有預載實例，僅自動配隊有有效目標且次數為零時預載。玩家點擊才能展示，隱藏中止待播，卸載釋放。錯誤僅顯示已清理的原因及代碼。
- `miniprogram/runtime/major-event-reminder-platform.ts` 在配隊首次展示被拒時合併同輪錯誤。1000、1003 或無碼的首次展示失敗允許一次重載。明確無合適廣告、審核或停用等不重試。若僅收到事件，無法證明影片未播，不自動再播。重試綁定獨立關閉回調。這是本輪實作取捨。
- `miniprogram/runtime/fleet-credits.ts` 在展示前與發獎前核對前台、本機操作標記、頁面身分和餘額。保持完整觀看得 10 次，有效方案扣 1 次。沒有新增網路 API、雲端上報、廣告位或依賴。
- 測試包含 `tests/runtime/action-ad.test.ts`、`tests/pages/fleet-ad.test.ts`、`tests/pages/local-ownership.test.ts` 和 `tests/miniprogram-review/fixtures.test.ts`。離線替身見 `tools/miniprogram-review/fixtures.ts`，新增 `tools/miniprogram-review/scenarios/adventure-ad-error.json`。
- 依[設計規範](../specs/2026-08-09-design-foundation-design.md)、[頁面驗收規範](../specs/2026-09-16-miniprogram-review-html-report-design.md)、[單主線](../../../DECISIONS.md#d-0017)與[配隊登入](../../../DECISIONS.md#d-0018)執行。無新增長期決策。

## 驗證與限制

- red1–red6 與 green1–green6 日誌記錄錯誤碼、重載、預載、離頁、模擬器替身和舊回調。早期實作重試時仍接受第一次的回調，已用回歸鎖定。最後一輪三個測試檔 57 項通過。
- 本機 compare.cjs 以 556/651 人和「觀察學習」Lv.1 對照六個情境。baseline.jsonl 與 candidate.jsonl 核對 1003 暫時錯誤、1004、1006、正常完成、提前關閉與離頁；replay.jsonl 為原始最小重現。均為模擬。
- 類型、改動檔案 lint、網路邊界及主包估算通過。doctor 通過，iterate 9 個場景通過，報告在工作樹 `artifacts/miniprogram-review/2026-12-29T133039610Z-bbex9y/report.html`。
- 最終驗收 `devtools:changed --mode final` 退出碼 0，工作樹 `artifacts/miniprogram-review/2026-12-29T133305624Z-utywm0/report.html` 中 32 個場景全部通過。當輪 107 張截圖，已核對冒險 1004 的實際提示以及冒險、戰鬥完整觀看替身的方案預覽與剩餘 9 次。HTML 的 344 個圖片引用均存在。倉庫 `npm run verify` 通過 323 份測試檔 5229 項、13 份資料契約檔 105 項及生成驗證，詳見 final.log。驗收後僅更新交接及索引並另核對格式。
- 未執行乾淨提交副本、遠端 CI、真機廣告、真雲或上傳包驗收。手機需分別測試配隊預載後播放、提前退出、返回重試、切換帳號、無廣告及完整觀看。模擬器結果不能代替微信實際投放。

## 授權與後續

- 已授權本機實作及驗收。未提交、推送、建立 PR、合併、上傳、送審、發布或操作生產環境。擬用提交訊息 `fix(fleet): 預載配隊激勵廣告並處理重試與錯誤提示`。
- 經驗總結　同次播放可收到錯誤事件與 Promise 拒絕，應確認展示確實失敗再決定重試。重試還須隔離第一次展示的舊回調，並用真機核對實際時序。
