# 新端回報參考表與配隊索引核對

兩項作業分開執行、備份與驗收。快照工具讀取部署中繼資料和參考表，線上盤點工具另讀取配隊必要欄位。兩者都不呼叫業務函數或寫入雲端。新端 AppID 為 `wxd0bc7afdc9cd334a`，業務環境為 `uwo-staging-d4guwh8hyd3932655`。以 [runtime 設定](../../miniprogram/runtime/cloudbase-config.ts)、工程設定和 [新舊端維護規則](dual-app-maintenance.md) 交叉核對。環境名稱含 staging 仍須保護實際資料，勿以舊端資源環境代替。

## 取得快照

在新端工程根目錄使用 Node 22、PowerShell 7.2 以上與已登入的 CloudBase CLI（`tcb.ps1`）。將輸出放在工程外的受控目錄。每次使用全新子目錄，保存變更前後兩份。下列範例在同一個 PowerShell 工作階段執行，兩項可各自選用。

```powershell
$root = Join-Path $env:LOCALAPPDATA ('UWO-verification/' + [guid]::NewGuid().ToString('N'))
$refs = Join-Path $root 'references'
$fleet = Join-Path $root 'fleet'

pwsh -NoProfile -NonInteractive -File tools/release/read-cloud-contracts.ps1 -Kind references -OutputDirectory $refs
if ($LASTEXITCODE -ne 0) { throw '參考表讀回失敗' }
npm run -s check:cloud-contracts -- references "$refs"
```

```powershell
pwsh -NoProfile -NonInteractive -File tools/release/read-cloud-contracts.ps1 -Kind fleet -OutputDirectory $fleet
if ($LASTEXITCODE -ne 0) { throw '配隊索引讀回失敗' }
npm run -s check:cloud-contracts -- fleet "$fleet"
```

- 讀回只用 `scf/GetFunctionAddress` 及 `tcb/DescribeTable`。函數壓縮包在記憶體核對 SHA-256 後只保存參考表。索引保存名稱、欄位順序與方向、唯一性、稀疏與部分篩選設定。最後才寫 `readback.json`。缺檔、缺權限或部分結果不可當作空集合。
- `check:cloud-contracts` 離線核對檔案摘要、目標及內容。結束碼 `0` 表示該項快照符合檢查條件，`1` 表示有差異或未完成盤點，`2` 表示參數、來源或檔案無法核對。結果只代表指定快照。摘要無法證明來源可信或時效，執行任何變更前須重新讀回並核對。
- `npm run verify` 覆蓋本機生成物與離線回歸，不會自動連線核對這兩項雲端狀態。保留取得時間、工程版本、指紋、核對結果及舊包備份。不得將臨時下載網址、帳號、配隊明細或任何憑證提交到倉庫。

## R03　回報參考表

1. 先核對 `local` 為空。工具按主資料重建預期名單，核對目錄、維護頁、版本、技能、職業及兩份函數參考表。檢查遺漏、多出、重複 ID 和不認識的欄位。發現本機漂移時，先查生成流程，不手改生成物。
2. `active` 對應 `officer-maintenance`。核對漏項是否都屬預期新增，確認沒有刪除舊 ID、未知欄位或其他線上變更。`legacy` 對應 `officer-custom`，採用獨立的短語言 ID 規則。線上舊投稿差異單列，不影響在用回報的結論，不連帶更新。
3. 取得部署授權後，先備份完整現用包及設定，逐檔核對其他內容。預期唯一差異為 `officer-maintenance/reference-data.json`。單檔候選只用於比對及組裝，不能當成整包發布。任何未預期差異都先停下核對，避免覆蓋其他線上修正。
4. 更新後在新目錄重新讀回，比對候選及線上檔案指紋，確認 `active.matches` 為真且舊投稿未變。用回報服務驗新舊人物及無效 ID。線上寫入測試須另有授權和專用測試帳號。失敗時先查有無同期變更，按核准的舊包回退再讀回，保留已收工單。舊表可能再次拒絕新增人物。

## R07　配隊唯一索引

### 線上唯讀盤點

在已獲讀取授權的新端工程中，使用本機已登入的 CloudBase CLI。此命令會連線，不納入 `verify`，也不接受外加環境、集合或資料庫命令。

```powershell
npm run -s check:fleet-inventory
```

1. [盤點工具](../../tools/release/check-fleet-inventory.ts)比對 AppID 與環境，以 `DescribeEnvs` 確認唯一執行中的資料庫實例與 PG 實例一致、文件擴充已啟用，再讀回 `fleet_configs` 的索引。目標不明時不查詢記錄。
2. 使用 [CloudBase NoSQL CLI](https://docs.cloudbase.net/cli-v1/db/nosql/execute) 執行固定的 [RunCommands](https://cloud.tencent.com/document/product/876/129012) 計數與查詢。新端實測須同時指定 `--instance-id`（當次核實的 PG 實例）及 `--database-name pgdoc_data`。省略連接器曾返回 `UnauthorizedOperation`，不能由此認定帳號沒有讀權限。先核對目標與參數，仍失敗才查授權，勿更換身分或擴權。這裡使用的是 NoSQL 連接器參數，不可套用為 SQL 函數的資料庫名稱。
3. 按文件 ID 排序，每頁最多 100 筆，僅取下方六個欄位，排除文件 ID 與配隊正文。每頁前後計數、全程總筆數與實收數須一致。明細僅在記憶體處理，輸出統計、索引判定與時間。`readback` 記錄頁數和首尾筆數。
4. 結束碼 `0` 表示盤點及索引均相符，`1` 表示已取得結果，但資料或索引不符，`2` 表示無法核對。分開查 `inventory.canBuildScopedKey`、`inventory.canRestoreOldKey` 與 `indexes.matches`。回退和切換條件不可互相替代。

計數一致無法排除同筆數的修改。此命令不建立交易快照或資料備份。正式變更前要在受控寫入窗口重新盤點、備份並演練恢復，不能僅憑一次通過的結果切換。

### 離線快照與已有盤點檔案

索引核對不讀取玩家文件。沒有完整盤點時 `inventory` 為 `null`，即使目標索引存在也不會通過。取得授權後在受控位置，從同一個一致性快照匯出最小欄位及獨立總筆數，逐頁核對無缺漏。可用一致且不碰撞的代碼代替 `ownerUid`，每個帳號的所有記錄必須能歸為同一組。切勿把診斷樣本當作全量資料。以下只展示輸入格式。

```json
{
  "envId": "uwo-staging-d4guwh8hyd3932655",
  "collection": "fleet_configs",
  "complete": true,
  "total": 1,
  "rows": [
    {
      "ownerUid": "示範帳號",
      "configId": "示範配置",
      "name": "主力",
      "normalizedName": "主力",
      "scope": "battle",
      "version": 1
    }
  ]
}
```

```powershell
npm run -s check:cloud-contracts -- fleet "$fleet" "$inventoryFile"
```

`$inventoryFile` 指向受保護的本機 JSON。工具只輸出統計，不查驗正文、時間戳、備份可恢復性或匯出者聲明的真實性。筆數不符、未標明完整或目標錯誤時不產生可通過的結論。

| 核對時點   | 處理方式                                                                                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 準備       | 取得變更授權，備份資料、索引定義及相關設定並在隔離環境演練還原。核對所有寫入端均按帳號、分類與去頭尾空白後的名稱判重，保留擁有者鎖與版本條件。                                                                                                                      |
| 盤點       | 缺失或非法分類歸入待分類統計，原件維持不變，不猜測為戰鬥。檢查原始名稱、ID、版本、`name.trim()` 與 `normalizedName`。重複 ID、同分類重名、同帳號戰鬥或冒險任一類超過 10 套都會阻擋切換。統計中的重複及超限數是組數。存在異常先經確認逐筆處理，再重新盤點。          |
| 建立與核對 | 限制寫入並等待在途操作結束，重做最後盤點。確認 `canBuildScopedKey` 為真。保留 `ownerUid + configId` 唯一鍵，先建立並讀回完整、非稀疏、無部分篩選且各欄位升序的 `ownerUid + scope + normalizedName` 唯一鍵。核對鍵已生效、其他索引沒有漂移，失敗時保留舊約束。       |
| 切換       | 兩鍵並存時舊鍵仍會阻擋跨分類同名，`indexes.matches` 會保持為假。僅在新鍵及盤點均確認後，於核准窗口處理精確匹配的舊鍵。遇到未知唯一鍵、欄位不符或中途寫入，停止並重新評估。                                                                                          |
| 驗收       | 再次讀回及完整盤點，核對 `indexes.matches`、帳號隔離、戰鬥與冒險可同名、同類併發只成功一次、改名、未分類可見、分類與各 10 套上限。線上寫入驗收另行授權。                                                                                                            |
| 回退       | 先限制寫入並重做完整盤點。缺少盤點、`canRestoreOldKey` 為假或已有跨分類同名時，禁止直接重建舊鍵。保留新約束，單獨確認無損方案，不自動改名、刪檔、移類或覆蓋整庫。符合回退條件時也要先核對備份及變更後增量，再經授權恢復舊約束並讀回，避免任何無唯一約束的寫入窗口。 |

配隊欄位沿用[配置存取規範](../architecture/fleet-configuration-cloudbase.md)。本機演練見[索引與盤點](../../tests/release/fleet-index.test.ts)和[倉儲約束](../../tests/fleet-config/fleet-config-repository.test.ts)，實際資料庫的建索引狀態及交易競態仍須在核准環境驗證。
