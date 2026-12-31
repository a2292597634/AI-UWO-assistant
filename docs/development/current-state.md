# 開發現況與證據入口

任務接續入口為 [HANDOFF](../../HANDOFF.md)，長期決策入口為 [DECISIONS](../../DECISIONS.md)，防錯經驗按需查 [LESSONS](../../LESSONS.md)，流程見[交接與決策機制](handoff-and-decisions.md)。下文保留各輪歷史基線與驗收；不以本文標題或歷史 SHA 判定當前工作區、遠端 main 或發布狀態。

## 新端版本台帳

2026-12-25 北京時間核對 `wxd0bc7afdc9cd334a`。以下記錄保留當時狀態，下一次上傳時依[上傳核對](dual-app-maintenance.md#上傳核對)重新查詢。提交、樹與收據欄為識別前綴，完整值見各版本的 `verified.json`、`source-uploaded.json`、官方收據與 Git。

| 版本   | 上傳提交       | Git 樹         | 官方收據 SHA-256   | 平台紀錄與來源                            |
| ------ | -------------- | -------------- | ------------------ | ----------------------------------------- |
| 1.1.40 | `c53879443bdb` | `9131f111f962` | `6d7fa6cbdf62c09c` | 正式版，12 月 22 日 16:49:33 發布         |
| 1.1.41 | `fe2d0dc32072` | `9b674d852c32` | `27ceeb6ee058b2a6` | 歷史開發版，穩定線止於此                  |
| 1.1.42 | `959a52d5c384` | `9712e0af4140` | `d696cdc0a94cd150` | 歷史開發版，整合配隊、兌換及公告          |
| 1.1.43 | `419915afaedd` | `d33b254362f1` | `da4282994dcbd634` | 歷史開發版，名單本機即存                  |
| 1.1.44 | `624759d7c18b` | `7cc34a41beb6` | `43c6ecbb74713327` | 開發版兼體驗版，12 月 25 日 21:24:41 上傳 |

正式版有微信官方唯讀查詢與平台截圖。開發版、體驗版標記和無待審版本依使用者提供的版本管理截圖。上傳時間不能視為設定體驗版的時間。原件與完整雜湊索引保存在 Dell 本機 `phase-20261225-23003701-main-audit` 的 `versions.json` 及其指向的原上傳目錄。

[PR #65](https://github.com/a2292597634/AI-UWO-assistant/pull/65) 已整合 1.1.42 至 1.1.44。[PR 驗證](https://github.com/a2292597634/AI-UWO-assistant/actions/runs/51799962137) 與 [main 驗證](https://github.com/a2292597634/AI-UWO-assistant/actions/runs/51800789552) 均成功。合併提交 `60da0a594cb61205c51181d7de6b370c2bc36459` 與 1.1.44 上傳提交共用樹 `7cc34a41beb643a3f63984a1cb0ad1f62ff83e9f`。此次合併未部署雲函數或變更資料庫，現網需另核對。

後續逐版追加，不覆寫舊回執。記錄 AppID、時區、平台狀態和時間、上傳提交及樹、PR 與整合 SHA、工程指紋、CI、驗收、命令退出碼、包體、官方回執雜湊和證據位置，缺項標明待查。另列雲函數版本、索引及回退條件。程式基線沿用 `baseline/new-end-版本-短提交` 指向實際上傳提交，建立和推送標籤分別確認。現有 `baseline/new-end-1.1.40-c538794` 僅在本機，不移動標籤，也不靠標籤判斷已發布。

### 2026-12-27 公告開發版 1.1.48

- 新端 `wxd0bc7afdc9cd334a`，2026-12-27 16:46:40 +08:00 完成開發版上傳，微信 CLI 退出碼 0。上傳前後官方唯讀查詢均為正式版 1.1.47。同 AppID 的 1.1.45 至 1.1.47 本機回執已另核對，未能獨立讀回開發、體驗或審核中清單。本次未設體驗版、送審或正式發布。
- 上傳來源為 [PR #70](https://github.com/a2292597634/AI-UWO-assistant/pull/70) 合併後的 main `65d20fcd11f442f344d0dbf75c187a9ed6e51a72`，樹 `3a327fcb6a91e092b30e7f0c7185f98fa6b82b1a`，驗收與上傳前後工程指紋 `56927270d2964106a7116b18fa3fd7696ec6a0d1d8c3dc1e65f3881c3c9229c2`。主包 1,867,911 位元組，公告分包 59,068 位元組，總計 7,954,223 位元組。官方回執 SHA-256 為 `7c8825c50089d13df31982df8d3633845ace8e6ebfe84fcf04bb5aa1e2001872`。
- [主線 CI](https://github.com/a2292597634/AI-UWO-assistant/actions/runs/52074256363) 重跑通過。兩次合併、開發者工具、三個公告雲函數、索引、回退與本機原件見[公告切換交接](../superpowers/handoffs/2026-12-27-announcement-pg-storage.md#雲端切換與開發版)。未經真機或實際通知驗收。

### 2026-12-31 大流行單次提醒開發版 1.1.53

- 新端 `wxd0bc7afdc9cd334a`，16:18:52 +08:00 微信 CLI 上傳成功，退出碼 0。主包 1,751,831 位元組，總包 7,793,027 位元組。正式版在上傳前後均為 1.1.52。瀏覽器安全策略限制，未讀回開發版列表、體驗版指向及審核狀態。未設體驗版、送審、發布或部署雲端。
- 依 [D-0023](../../DECISIONS.md#d-0023) 從未提交的 `codex/phase-20261231-15434901-reminder-one-hour` 上傳，基線 `5f6c583a58bac33381f877bddf62bbe8713e473a`。無候選提交、PR 或 CI。當輪 final 驗收與上傳前後小程序工程指紋均為 `e24d2f9e7b49b84fdf05f01caa7b62f7543d5dac1a3ac7957e35025ff694bed2`，官方回執 SHA-256 為 `e5660893fb8a5c6d173ecec2e6ff52f42ba487d6faa6ee0928b96c453434975e`。核對及回退條件見[交接](../superpowers/handoffs/2026-12-31-reminder-one-hour.md)。
- 可試頁面、時區與截止顯示。新端授權需新登記服務，實際投遞及降低查庫量需配套 worker。正式版本、既有定時器、資料庫與索引均未修改。

### 2026-12-31 大流行一小時提醒雲端增量

- 1.1.53 上傳後另獲部署授權。16:31:16 +08:00 更新 major-event-reminder-worker，16:32:33 更新 major-event-reminder。兩者均為 Active，實際上線包採 12 月 23 日線上版本加本次必要差異，無對應新提交。備份、範圍、回讀及回退見[本輪交接](../superpowers/handoffs/2026-12-31-reminder-one-hour.md)。
- 新端體驗與正式版本共用同一後端。新參數真雲查詢僅回傳一小時模板。未改微信定時器或跳轉版本，仍跳轉 formal。實際投遞、真機接收與計量效果另驗。未提交程式碼。

## 新端主線（2026-11-12）

使用者確認新端已上線，舊端停止更新。保留原 GitHub 倉庫，新端成為唯一開發目標；固定入口見[維護手冊](dual-app-maintenance.md#當前規則2026-11-12)，AppID `wxd0bc7afdc9cd334a`。共享舊雲資源繼續保留。實際整合版本見 [main 提交](https://github.com/a2292597634/AI-UWO-assistant/commits/main)，精確 SHA 的驗證見 [main Verify](https://github.com/a2292597634/AI-UWO-assistant/actions/workflows/verify.yml?query=branch%3Amain)。下表保留本輪整合前基線與來源，不把舊 SHA 當作之後的最新 main。

| 項目         | 當前可確認狀態                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------- |
| 新端代碼基線 | `006024d0ce472a79abb250a99e02a8e2e9baa881`，以 baseline/new-end-0.2.2-006024d 標籤保留              |
| main         | `e5765d09cf7bfde2aad1064dacc4770b26e48471`，為本輪整合前的 main；實際進度以遠端入口為準             |
| 工作分支     | `codex/phase-20261112-new-main-closeout`，準備流程與發布工具調整                                    |
| 新端微信版本 | 0.2.2 上傳收據對應新端基線；使用者回報已上線，本輪未重新查正式版本與發布時間                        |
| 舊端快照     | `27e3762` 是 2.5.4 體驗版候選；原任務最後確認正式版為 2.5.3                                         |
| 歷史遠端 CI  | 新端基線 Verify run 42764710987 失敗；5 項發布目錄測試出現 NOT_PROJECT_ROOT，不以舊 CI 銷項         |
| 本輪驗證     | 以 [收尾記錄](2026-11-12-repository-closeout.md) 的實際結果為準；未提交候選沒有本輪精確 SHA 遠端 CI |

本輪不改業務頁面、共享 runtime、master 或 generated；歷史核對後補回 fleet-config repository 精確錯誤碼與測試來源，不部署雲函數或上傳小程序。新端整合 main 後，日常從 main 建短期分支，PR 統一回 main。當時發布工具只接受 main 的乾淨新端，old 固定凍結。2026-12-31 起未提交試用見 [D-0023](../../DECISIONS.md#d-0023)。

當前入口：[維護與封存手冊](dual-app-maintenance.md)、[收尾與恢復記錄](2026-11-12-repository-closeout.md)、[待辦清單](backlog.md)。下方保留較早流程實施與驗收限制，不把歷史未測項改成通過。

## 歷史流程能力與驗收（2026-10-05）

更新：2026-10-05。實施基線 `79e778c4a69ad2a66d07e86f93023efde36a1b82`；實施分支 `codex/phase-57-development-workflow-improvement`。使用者已明確授權「提交合併推送」，實際集成版本見 [main 提交紀錄](https://github.com/a2292597634/AI-UWO-assistant/commits/main)，遠端驗證見 [main 的 Verify](https://github.com/a2292597634/AI-UWO-assistant/actions/workflows/verify.yml?query=branch%3Amain)。下文保留實施時的候選來源與驗收證據。原規劃工作區的五份文檔與個人配置保留。

支援 Node `>=22 <23`、npm `>=10`。本輪使用現有 Node 22.23.3／npm 10.9.9，僅調整執行命令的 PATH。最高規則見 [AGENTS](../../AGENTS.md)，日常任務用 [任務記錄](task-record-template.md)，歷史錯誤契約見 [操作索引](operation-contracts.md)。

## 已實施的流程接口

| 入口                                 | 判定與副作用                                                                     |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `workflow:preflight`                 | repository 靜態環境／輸入檢查；不下載、不寫檔、不安裝、不修復                    |
| `workflow:preflight -- --scope page` | 加公共／私有基礎庫及 CLI 診斷；SDK、頁面、元素實測仍未執行                       |
| `generate:check`                     | 在兩個自建暫存根生成，先比較確定性，再比較候選；不讀 Git index、不替換候選       |
| `data:generate`                      | 正式產物的交易式寫回與失敗回復，使用既有輸出 registry                            |
| `assets:ci`                          | 只在乾淨隔離副本準備三張發布 PNG，依 manifest 校驗；已有不同 bytes 時拒絕覆寫    |
| `format`／`format:check`             | 前者會寫回，後者只讀；僅對本輪文件定向格式化                                     |
| 頁面報告 schema 2                    | 每張截圖來源、fixture、實測環境；同條件比較允許不同 commit，未知身份降為歷史參考 |
| `ReviewChecks`                       | page／repository／external；未跑為 not-run，final 門禁結束後才寫主報告           |
| `waitUntil`                          | 有界 exists／text／page 條件；連續兩次成立，掛起探測沿用整批最多兩次恢復         |

生成檢查失敗分類：`GENERATED_OUTPUT_DRIFT`、`GENERATION_NONDETERMINISTIC`、`GENERATION_INPUT_CHANGED`、`GENERATION_BUILD_FAILED`。檢查前後指紋無法證明中途改動又恢復的情況；使用固定隔離候選，不宣稱 hermetic build。第一版正式生成檢查從專案根 cwd 執行。

## 資料與網路現況

本地資料查詢使用生成產物；配置、維護、回報及兌換等既有功能有受控 CloudBase 通道，圖片使用發布 manifest 綁定的 CDN。例外只由 [網路掃描器](../../tools/quality/check-runtime-network.ts) 的精確檔案／API／origin／prefix 定義，不允許任意頁面新增 callFunction 或遠端 URL。

`import:run` 只產生 `artifacts/import-candidates/officers` 候選。必須審核採納後才維護 master；`pipeline:full` 不會自動採納，後續素材及生成仍使用現有 master。archive 是只讀快照，全部人工資料仍只在 master。

## 本輪驗證與限制

A1–B3 已實施並通過相關紅綠測試、完整門禁及正式模擬器場景；C1–C3 的規範、索引及試運行記錄見 [本輪交付](../audits/2026-10-05-development-workflow-implementation.md)、[契約覆蓋](../audits/2026-10-05-workflow-contract-coverage.md)、[試運行](../audits/2026-10-05-workflow-pilot.md)。最終候選身份、命令退出碼和日誌以交付記錄為準。

頁面已實測 SDK 3.17.0、390×753 視窗；doctor 只證明配置／CLI 邊界。2026-10-05 使用者按對照報告的五項人工核驗清單回覆「正常」，本輪 HTML 展示、圖片放大／關閉、折疊、歷史連結及分層結果表達已確認通過。內建瀏覽器拒絕 file 協議的原始工具阻塞仍保留；人工確認不宣稱自動化瀏覽器通過。

實施階段已通過乾淨基線套入候選的本機驗證；提交前尚無該候選的遠端 Actions 結果，不能借用舊 CI 成功。使用者其後授權提交／合併／推送，集成的遠端結果以本次 Git SHA 對應的 Verify 為準，與本機證據分開。發布和部署不在本次授權範圍。

## 保留的外部隊列

沿用 [R01–R26 修復記錄](../superpowers/plans/2026-10-01-review-repair-plan.md)、[收尾隊列](../superpowers/plans/2026-10-03-closeout-validation-followup.md) 與 [2026-10-04 收尾證據](../audits/2026-10-04-closeout-validation.md)。不覆寫歷史 failed／blocked。

長列表 510 原生行、其他專項 before／after、320／375／393／430px 與公共 3.7.0、iOS／Android、QR／上傳包、真 CloudBase ACL／並發／草稿、求解器性能／數值及資料語義尚未完成。資料 warning 由完整 findings 重算，本輪保留 `auditStatus=unverified`；沒有來源證據不猜 kind。
