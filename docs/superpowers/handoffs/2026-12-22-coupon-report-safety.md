# 兌換結果、玩家資料與錯誤回報加固

## 接手摘要

- 任務 `phase-20261222-00470901-coupon-report-safety`。Codex 在 Dell 於 2026-12-22 01:50 +08:00 更新，狀態 `ready`，本機候選供核對。第三批已經 [PR #58](https://github.com/a2292597634/AI-UWO-assistant/pull/58) 合入 main，來源提交 `dd76139f398ccdccac237de955f0584c0d92efac`。合併後檔案樹與來源一致，[PR 驗證](https://github.com/a2292597634/AI-UWO-assistant/actions/runs/50848852886)、[主線驗證](https://github.com/a2292597634/AI-UWO-assistant/actions/runs/50850008762) 均通過。
- 第四批涵蓋 R08、R17、R19、R20、R21、R22，以保護已送出的兌換結果、玩家原件、審核與補件草稿、截圖及清單查詢為完成條件。實作與獨立複審已完成，最後門禁結論依同候選的本機 `delivery.json` 與頁面報告核對。
- 接手先比對基線、工作樹、逐檔 SHA-256、專項及全量回歸。取得第四批提交確認後才可提交。雲端部署、索引及前端上傳各自另行授權。

## 候選身份與保護

- Dell 獨立工作樹 `E:\UWO-worktrees\phase-20261222-00470901-coupon-report-safety`，分支 `codex/phase-20261222-00470901-coupon-report-safety`。00:47 +08:00 自新主線建立，01:48 複核 HEAD、本機 main、origin/main 及遠端預設 main 均為 `481f80240bfb7f78294ce7553e5e821226d7c377`。本批未提交、推送或合併。
- 僅本機可用的證據目錄 `E:\AI-UWO-verification\phase-20261222-00470901-coupon-report-safety`，審查來源為同級 `phase-20261221-13320401-resilience-review\UWO-健壮性审查.md`。未提交候選以 `files.json`、`batch4.patch` 及 `delivery.json` 識別，保留本工作樹、所有失敗記錄及 `artifacts/miniprogram-review/`，不可自動歸檔清除。
- 變更限兌換和維護雲函數、runtime、合約、五個頁面、對應測試、驗收資料及交接文件。新增 `report-edit.ts`、`profile-session.ts`、編輯標記測試、三份驗收場景、截圖盤點及測試、回報運行契約和本記錄。盤點重用前批已有 CLI、連接器與計數校驗，配隊行為未改。
- 日常目錄的本機配置、名冊樣式和技能均未帶入。保留既有依賴的 node_modules junction、與清單雜湊相符的三張忽略素材及驗收用倉庫外依賴。未修改資料主檔、自動生成物、網路例外、部署配置或依賴版本。

## 實作與決策

- 已讀[雙端規則](../../development/dual-app-maintenance.md)、[設計基礎](../specs/2026-08-09-design-foundation-design.md)、[頁面報告規範](../specs/2026-09-16-miniprogram-review-html-report-design.md)及[回報規範](../specs/2026-09-13-officer-error-report-and-offline-intake-design.md)。本輪沿用既有決策，無新增長期決議。
- [兌換與設定](../../architecture/coupon-redemption-cloudbase.md)按 GET 和 POST 分類，逐人保留明確結果，未確認項不自動重送。讀錯或破損名單不可直接寫回，玩家確認後先備份再復原，必須重新選用。
- [回報與重試](../../architecture/officer-error-report-resilience.md)按編輯實例與版本核對，衝突先比較再合併。提交期間凍結表單，同一內容只續傳未確認圖，建單及補件均核對操作號。管理入口只計數，摘要、詳情分開驗權。更新時間倒序、同時間以唯一鍵升序，保留舊讀寫契約。
- 已修正舊版翻頁漏項、連續讀標記清稿、選圖早回、後台接續錯發、損壞名單丟回執、截圖中斷時誤認或重傳及盤點目標不符。首輪頁面連線未就緒，個別場景用實際 SDK 端點重驗，預設啟動流程亦已重新通過迭代。早期型別檢查發現詳情型別縮窄和預設參數問題，已修正。
- 首輪完整驗收的 21 個場景、329 步與倉庫門禁皆通過。額外逐張核對發現 5 張截圖前最近的選擇器指向已消失的控件，啟動綁定標為未驗證。保留 `first-final/` 與該次原始報告，在新增場景的截圖前補上可見文字斷言，並新增契約測試。未修改執行器、放寬規則或改寫產品程式碼，重新執行完整驗收。

## 驗證與限制

| 層級 | 結果及證據 |
| --- | --- |
| 紅測試、專項及複審 | `r08-*`、`r17-*`、`r19-*`、`r20-*`、`r21-*`、`r22-*` 與複審補測保留失敗及修復對照。最終專項見 `focused-final.log`。獨立複審及按項復驗見 `independent-review.md` |
| 環境及 SDK | `doctor.log`、`types04-e.log` 與 `sdk-db.log`。同版 SDK 離線核對排序、範圍、投影、限制、計數和單筆讀取 |
| 頁面及全倉門禁 | `iterate-report-d.log` 與三組獨立場景通過。交付以 `delivery.json` 所指的 `devtools:changed --mode final`、HTML、JSON 及 `npm run verify` 實際結果為準 |
| 雲端唯讀 | `inventory-live-b.log` 核對新端私有桶與主圖、補件，兩輪各 0 筆回報、0 個物件。在途狀態未證實，不得據此清理。另見 `report-indexes.json`、`report-query-shapes.json`，現有 2 個索引，四種查詢均返回空。未量測實際負載 |
| 乾淨提交、遠端 CI | 本批未提交，未執行獨立提交或遠端 CI。第三批驗證不可推定第四批通過 |
| 真機、真雲寫入與發布 | 未使用真實兌換碼，未驗發獎、原生相簿權限、真機切號、實際上傳、真雲交易、線上新函數或舊端資源。模擬器用離線資料 |

## 授權與後續

- 使用者授權第三批提交、推送、合併及第四批本機實作、回歸與獨立複審。第四批沒有提交、推送或合併授權。未部署、上傳、切換索引、送審或發布。
- 擬用提交訊息 `fix(reports): 保護兌換結果與玩家設定並核對回報版本及截圖`。先讀 [AGENTS](../../../AGENTS.md)，核對上述檔案和證據。未來若取得部署授權，應先驗證相容雲函數，新端搭配缺少計數介面的舊函數會隱藏審核入口。前端上傳另行確認。
