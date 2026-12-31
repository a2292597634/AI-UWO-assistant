# 任務交接入口

先讀 [AGENTS](AGENTS.md)，再按任務 ID 開啟記錄及關聯 [DECISIONS](DECISIONS.md)。跨任務防錯只需按關鍵詞查 [LESSONS](LESSONS.md)，不必逐份讀交接。更新規則見[交接與決策機制](docs/development/handoff-and-decisions.md)，新記錄使用[既有任務模板](docs/development/task-record-template.md)。

此表只列已登記交接，並非全部工作樹或全項目即時狀態。每列是對應分支的時間快照；接手時重新核對實際工作區、HEAD、dirty 與遠端狀態。新增自己的列，不覆寫其他任務。

## 待接續／待審查

| 任務 ID                                              | 更新時間                | 狀態    | 交接記錄                                                                                       | 下一步                                                     |
| ---------------------------------------------------- | ----------------------- | ------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| phase-20261231-15434901-reminder-one-hour            | 2026-12-31 18:25 +08:00 | ready   | [大流行一小時提醒](docs/superpowers/handoffs/2026-12-31-reminder-one-hour.md)                  | 已獲授權與公告整合，版本與真機狀態見任務記錄               |
| phase-20261229-21240401-fleet-ad-recovery            | 2026-12-29 21:46 +08:00 | ready   | [配隊激勵廣告](docs/superpowers/handoffs/2026-12-29-fleet-ad-recovery.md)                      | 本機門禁及 32 個場景通過，待提交確認和真機廣告驗收         |
| phase-20261228-09295801-coupon-official-guide        | 2026-12-28 09:52 +08:00 | ready   | [兌換頁官方禮包指引](docs/superpowers/handoffs/2026-12-28-coupon-official-guide.md)            | 已授權整合與上傳開發版，結果查 PR 與本機回執               |
| phase-20261227-18553801-scroll-repair                | 2026-12-27 21:29 +08:00 | ready   | [二級彈層與交易品詳情捲動](docs/superpowers/handoffs/2026-12-27-scroll-repair.md)              | 已授權整合及上傳開發版，結果查 PR、CI 與本機回執           |
| phase-20261226-12235201-fleet-login-style            | 2026-12-26 14:04 +08:00 | ready   | [配隊工具列與配置登入](docs/superpowers/handoffs/2026-12-26-fleet-login-style.md)              | 已授權整合及開發版上傳，結果見 PR 和本機回執               |
| phase-20261226-09300801-fleet-config-picker          | 2026-12-26 12:06 +08:00 | ready   | [配隊配置選擇](docs/superpowers/handoffs/2026-12-26-fleet-config-picker.md)                    | 已授權整合與開發版上傳，結果見 PR 及本機回執               |
| phase-20261225-23182501-main-workflow                | 2026-12-25 23:25 +08:00 | ready   | [主線回歸與上傳核對](docs/superpowers/handoffs/2026-12-25-main-workflow.md)                    | 入口已遷移，核對候選與驗證記錄，等待提交確認               |
| phase-20261223-20485901-integrate-announcement-sync  | 2026-12-23 20:58 +08:00 | ready   | [公告採集整合](docs/superpowers/handoffs/2026-12-22-announcement-morning-sync.md#兩組整合)     | 合併後保留現網，另獲授權再部署時限保護                     |
| phase-20261222-17582101-announcement-morning-sync    | 2026-12-22 18:33 +08:00 | ready   | [公告每日核對](docs/superpowers/handoffs/2026-12-22-announcement-morning-sync.md)              | 採集已增量更新，待觀察隔日八點及帳單                       |
| phase-20261222-15561401-announcement-compat          | 2026-12-22 16:04 +08:00 | blocked | [公告相容與備份核對](docs/superpowers/handoffs/2026-12-22-announcement-compat.md)              | 程式併入採集整合，PG 備份與回檔權限待核對                  |
| phase-20261222-14152201-pause-announcement-reminders | 2026-12-22 15:36 +08:00 | ready   | [暫停公告提醒及日間採集](docs/superpowers/handoffs/2026-12-22-pause-announcement-reminders.md) | 新端已調整，觀察自然觸發與每日帳單                         |
| phase-20261222-14432101-review-gaps                  | 2026-12-22 14:54 +08:00 | ready   | [第六批健壯性加固](docs/superpowers/handoffs/2026-12-22-review-gaps.md)                        | 保留本機候選，核對完整驗收及雲端相容條件                   |
| phase-20261222-08582801-trade-season-icons           | 2026-12-22 13:48 +08:00 | ready   | [交易品月份表與圖例](docs/superpowers/handoffs/2026-12-22-trade-season-1138.md)                | 核對 PR 與 main 的 Verify 結果，待真機驗收                 |
| phase-20261222-08203201-release-resilience           | 2026-12-22 10:56 +08:00 | ready   | [發布與維護加固](docs/superpowers/handoffs/2026-12-22-release-resilience.md)                   | 核對候選與差異報告，未提交、部署或上傳                     |
| phase-20261222-00470901-coupon-report-safety         | 2026-12-22 01:50 +08:00 | ready   | [兌換與回報加固](docs/superpowers/handoffs/2026-12-22-coupon-report-safety.md)                 | 核對最終候選及驗收證據，未提交或變更雲端                   |
| phase-20261221-22552701-reminder-resilience          | 2026-12-22 00:05 +08:00 | ready   | [大流行與公告提醒加固](docs/superpowers/handoffs/2026-12-21-reminder-resilience.md)            | 核對最終回歸及獨立複審，未提交、部署或上傳                 |
| phase-20261221-21004601-cloud-data-guards            | 2026-12-21 22:27 +08:00 | ready   | [回報參考表與配隊唯一索引](docs/superpowers/handoffs/2026-12-21-cloud-data-guards.md)          | 配隊盤點及離線還原完成，核對新候選，未提交或變更雲端       |
| phase-20261221-15372701-fleet-save-safety            | 2026-12-21 16:13 +08:00 | ready   | [戰鬥與冒險配隊存檔安全](docs/superpowers/handoffs/2026-12-21-fleet-save-safety.md)            | 核對最終回歸與複審證據，暫不提交、部署或上傳               |
| phase-20261220-10091601-local-read-design            | 2026-12-20 13:53 +08:00 | ready   | [本機讀取與離線使用](docs/superpowers/handoffs/2026-12-20-local-read-design.md)                | 三階段與獨立複審完成，未整合及未部署                       |
| phase-20261220-07421501-cloud-budget                 | 2026-12-20 08:56 +08:00 | active  | [雲資源點預算與排程](docs/superpowers/handoffs/2026-12-20-cloud-budget.md)                     | 服務恢復，12 月 25 日確認重置後關閉超限按量                |
| phase-20261218-17314701-fleet-fixes                  | 2026-12-18 23:07 +08:00 | ready   | [配隊修復與十二月海圖、交易品](docs/superpowers/handoffs/2026-12-18-fleet-fixes.md)            | 開發版 1.1.35 已上傳，待真機核對群青與換貨                 |
| phase-20261219-14481101-fleet-ranking-trade          | 2026-12-20 07:00 +08:00 | ready   | [戰鬥優先級與換貨](docs/superpowers/handoffs/2026-12-19-fleet-ranking-trade.md)                | 開發版 1.1.37 已上傳，待真機核對                           |
| phase-20261218-11370201-paid-fleet                   | 2026-12-18 17:09 +08:00 | ready   | [持有名單與聯合配隊](docs/superpowers/handoffs/2026-12-18-paid-fleet.md)                       | 已授權整合，合入分享改動後須另驗合併版與真機               |
| phase-20261218-15410001-multi-share                  | 2026-12-18 16:40 +08:00 | ready   | [首頁、公告與配隊多渠道分享](docs/superpowers/handoffs/2026-12-18-multi-share.md)              | 開發版 1.1.30 已上傳，已授權整合，未部署制碼               |
| phase-20261217-11492801-no-prose                     | 2026-12-17 17:20 +08:00 | ready   | [專案指令精簡與離線錄入](docs/superpowers/handoffs/2026-12-17-no-prose.md)                     | 核對六項修復、完整回歸與獨立複審，暫不提交                 |
| phase-20261217-10065601-lessons                      | 2026-12-17 10:52 +08:00 | ready   | [按需檢索開發經驗](docs/superpowers/handoffs/2026-12-17-lessons.md)                            | 已授權提交及整合，結果查任務 PR 與主線 Verify              |
| phase-20261217-07543201-announcement-capsule         | 2026-12-17 09:41 +08:00 | ready   | [公告操作組方案 A](docs/superpowers/handoffs/2026-12-17-announcement-actions.md)               | 已授權合併與上傳開發版，結果見本機交付記錄                 |
| phase-20261217-00345001-timezone-announcement        | 2026-12-17 07:10 +08:00 | blocked | [時區與公告懸浮開關](docs/superpowers/handoffs/2026-12-17-timezone-announcement.md)            | 已授權整合及上傳開發版，離線場景待驗                       |
| phase-20261215-16032001-page-ad-performance          | 2026-12-15 16:40 +08:00 | blocked | [頁面切換與廣告預載](docs/superpowers/handoffs/2026-12-15-page-ad-performance.md)              | 四頁專項通過，名冊自動化受阻，待真機驗收                   |
| phase-20261203-07531701-handoff-decisions            | 2026-12-03 08:37 +08:00 | ready   | [交接與決策機制完善](docs/superpowers/handoffs/2026-12-03-handoff-decisions.md)                | 已獲提交／合併／推送授權；整合與 CI 結果查記錄中的 PR 入口 |
| phase-20261203-10402701-freeze-p1                    | 2026-12-03 10:45 +08:00 | ready   | [固化前兩項 P1 修復](docs/superpowers/handoffs/2026-12-03-freeze-p1.md)                        | 審查候選及最終驗證證據後確認是否提交                       |
| phase-20261203-11022401-freeze-followup              | 2026-12-03 11:16 +08:00 | ready   | [固化整合候選](docs/superpowers/handoffs/2026-12-03-freeze-followup.md)                        | 核對逐項證據、頁面與外部缺口後確認是否提交                 |
| phase-20261209-15034301-ui-foundation                | 2026-12-09 15:10 +08:00 | ready   | [UI 規範修訂](docs/superpowers/handoffs/2026-12-09-ui-foundation.md)                           | 已獲整合授權，合併與 CI 結果見任務 PR                      |
| phase-20261212-13390101-announcement-share-style     | 2026-12-12 16:47 +08:00 | ready   | [公告分享按鈕樣式調整](docs/superpowers/handoffs/2026-12-12-announcement-share-style.md)       | 已獲整合及開發版上傳授權，進度見本機交付記錄               |
| phase-20261212-10071301-announcement-share           | 2026-12-12 11:35 +08:00 | ready   | [遊戲公告分享](docs/superpowers/handoffs/2026-12-12-game-announcement-share.md)                | 已獲整合及開發版上傳授權，完成狀態見本機交付記錄           |
| phase-20261211-22191001-game-announcements-ui        | 2026-12-11 22:43 +08:00 | ready   | [遊戲公告介面調整](docs/superpowers/handoffs/2026-12-11-game-announcements-ui.md)              | 依授權合併並上傳開發版，收據見本機任務證據                 |

| phase-20261213-22174301-reminder-timer | 2026-12-13 22:18 +08:00 | ready | [大流行定時發送恢復](docs/architecture/major-event-reminder-cloudbase.md) | 已授權整合及上傳開發版，手機實收待確認 |
| phase-20261213-18584501-auto-subscribe | 2026-12-13 19:03 +08:00 | blocked | [觀看完畢自動開啟訂閱](docs/superpowers/handoffs/2026-12-13-auto-subscribe.md) | 待新端安全測試與真機驗收 |
| phase-20261213-17411301-subscription-reward | 2026-12-13 18:20 +08:00 | blocked | [訂閱激勵影片](docs/superpowers/handoffs/2026-12-13-subscription-reward.md) | 待新端安全測試與真機驗收 |
| phase-20261208-10320001-world-map-salvage | 2026-12-08 11:26 +08:00 | ready | [世界地圖打撈與兌換預填](docs/superpowers/handoffs/2026-12-08-world-map-salvage.md) | 核對 PR 合併和遠端 Verify |
| phase-20261211-10571901-game-announcements | 2026-12-11 21:09 +08:00 | ready | [遊戲公告雲端同步與訂閱](docs/superpowers/handoffs/2026-12-11-game-announcements.md) | 二期微信定時已核驗，待真機授權與實收 |

## 已完成

- `phase-20261231-17441801-announcement-events-source` · 2026-12-31 18:08 +08:00 · done · [補收官網活動公告](docs/superpowers/handoffs/2026-12-31-announcement-events-source.md) · 真雲補文及定時驗證完成，Git 整合見任務 PR。
- `phase-20261230-14373801-reminder-file-store` · 2026-12-31 14:35 +08:00 · done · [大流行提醒檔案](docs/superpowers/handoffs/2026-12-30-reminder-file-store.md) · 撤回 #75，保留原資料庫提醒，未部署。提醒次數另案處理。
- `phase-20261227-14255301-announcement-pg-storage` · 2026-12-27 16:47 +08:00 · done · [公告存儲相容與切換](docs/superpowers/handoffs/2026-12-27-announcement-pg-storage.md) · 三個公告函數已切換，開發版 1.1.48 已上傳。真機收件與實際帳單另驗。
- `phase-20261227-11452801-static-announcement-events` · 2026-12-27 16:47 +08:00 · done · [公告靜態化與事件提醒](docs/superpowers/handoffs/2026-12-27-static-announcement-events.md) · 已整合至主線，實際分發依 D-0020 及後續切換記錄。
- `phase-20261225-10554101-integrate-1141` · 2026-12-25 23:25 +08:00 · done · [整合配隊與兌換](docs/superpowers/handoffs/2026-12-25-integrate-1141.md) · 已整合，保留上傳及驗收原件，真機與真雲另驗。
- `phase-20261225-14211101-local-roster` · 2026-12-25 23:25 +08:00 · done · [名單本機即存](docs/superpowers/handoffs/2026-12-25-local-roster.md) · 已整合，保留上傳及驗收原件，真機與真雲另驗。
- `phase-20261225-20065201-roster-bar` · 2026-12-25 23:25 +08:00 · done · [我的航海士操作列](docs/superpowers/handoffs/2026-12-25-roster-bar.md) · 已整合，保留上傳及驗收原件，真機與真雲另驗。

- [第一、二批 UI 修正](docs/superpowers/handoffs/2026-12-12-ui-first-batch.md) · 本地實施及驗收完成，來源提交 `24b01e0`。
- [第三批 UI 條件性優化](docs/superpowers/handoffs/2026-12-12-ui-third-batch.md) · 本地實施及驗收完成，來源提交 `c92a94f`。

三批已獲提交、合併與推送授權。整合基線為 `8924829`，[整合 PR 與檢查紀錄](https://github.com/a2292597634/AI-UWO-assistant/pulls?q=is%3Apr+head%3Acodex%2Fphase-20261212-14093201-integrate-ui-batches)記錄主線狀態。真機與外部驗收缺口仍見各批交接。

## 歷史參考

- [Phase 3 匯入交接](docs/superpowers/handoffs/2026-07-29-phase-3-handoff.md)：歷史任務，未重新核驗；其中階段性寫入限制與工作分支不能作為現行指令。
- [Phase 4 UI 深度打磨交接](docs/superpowers/handoffs/2026-08-01-ui-deep-polish-handoff.md)：歷史任務，未重新核驗；網路邊界、生成檢查與驗收要求按現行 AGENTS 執行。
