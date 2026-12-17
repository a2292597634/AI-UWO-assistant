# UWO Assistant

《Uncharted Waters Origin》國際服航海士資料查詢微信小程序。

開發規則見 [AGENTS](AGENTS.md)；當前版本、流程能力、驗收證據與未完成項集中在 [開發現況](docs/development/current-state.md)。

接續任務先看 [HANDOFF](HANDOFF.md)，重要選擇與取捨查 [DECISIONS](DECISIONS.md)，防錯提醒按需查 [LESSONS](LESSONS.md)（例如 `npm run -s lessons -- 公告 分享`，最多三條）。填寫與更新方式見[交接與決策機制](docs/development/handoff-and-decisions.md)。

## 當前開發入口

新端開發與上傳前先核對實際工程目錄及 AppID。舊端只供回溯。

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

`format` 與 `data:generate` 會寫回。只讀檢查用 `format:check` 和 `generate:check`。乾淨 checkout 缺少 CI PNG 時，在該隔離副本執行 `assets:ci`，避免覆寫原工作區。

完整命令見 [package.json](package.json)。主包及分包頁面經 runtime store 讀取資料，不直接引用生成物、tools、data/master 或 archive。domain 保持純 TypeScript，不使用 wx、Page、Component 或 setData。海圖點位及詳情頁技能橋接例外見[架構測試](tests/architecture/runtime-dependencies.test.ts)。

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

## 微信開發者工具

使用微信開發者工具開啟專案根目錄。`project.config.json` 啟用內建 TypeScript 編譯插件。

首次編譯後確認首頁顯示「航海助手」與「航海士名鑑」，且控制台沒有登入、網路、路由或 TypeScript 錯誤。

AI 可透過 `miniprogram-automator` 自行操作、截圖及驗收頁面；首次設定與命令參閱[小程序 AI 自主頁面驗收](docs/miniprogram-review.md)。

doctor 的配置／CLI 診斷、實際 SDK／頁面／元素探測、完整場景及外部驗收分開記錄。schema 2 報告含逐圖來源、fixture、實測尺寸／SDK 與 page／repository／external 分層結果；未執行的倉庫門禁不稱通過。頁面流程細節只以 [HTML 頁面規範](docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md) 為準。

### 兌換碼

首頁的「兌換碼」入口可保存多組玩家設定。設定只保存於目前裝置的小程序資料；兌換碼不保存，送出時由 `coupon-redemption` 雲函數代理官方網站提交。部署雲函數前請閱讀 [兌換碼 CloudBase 部署](docs/architecture/coupon-redemption-cloudbase.md)。
