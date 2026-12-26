# Fleet Configuration CloudBase Deployment

> 新端 `fleet_configs` 的目標環境、完整盤點、唯一鍵切換及回退條件見[新端資料與索引核對](../development/cloud-data-guards.md)。下方舊環境及部署範例僅供歷史回溯，勿據此變更新端或共享舊端資源。

## Environment

| Setting             | Value                                                   |
| ------------------- | ------------------------------------------------------- |
| Environment ID      | `cloud1-d7gxfuxfe813b4eaa`                              |
| Source              | `data/assets/cloudbase-manifest.json` → `cdnOrigin`     |
| Cloud function root | `cloudfunctions/` (configured in `project.config.json`) |

## Cloud Function: `fleet-config`

### Directory Structure

```
cloudfunctions/fleet-config/
  index.js                    — Entry point, reads OPENID from wx-server-sdk context
  fleet-config-service.js     — Pure business rules (ownership, limits, versioning)
  fleet-config-repository.js  — CloudBase database read/write
  package.json                — Dependencies (wx-server-sdk)
```

### Deployment

1. In WeChat DevTools, right-click `cloudfunctions/fleet-config/` → **Upload & Deploy: Cloud install**
2. Or use CloudBase CLI: `tcb fn deploy fleet-config`

### Database Collection

Create the collection `fleet_configs` in the CloudBase console with the following indexes:

| Field                                   | Direction  | Type            |
| --------------------------------------- | ---------- | --------------- |
| `ownerUid`                              | ascending  | standard        |
| `configId`                              | ascending  | standard        |
| `ownerUid` + `configId`                 | ascending  | unique compound |
| `ownerUid` + `scope` + `normalizedName` | ascending  | unique compound |
| `updatedAt`                             | descending | standard        |

`scope` 只允許 `battle`、`adventure` 或 `unclassified`。既有資料缺少或含有無效
`scope` 時，一律視為 `unclassified`，不可依配置內容自動推測類型。
`normalizedName` 是服務端 trim 後持久化的名稱；名稱唯一性只在同一個 `scope` 內生效，
因此戰鬥與冒險可以各自擁有同名配置。既有資料在建立唯一索引前，必須先以
`name.trim()` 回填 `normalizedName`，並只處理同一 scope 的重複名稱。

`fleet_configs` 的必要資料欄位：

| 欄位             | 值／規則                                          |
| ---------------- | ------------------------------------------------- |
| `ownerUid`       | 由 Cloud Function 的登入上下文取得                |
| `scope`          | `battle`、`adventure` 或 `unclassified`           |
| `name`           | 1–30 個 Unicode 字元                              |
| `normalizedName` | `name.trim()` 的結果，用於同 scope 名稱唯一性檢查 |
| `version`        | 樂觀鎖定版本；每次更新或分類成功後遞增            |

部署遷移可以將缺少 `scope` 的舊記錄回填為 `unclassified`，但不得替舊記錄自動判定為
戰鬥或冒險。使用者首次進入配置管理時，必須逐筆選擇目標類型；分類操作需攜帶
`configId`、`expectedVersion` 和 `targetScope`，並重新檢查目標類型上限與同 scope 名稱衝突。

為了讓「同 scope 名稱檢查、10 筆上限檢查、寫入」具備原子性，另建立
`fleet_config_owner_locks` 集合；每個 owner 使用 `owner_${encodeURIComponent(ownerUid)}`
作為穩定文件 ID。鎖文件的 `configs` 欄位按 `battle`、`adventure`、`unclassified` 保存
`configId`、底層 `recordId` 與 `normalizedName` 的輕量索引。
`createConfig`、`saveAsConfig`、`renameConfig`、`classifyConfig` 和刪除操作會在
CloudBase server-side transaction 內以 `doc()`／`add()` 更新鎖文件與 `fleet_configs`；
交易外才允許使用 `where()` 建立舊資料的首次索引快照。交易衝突由 `runTransaction`
重試，故不依賴 `count -> if -> insert` 的非原子流程。唯一索引是資料庫層的第二道防線。

### Security

- No client-side collection access rules needed — the page calls the cloud function, not the database directly.
- `ownerUid` is always read from `cloud.getWXContext().OPENID` in the function entry — never accepted from client payload.
- No personal profile APIs (`getUserProfile`, `getUserInfo`, phone number) are called.

### Function Limits

- 每位使用者的 `battle` 與 `adventure` 命名空間各最多 10 套配置；`unclassified` 舊配置不計入任一已分類上限
- 配置名稱為 1–30 個 Unicode 字元，服務端 trim；同一命名空間內唯一，並持久化為 `normalizedName`
- `listMyConfigs`、`loadConfig`、`createConfig`、`saveAsConfig`、`updateConfig`、`renameConfig`、`deleteConfig` 均必須使用已分類的 `scope`
- `listUnclassifiedConfigs` 僅回傳待分類舊配置；`classifyConfig` 只能將單筆配置移入 `battle` 或 `adventure`，並檢查版本、上限與名稱衝突
- 使用版本號進行樂觀鎖定，以偵測並發修改衝突

### Runtime Network Boundary

The project enforces an offline-first runtime boundary:

- `wx.cloud.init` → allowed only in `miniprogram/app.ts`
- `wx.cloud.callFunction` → allowed only in `miniprogram/runtime/fleet-config-service.ts`
- All other `wx.cloud`, `wx.request`, `wx.downloadFile`, and remote URLs remain forbidden

### Verification

Before manual testing:

```powershell
# Full project gate
npm run verify

# Runtime network check
npm run check:runtime-network

# Cloud function tests
npx vitest run tests/fleet-config/

# Adapter tests
npx vitest run tests/runtime/fleet-config-service.test.ts
```

### Manual Acceptance

1. 分別新開戰鬥與冒險配隊，確認中間顯示「登入」。先編輯隊伍，再登入。已核實的身分可複用，登入後展開本類清單，不自動載入或提示另存。
2. 不選配置直接收起，再展開時保留編輯。無配置時可新建或保存目前草稿。按最近使用時間排列，超過四套時捲動至末項。
3. 點整行載入，成功後收起。切換失敗時保留原編輯並可重試。點目前使用的配置只收起，從「更多」選「重新載入」才重讀。
4. 「另存為」為目前內容建立副本，確認原配置未被覆蓋。保存與新建成功後收起，改名與刪除後保持展開。詳見 [D-0018](../../DECISIONS.md#d-0018)。
5. 從另一台裝置載入 — 顯示相同的配置列表
6. 建立 10 套戰鬥與 10 套冒險配置 — 驗證任一命名空間的第 11 套均被上限訊息拒絕；同名配置可各自在兩個命名空間建立一次
7. 準備一筆缺少有效 `scope` 的舊記錄 — 驗證它出現在待分類列表，且必須逐筆分類；驗證分類會檢查目標命名空間上限與重複名稱
8. 在裝置 A 修改，再在裝置 B 修改 — 驗證保存時顯示衝突對話框
9. 強制覆蓋 — 驗證版本遞增且資料持久化
