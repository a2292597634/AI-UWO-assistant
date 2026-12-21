# 大流行及遊戲公告提醒復原與投遞加固

## 接手摘要

- 任務 `phase-20261221-22552701-reminder-resilience`。Codex 在 Dell 於 2026-12-22 00:05 +08:00 更新，狀態 `ready`，等待本機候選驗收。第二批已經 [PR #57](https://github.com/a2292597634/AI-UWO-assistant/pull/57) 合入主線，PR 和主線 Verify 均通過。沒有變更線上索引。
- 依健壯性審查第三批實作 R04、R05、R06、R09、R13、R14、R15、R16、R24、R25、R31。核對目標是避免重複授權、重看影片、跨場誤操作、漏掉健康任務及結果不明時重送。
- 接續時先核對本機 `files.json`、`delivery.json`、頁面 HTML 與獨立複審紀錄，確認與工作樹相符。涉及正式環境時，先取得對應操作授權，再按[大流行](../../architecture/major-event-reminder-cloudbase.md)及[遊戲公告](../../architecture/game-announcements-cloudbase.md)分開核對、備份與驗收。

## 候選身份與保護

- 工作樹 `E:\UWO-worktrees\phase-20261221-22552701-reminder-resilience`，分支 `codex/phase-20261221-22552701-reminder-resilience`。22:55 +08:00 從整合後的 main 建立，23:45 +08:00 複核本地 HEAD、本機 main、origin/main 與遠端 main 同為 `a1494b97e661a268302d207b9acd5390aae37380`。本批未提交或推送。
- 僅本機可用的證據位於 `E:\AI-UWO-verification\phase-20261221-22552701-reminder-resilience`。審查源為同級 `phase-20261221-13320401-resilience-review\UWO-健壮性审查.md`。未提交候選以基線、`files.json` 中每個檔案的 SHA-256 與 `batch3.patch` 識別。保留本樹及 `artifacts/miniprogram-review/` 全部迭代，勿自動歸檔或清理。
- 已跟蹤變更涵蓋大流行登記及投遞、公告訂閱及採集、共用 runtime、提醒契約與頁面控制器、專項測試、驗收替身、兩份架構說明及交接索引。新增本記錄、`tests/cloudfunctions/announcement-delivery.test.ts`、`tests/major-event-reminder/worker-resilience.test.ts` 和兩份提醒場景。主資料及小程序生成物未改。worker 的共享配置已用既有生成器同步。
- 保留 node_modules junction、三張清單已核對的技能 PNG、驗收所需忽略檔及倉庫外同版 SDK 和公告解析依賴。日常工作區的本機設定、名冊樣式與技能未帶入。未新增或更新依賴，未擴大網路例外。

## 實作與決策

- 依[介面規範](../specs/2026-08-09-design-foundation-design.md)、[頁面驗收](../specs/2026-09-16-miniprogram-review-html-report-design.md)、[D-0002](../../../DECISIONS.md#d-0002)、[D-0005](../../../DECISIONS.md#d-0005)、[D-0015](../../../DECISIONS.md#d-0015) 和 [L-07 至 L-10](../../../LESSONS.md)。保留點按才啟動原生授權、觀看完成才登記、跨端身分隔離及結果未知不重送的原則。沒有變更正式發送時段或模板。
- R04、R13、R14、R31 覆蓋同號查詢、衝突後再確認、近期清單不足、名額、原生回調與公告待核對。一般點擊立即授權，須先查明狀態時明示再次點按，不自動重訂。舊端點不支援精確查詢且清單可能截斷時保守提示。
- R05、R09、R24、R25 依同版 SDK 的實際解析結果區分明確拒絕及不明傳輸，校驗身份、模板、槽和代次，限制不同收件人間同輪最多兩路。12 人每次 18 秒慢投遞屬合成容量演練，不代表線上吞吐。
- R06、R15、R16 維持公告四路上限，補交易內外時限、在途收束、過期嘗試清理、跨模板取消與缺頁降級。舊公告改稿保留首見時間，單獨的次頁不能觸發新投遞。
- 紅測試重現舊回執誤開、版本衝突、異常父記錄與時點錯綁、同輪逾時後超額發送、公告投遞回寫失敗、模板取消及次頁 503。初次模擬器連線未就緒，工具第二次重連恢復。初次型別檢查缺型別匯入及布林縮窄，已更正。初輪完整驗收停於測試檔換行格式，下一輪舊場景清單把兩個新增場景算入原 32 份。保留原 32 份斷言，另精確核對兩個提醒替身和入口。相關 73 項測試通過，兩輪日誌分別保留於 `first-final/`、`second-final/`。

## 驗證與限制

| 層級 | 結果及證據 |
| --- | --- |
| 專項紅綠 | `r04-*`、`r05-*`、`r06-*`、`r09-*`、`r13-*`、`r14-*`、`r15-*`、`r16-*`、`r24-*`、`r25-*` 等日誌保留失敗及修正結果。第二輪聯合測試 `focus-round2.log` 35 檔 521 項通過。補驗舊雲長列表及跨模板逾期清理後 `focused-final.log` 35 檔 524 項通過 |
| SDK 與複審 | `sdk-worker-final.json` 使用 5.0.1-beta.1 同版通用解析器和模擬傳輸。獨立復驗摘要見 `independent-review.md`。測試不對外發訊息 |
| 頁面與完整門禁 | 先核對 `doctor.log`、`page-iterate-1.log`、`ann-iterate-1.log`、`page-iterate-2.log`、`page-iterate-3.log`，最終以 `delivery.json` 所指的 `devtools:changed --mode final` HTML、JSON 和 `npm run verify` 實際結果為準 |
| 乾淨 checkout／遠端 CI | 本批為未提交候選，未執行獨立乾淨提交驗證及遠端 CI。第二批通過不推定本批通過 |
| 真機／真雲／發布 | 未驗證真機授權與實播、通知實收及跳轉、實際冷啟動吞吐、真雲交易、索引與租約回寫。模擬器使用既有頁面及離線替身，許可視窗另驗 |

## 授權與後續

- 使用者授權提交、推送並合併第二批，第三批本機加固、全面回歸及獨立複審。第三批未授權提交、推送或合併。所有批次均未授權部署、上傳、切換索引、真實投遞、送審或發布。
- 擬用提交訊息為 `fix(reminders): 核對訂閱狀態並保護投遞與公告同步`。接手先讀 [AGENTS](../../../AGENTS.md) 和上述運行契約，再核對最終報告、候選及授權。禁止為驗收自行取消現有訂閱或重放已領取的通知。
