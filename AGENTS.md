# UWO 國際服微信小程序

介面與資料只用繁體中文。註釋、文檔和溝通用中文，保留專有名詞、命令與識別字。WXML／WXSS 類名用英文 BEM。

## 開工與交接

- 先讀[新端維護手冊](docs/development/dual-app-maintenance.md)與 [HANDOFF](HANDOFF.md)，按任務 ID 查記錄及相關[生效決策](DECISIONS.md)。實查本機入口、工作樹、HEAD、分支、遠端預設分支、tracked／untracked 與必要 ignored 輸入，保護既有工作。歷史記錄不授予操作權限。
- 新開發或排障用 `npm run -s lessons -- 關鍵詞或路徑` 查[經驗](LESSONS.md)，只採用最相關的 0–3 條。純問答、簡單文字或同範圍已查可略。
- 跨對話、暫停、阻塞、待審或收尾時依[交接機制](docs/development/handoff-and-decisions.md)更新原任務記錄及索引，保留證據、未驗項、保護清單、授權和下一步。持續影響後續任務的選擇記入決策，區分提案與生效，替代須雙向連結。只補可重用的新經驗，重複問題優先補回歸。
- 歸檔對話可能排程移除工作區。依[歸檔規範](docs/development/workspace-and-evidence-management.md#遷移歸檔與恢復)核對 cwd、全部附件、junction 實際目標、未提交內容與必要 ignored 備份。涉及固定入口、在用工作樹或尚未核清時保持對話可見。

## 1. 數據三層架構（最高優先級）

`archive/` 只讀。匯入候選經審核採納後才可手動維護 `data/master/`，改後跑 `npm run data:check`。生成產物只由工具更新。

- 新增航海士、提督或人物圖鑑先按[線下錄入規範](docs/superpowers/specs/2026-09-13-officer-error-report-and-offline-intake-design.md#52-技能引用)整理候選，僅確認證據不足或仍有歧義的欄位。
- 技能等級、解鎖、角標或主被動分類先讀[技能規範](docs/superpowers/specs/2026-09-13-skill-level-and-badge-convention-design.md)。

## 2. 硬約束

- 只改任務範圍，無關缺陷另報。增刪或升級依賴須先取得確認。
- 主包及分包頁面透過 runtime store 讀取資料，禁止直接依賴生成物、tools、data/master 或 archive。海圖點位按需載入、詳情頁技能橋接兩項既有例外見[架構測試](tests/architecture/runtime-dependencies.test.ts)。普通分包不得以 wx API 手動載入，預下載先核對體積與 app.json。
- 小程序預設禁用網路與 Node.js API。頁面和元件只透過專用 runtime service 存取雲端，服務端驗身分、權限與資料。CloudBase／CDN 僅限[現行白名單](tools/quality/check-runtime-network.ts)與[掃描器](tools/quality/find-runtime-network-references.ts)允許的精確範圍。提醒服務的唯一新增例外見[授權記錄](docs/development/dual-app-maintenance.md#網路授權記錄)。擴權前說明檔案、API 和用途，取得授權後同步白名單與契約測試。已有明確授權不重問，不得關閉或全域放寬掃描。
- 解析、轉換、校驗、篩選、索引／分片生成、素材去重和確定性構建採紅綠重構。UI 可用 DevTools 驗證。
- UI、WXML 或 WXSS 編碼前必須完整閱讀並遵循[設計規範](docs/superpowers/specs/2026-08-09-design-foundation-design.md)。
- UI、WXML、WXSS、頁面素材或頁面共用執行程式有變更時，必讀[页面变更验收规范](docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md)。過程與截圖證據以此為準。

## 2.1 分支、工作樹與提交命名

Dell 只從 `E:\AI UWO assistant` 接手，固定入口保留 `main`，開發使用短期工作樹。`stable/1.1.40` 凍結供回溯。先按[單主線流程](docs/development/dual-app-maintenance.md#單主線流程)核對上游與起點，遇到舊分支或未保護的改動先保留現場。

從最新 `main` 建短期分支，禁止直接在 `main`／`master` 開發。用 `npm run -s task:branch -- 任務簡述` 取得名稱，工作樹目錄優先去掉 `codex/`。離線加 `--offline`，推送前補查遠端。查詢不預留序號，並行建立須協調並核對推送結果，不強推、不改寫歷史。

提交與 PR 標題用 `類型(模組): 中文簡述`，模組用小寫英文及連字號。平台合併提交可沿用原格式。PR 寫明變更、驗證與未驗項，經審查整合至 `main`。

## 7. 當前流程入口

- **先上傳試用，再提交和開 PR。** 每次新端小程序變更完成，在短期工作樹保留未提交狀態。先通過 `npm run verify`（含 `check:runtime-network`）及適用專項驗收。中斷或跳過不能算通過。僅在乾淨隔離副本用 `assets:ci` 準備缺圖。
- 依[上傳核對](docs/development/dual-app-maintenance.md#上傳核對)查版本，用 `--verify-trial 已驗收指紋` 確認 `sourceVerified`。依使用者常設指示，驗收通過即先上傳新端微信開發版供試用，回報版本、體驗版指向和可測範圍。包有改動就重新驗收、上傳並重試。純文件等不改小程序包的任務免傳空包。
- **等待使用者試用通過並明確要求提交。** 之前不得提交（包括臨時提交）、推送、開 PR 或合併。列出變更、驗證、未驗項和擬用訊息，提交前核對試用版本及指紋。推送、PR、合併、設體驗版、部署、送審及發布各按授權。主線發布候選仍須乾淨 `main` 與 `--verify-main 已驗收指紋`。本機、CI、模擬器、真機和真雲分開記錄。
- 舊端僅供回溯，禁止開發、上傳、發布或從舊分支整包部署。保留舊工作區、共享雲資源、資料、帳號與身分相容性。共享函數先比對線上差異並備份，以新端相容實作最小增量部署，驗證受影響的新舊身分。
