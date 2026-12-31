# 補收官網活動公告

## 接手摘要

- 任務 `phase-20261231-17441801-announcement-events-source`。Dell，Codex，2026-12-31 18:08 +08:00。狀態 `done`，增量部署、補文、定時回讀及本機門禁已完成。Git 檢查與整合見[任務 PR](https://github.com/a2292597634/AI-UWO-assistant/pulls?q=is%3Apr+head%3Acodex%2Fphase-20261231-17441801-announcement-events-source)。
- 北京時間 15:00，官網分別在「公告」與「活動」發布 ID `1798685087060020291` 和 `1798685117475003897`。原採集只讀 `notice_tw` 前兩頁，篩選亦限定該欄目。15:00 雲端輪次成功保存商品一篇。活動詳情可由既有解析器正常讀取。
- 線上 17:50 只增量更新新端 `game-announcements-sync` 的 `source.js`、`index.js`。17:51 用既有管理計時入口補跑一輪，保存新年活動一篇。17:51:41 讀回清單及正文，清單 31 篇增至 32 篇，新年活動與原商品同在，未新增九則舊活動。
- 18:00 原有微信 Timer 正常觸發。18:01:56 再讀回清單與正文，版本及 32 篇清單均一致。

## 候選身份與保護

- Dell 固定入口 `E:/AI UWO assistant` 開工時乾淨，HEAD、本地 main、origin/main 及即時遠端均為 `5f6c583a58bac33381f877bddf62bbe8713e473a`。任務另放 `E:/UWO-worktrees/phase-20261231-17441801-announcement-events-source`，分支同名並加 `codex/`。
- 變更含採集兩檔、定向回歸、採集架構文檔、交接與 [L-06](../../../LESSONS.md)。隔離副本準備三張 CI 素材及鎖定依賴。候選提交與線上版本分開核對。
- 本機證據在 `E:/AI-UWO-verification/20261231-announcement-event-missing`。`tested-production-files.json` 與 `deployed-diff.json` 確認上線身分。部署前後完整包和設定備份受 Windows ACL 與 DPAPI 保護，僅本機使用。

## 實作與決策

- 依 [D-0005](../../../DECISIONS.md#d-0005)、[D-0019](../../../DECISIONS.md#d-0019)、[D-0020](../../../DECISIONS.md#d-0020) 和[靜態分發方案](../../architecture/announcement-static-delivery.md)運作。單一 15 分鐘排程並行讀取「活動」首頁，含即將開始活動，以官網 ID 合流。以切換時觀察到的九則活動 ID 當既有基線，不沿活動來源補入舊文。
- 原公告首頁失敗時不讀孤立次頁，仍可採用可信活動首頁。活動失敗由 `eventListUnavailable` 標記，403 另記 `eventListDenied`。已知文章沿原規則檢查最新一篇，新文在同一靜態版本發布流程去重。
- 一般 CloudBase 檔案下載命令未能取得 PG-backed 公告物件。已由私有公告 bucket 原有簽名讀取入口核驗，原始短期位址及憑據均未保存在報告。

## 驗證與限制

| 層級             | 結果   | 命令／場景、候選身份與證據位置                                                  |
| ---------------- | ------ | ------------------------------------------------------------------------------- |
| 紅測試／重現     | 通過 | 官網兩個欄目的真實列表與正文重播，原版採集只含商品。排程入口回歸先得 1 篇，修正後得 2 篇。 |
| 相關檢查         | 通過 | Node 22.23.4 公告近期專項 7 檔 120 項。包含去重、舊活動排除、最新改稿及兩個來源獨立失敗。 |
| 完整門禁         | 通過 | 首輪有 1 項留言板封包測試因遞迴複製函數目錄下的本機依賴而逾時。依 CI 改用獨立目錄和 `NODE_PATH` 後重跑，通過 323 檔 5,232 項及 105 項資料契約。見 `verify-isolated.log`。 |
| 頁面／模擬器     | 不適用 | 本次為雲端採集修復，無頁面檔案變更。 |
| 乾淨 checkout    | 見 CI | 兩個部署文件的雜湊已對照已測候選。 |
| 遠端 CI          | 見 PR | [任務 PR](https://github.com/a2292597634/AI-UWO-assistant/pulls?q=is%3Apr+head%3Acodex%2Fphase-20261231-17441801-announcement-events-source)保留候選提交及檢查。 |
| 真機／真雲／發布 | 真雲通過 | 真雲 7,611 檔逐檔比對，僅兩檔變更，20 項設定一致。線上清單和正文已讀回，記錄見 `cloud-list-after.json`、`cloud-list-after-timer.json`。定時輪次見 `cloud-rounds-after.json`。真機與通知實收未驗，無小程序版本上傳或發布。 |

- 手動一輪 `saved=1`、`failed=0`、`queued=1`、`sent=0`。18:00 自然輪次 `saved=0`、`failed=0`、`queued=0`、`sent=0`、`sendFailures=0`，活動列表無錯誤。兩輪「公告」欄各有一頁 403。每輪額外一次官網列表請求，資源點變化未按實際帳單核驗。

## 授權與後續

- 使用者要求直接修復並優先補入漏文。本輪執行新端採集函數最小增量部署及一次既有管理入口補跑。
- 使用者已授權提交、推送與合併，Git 整合與雲端修復分開驗證。提交訊息 `fix(announcements): 補收官網活動公告`。
- 接手先讀本記錄與 [靜態分發方案](../../architecture/announcement-static-delivery.md)，按本機證據核對雲端兩檔、同一排程結果及候選門禁。
- 經驗總結。漏文排查先對照官網實際欄目、有效 ID 及逐輪寫入結果。用兩個欄目的真實列表驗證入口。
