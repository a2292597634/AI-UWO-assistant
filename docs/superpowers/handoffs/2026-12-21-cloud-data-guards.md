# 新端回報參考表與配隊索引核對

## 接手摘要

- 任務 `phase-20261221-21004601-cloud-data-guards`。Codex 在 Dell 於 2026-12-21 22:27 +08:00 更新。配隊真實盤點已完成，本機候選 `ready`，正式服務維持原狀。第一批已經 [PR #56](https://github.com/a2292597634/AI-UWO-assistant/pull/56) 合入 main，未部署或上傳。
- 健壯性審查第二批只做 R03 和 R07。目標是能攔住落後的回報名單、錯誤的配隊索引與未完整盤點，並分開備妥最小差異、回退原件及本機演練。正式切換須另獲授權。
- 先核對下方候選和本機 `delivery.json`，按[作業規範](../../development/cloud-data-guards.md)分開取得新快照。R03 須先核對整包與設定，R07 須先取得完整、同一時點的授權盤點及可還原備份。沒有完整盤點不得切換索引。

## 候選身份與保護

- Dell 任務工作樹為 `E:\UWO-worktrees\phase-20261221-21004601-cloud-data-guards`，分支 `codex/phase-20261221-21004601-cloud-data-guards`。21:17 +08:00 本機 HEAD、本機 main、origin/main 和遠端 main 均為 `f4a188bd0ace80cc9df3dedb4b5f051e22435c64`。第二批無提交。
- 本機證據根目錄為 `E:\AI-UWO-verification\phase-20261221-21004601-cloud-data-guards`。審查源為同級 `phase-20261221-13320401-resilience-review\UWO-健壮性审查.md`。22:27 再核對主線無變動。採用子目錄 `R07-20261221-2218` 內的 `delivery.json`、`files.json` 和 `batch2.patch` 識別本輪候選，根目錄原先的 14 檔結果保留為歷史。保留任務工作樹、依賴 junction、既有外部測試依賴及 staging 的忽略檔。日常目錄已有的設定、名冊樣式和技能均未帶入。
- 已跟蹤的修改為 `HANDOFF.md`、`LESSONS.md`、`docs/architecture/fleet-configuration-cloudbase.md`、`package.json`、`tests/cloudfunctions/officer-error-report-service.test.ts` 和 `tests/fleet-config/fleet-config-repository.test.ts`。
- 新增本記錄、`docs/development/cloud-data-guards.md`、`tools/release/read-cloud-contracts.ps1`，以及 `tools/release/` 下 `check-cloud-contracts.ts`、`check-fleet-inventory.ts`、`officer-references.ts`、`fleet-index.ts` 與 `tests/release/` 同名的四份 `.test.ts`。無依賴、頁面、生成物、主資料、業務服務或網路白名單改動。

## 實作與決策

- 依[配置存取](../../architecture/fleet-configuration-cloudbase.md)、[新舊端維護](../../development/dual-app-maintenance.md)、[D-0001](../../../DECISIONS.md#d-0001)、[D-0002](../../../DECISIONS.md#d-0002) 和 [L-24](../../../LESSONS.md)。沿用既有分類、身分及生成規則。無新增長期決策。
- R03 兩次讀回的兩個函數包摘要一致。與本機各自已知檔案對照，均只差參考表。在用版本 648 人，比主資料少 3 人、5 項技能、1 個職業。現有生成物已正確，無須重寫。只為 `officer-maintenance` 留單檔候選與線上原件。舊投稿另列差異，沒有封裝或更新。
- R07 讀回 7 個索引，現用唯一鍵缺 `scope`。真實倉儲接記憶體測試庫，分別演練舊鍵、雙鍵、新鍵、同分類併發、改名、待分類及回退阻擋。保留 `ownerUid + configId`。初版僅備份索引，曾因 `RunCommands` 返回 `UnauthorizedOperation` 停止盤點。
- 22:16 以同一身分核對現用 PG 實例並明確傳入 `--instance-id` 和 `--database-name pgdoc_data`，計數、分組與六欄盤點一致。新增 `npm run -s check:fleet-inventory`，無須修改權限。22:26 再驗前後各 2 筆，均為戰鬥，無缺欄、同類或跨類重名、重複 ID 或超限。資料符合目標唯一鍵的檢查條件，舊名稱鍵仍在。正式切換前須限制寫入、重驗並備份最新增量。
- 22:24 另將該集合兩份完整文件以目前 Windows 使用者身分加密，獨立於驗證包存放。密文及離線檢查腳本位置只記在本機交付資料。讀回與解密內容一致，兩份都能以本機記憶體倉儲載入，跨帳號均拒絕。未驗證異機解密、雲上恢復或整庫備份。初次型別檢查發現 `Object.hasOwn` 與工程目標不符，已換相容寫法並重驗，未調整編譯設定。

## 驗證與限制

| 層級 | 結果與證據（僅本機） |
| --- | --- |
| 重現與紅綠 | `r03-rehearsal.json` 以線上表在本機重現 3 人被拒，候選允許全部 651 人，未知 ID 仍拒絕。`r03-unknown-red.log`、`r07-sim-red.log`、`r07-bounds-red.log`、`cli-integrity-red.log` 記錄修復前失敗，對應綠測試及專項回歸通過 |
| 相關檢查 | `focused-final.log` 中 Vitest 覆蓋 release、cloudfunctions、fleet-config，26 個檔案共 452 項通過。首版 `types-1.log` 失敗後 `types-2.log` 通過。追驗見 `live-diagnostics-red.log` 和 `live-diagnostics-green.log` |
| 完整門禁 | 對 `files.json` 所列候選執行 `npm run verify`。最終結果、結束碼與候選比對見 `delivery.json`、`verify.log`，不沿用第一批 CI |
| 真雲只讀 | 讀回成功。回報表仍落後。配隊見 `live-confirm.log`，`check:fleet-inventory` 回傳 1 的原因為舊索引仍在。盤點與本機還原已完成，見 `offline-restore.json`。未改動線上狀態 |
| 演練 | `r03/manifest.json` 及 `r07/plan-and-rehearsal.json`，只代表本機候選及合成記錄 |
| 頁面／模擬器 | 不適用，未變更小程序及共享運行碼 |
| 乾淨 checkout／遠端 CI | 第二批未提交，未執行獨立乾淨提交或遠端驗證 |
| 真機／真雲寫入／發布 | 未執行。實際新舊身分、新增回報、索引建置、真實併發及回退未驗收 |

## 授權與後續

- 使用者只確認第一批提交、推送與合併，第二批繼續在本機實作。第二批未授權提交、推送、合併、雲端資料寫入、索引變更或舊投稿更新。兩批均未授權部署、上傳、送審或發布。
- 擬用提交訊息為 `feat(release): 增加回報參考表與配隊唯一索引核對`。先讀[專題規範](../../development/cloud-data-guards.md)，核對最終候選、驗證結果和授權後再處理。按 [AGENTS](../../../AGENTS.md) 保留當前工作與歷史證據。
