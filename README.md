# UWO Assistant

《Uncharted Waters Origin》國際服航海士資料查詢微信小程序。

開發規則見 [AGENTS](AGENTS.md)；當前版本、流程能力、驗收證據與未完成項集中在 [開發現況](docs/development/current-state.md)。

接續任務先看 [HANDOFF](HANDOFF.md)，重要選擇與取捨查 [DECISIONS](DECISIONS.md)，防錯提醒按需查 [LESSONS](LESSONS.md)（例如 `npm run -s lessons -- 公告 分享`，最多三條）。填寫與更新方式見[交接與決策機制](docs/development/handoff-and-decisions.md)。

## 當前開發入口

新端為唯一開發目標，固定入口 `E:\AI-UWO-new`，AppID `wxd0bc7afdc9cd334a`。新端代碼統一整合到 `main`；日常從最新 `main` 建短期分支，PR 目標統一為 `main`。實際主線提交與 CI 以開發現況的遠端入口為準。舊端已停更，代碼與共享舊雲資源保留。

發布與封存流程見 [維護手冊](docs/development/dual-app-maintenance.md)，進度見 [收尾記錄](docs/development/2026-11-12-repository-closeout.md)，後續事項見 [待辦清單](docs/development/backlog.md)。

## 本機安裝

使用 Node `>=22 <23`、npm `>=10`；不由工具自動切換或安裝環境。

```powershell
npm.cmd ci
```

## 完整驗證

```powershell
npm.cmd run verify
```

此命令依序執行只讀預檢、格式檢查、ESLint、TypeScript、Vitest、網路邊界、套件體積、UI／重大事件素材、發布 manifest、資料審計及只讀生成檢查。

`generate:check` 比較兩次暫存輸出與當前候選，合法待提交產物不因與 Git index 不同而失敗；漂移、非確定、輸入變動、構建失敗分開報告。`format` 與 `data:generate` 會寫回，預檢和生成檢查不會。乾淨 checkout 缺少三張 CI PNG 時，在該隔離副本執行 `assets:ci`，不盲目覆寫原工作區。

### 單獨驗證命令

| 命令                                         | 說明                                              |
| -------------------------------------------- | ------------------------------------------------- |
| `npm run workflow:preflight`                 | 只讀環境／輸入預檢                                |
| `npm run workflow:preflight -- --scope page` | 頁面配置／公共私有基礎庫診斷，實際 SDK 探測未執行 |
| `npm run format:check`                       | Prettier 格式檢查                                 |
| `npm run lint`                               | ESLint 檢查                                       |
| `npm run typecheck`                          | TypeScript 型別檢查                               |
| `npm test`                                   | 全部單元/契約測試                                 |
| `npm run check:runtime-network`              | 檢查現有精確 CloudBase／CDN 網路例外邊界          |
| `npm run data:check`                         | 資料審計 + Schema 檢查                            |
| `npm run generate:check`                     | 驗證生成產物確定性                                |
| `npm run check:architecture`                 | 架構邊界與依賴方向                                |
| `npm run check:runtime-contract`             | 生成資料契約驗證                                  |

## 專案架構

```
data/master/          → Canonical 主資料（唯一可人工維護資料源）
tools/import/         → 資料匯入器（voyage.tw → canonical）
tools/data-pipeline/  → 資料生成器（canonical → 運行資料）
tools/asset-pipeline/ → 素材管線
tools/quality/        → 品質工具

miniprogram/
├─ contracts/          → 共享型別契約（生成器 + 運行端共用）
├─ domain/             → 純 TypeScript 查詢/篩選/排序（無框架依賴）
├─ runtime/            → 運行時 Store（唯一讀取生成資料的模組）
├─ presenters/         → ViewModel 轉換層
├─ generated/          → 自動生成 CommonJS 資料（不可手改）
├─ pages/              → 頁面控制器（薄層，只做事件轉發與 setData）
└─ subpkg-detail/      → 詳情分包（含自動生成分片與 loader）

tests/
├─ architecture/       → 架構門禁測試
├─ runtime-contract/   → 生成資料契約測試
├─ domain/             → 查詢/篩選單元測試
├─ presenters/         → Presenter 單元測試
├─ runtime/            → Store/Presenter 測試
├─ data-contract/      → 資料契約測試
├─ data-pipeline/      → 管線測試
└─ import/             → 匯入測試
```

### 依賴方向

```
pages → presenters → domain + runtime stores → contracts → generated
```

禁止依賴：

- `pages → generated`（必須透過 Store）
- `pages → data/master`、`archive`、`tools`
- `domain → wx`、`Page`、`Component`、`setData`

## 來源資料一次性匯入

```powershell
npm run import:download   # 下載 json_char.js 和 lang_1.js
npm run import:run        # 解析、轉換、校驗、輸出候選資料
```

匯入結果輸出至 `artifacts/import-candidates/officers`。候選須審核採納後才維護 master；archive 只讀。`pipeline:full` 的 import 產候選，後續素材和生成使用現有 master，不自動採納。

貿易品另用 `npm run import:run:trade` 產生 `artifacts/import-candidates/trades/trade-goods.json`。舊參數 `--promote` 會留下候選並以非零狀態提示人工審核。可先用 `git diff --no-index -- data/master/trade-goods.json artifacts/import-candidates/trades/trade-goods.json` 查看差異，再按 ID 採納有依據的更新，保留現有人工補錄及地圖關聯。採納後執行 `npm run data:check`，再重新生成。

## 資料生成

```powershell
npm run data:generate     # 從 data/master/ 生成所有運行資料
```

生成產物：

- `miniprogram/generated/catalog.js` — 航海士名冊
- `miniprogram/generated/skills.js` — 技能字典
- `miniprogram/generated/dictionaries.js` — 列舉字典
- `miniprogram/generated/dataset-meta.js` — 資料集元資訊
- `miniprogram/subpkg-detail/details-N.js` — 詳情分片
- `miniprogram/subpkg-detail/detail-index.js` — 詳情索引
- `miniprogram/subpkg-detail/detail-loaders.js` — 詳情靜態載入器

## 微信開發者工具

使用微信開發者工具開啟專案根目錄。`project.config.json` 啟用內建 TypeScript 編譯插件。

首次編譯後確認首頁顯示「航海助手」與「航海士名鑑」，且控制台沒有登入、網路、路由或 TypeScript 錯誤。

AI 可透過 `miniprogram-automator` 自行操作、截圖及驗收頁面；首次設定與命令參閱[小程序 AI 自主頁面驗收](docs/miniprogram-review.md)。

doctor 的配置／CLI 診斷、實際 SDK／頁面／元素探測、完整場景及外部驗收分開記錄。schema 2 報告含逐圖來源、fixture、實測尺寸／SDK 與 page／repository／external 分層結果；未執行的倉庫門禁不稱通過。頁面流程細節只以 [HTML 頁面規範](docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md) 為準。

### 兌換碼

首頁的「兌換碼」入口可保存多組玩家設定。設定只保存於目前裝置的小程序資料；兌換碼不保存，送出時由 `coupon-redemption` 雲函數代理官方網站提交。部署雲函數前請閱讀 [兌換碼 CloudBase 部署](docs/architecture/coupon-redemption-cloudbase.md)。

## 技術棧

- **框架**：原生微信小程序 + Glass-Easel
- **語言**：人工維護邏輯使用 TypeScript；自動生成資料使用 JavaScript/CommonJS
- **開發工具**：微信開發者工具內建 TypeScript 插件
- **測試**：Vitest（單元、契約、架構）
- **品質**：Prettier、ESLint、tsc、generate:check、runtime-network guard
