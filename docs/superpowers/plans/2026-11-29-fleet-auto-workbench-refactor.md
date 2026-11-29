# 配隊自動工作區重構實施計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 讓戰鬥與冒險配隊頁的自動模式清楚表達目標、目前累計、計算範圍和方案影響。

**Architecture:** 先以離線可點擊 HTML 草圖確認視覺層級，再調整既有 Presenter 和兩頁 WXML/WXSS/Controller。保留現有 Solver、Proposal、配置保存和共用面板；兩頁目標列帶入範圍正確的目前技能累計，所有技能條目及共用方案預覽使用既有 `skill-icon`。

**Tech Stack:** 微信小程序 WXML/WXSS、TypeScript、現有 Vitest 與 `tools/miniprogram-review` DevTools 場景。

**Spec:** `docs/superpowers/specs/2026-11-29-fleet-auto-workbench-refactor-design.md`

## Global Constraints

- 必須從最新 `main` 建立短期任務分支，不得在 `main` 開發。
- 編碼前完整閱讀 `docs/superpowers/specs/2026-08-09-design-foundation-design.md`。
- 頁面驗收遵循 `docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md`，使用實際 DevTools 截圖產出 `report.html`。
- UI 與資料僅使用繁體中文；不得新增依賴、網路例外、遠端資源、資料 schema 或無關改動。
- 不修改 `archive/`、`data/master/`、`miniprogram/generated/` 或 Cloud Function。
- 不 commit/push；commit 前須另行展示變更、驗證結果與訊息並取得使用者確認。
- 目標與計算按鈕左右並排；重要操作最小高度遵循 `88rpx`，不得為了節省高度縮小觸控熱區。
- 技能目標、追蹤、統計、選擇面板與方案差異需顯示技能圖示或元件內建的文字 fallback。

## Review Focus

- 戰鬥頁只顯示所選船的技能累計；切船後不得沿用舊船數值。
- 冒險頁的目前累計需合併全艦隊貢獻；缺失技能/航海士參照不得偽裝成已達成。
- 冒險追蹤行直接顯示全艦隊目前等級；戰鬥舊 Lv.0 目標只能表達追蹤、不參與計算。
- 技能選擇面板取消不得產生空目標；選取既有 Lv.0 追蹤技能只能提升一次。
- 戰鬥選取技能填入舊空槽後預設 Lv.1；取消選擇保留原空槽等級。
- 重複選取優化目標保留既有錯誤語義，不可建立重複列。
- 任一技能圖檔尚未就緒或載入失敗時，技能列仍保留 `skill-icon` 的可辨識 fallback，不造成空白或列高跳動。
- 計算取消與預覽取消不改隊伍；未保留鎖定成員或不可套用約束的結果需照既有預覽契約表達。

---

### Task 1: 可點擊草圖與回饋閘門

**Files:**
- Create: `artifacts/miniprogram-review/2026-11-29-fleet-auto-workbench-prototype/index.html`（本地忽略產物，不進小程序包）

- [ ] 完成戰鬥/冒險切換、目前船/全艦隊範圍、目前/目標等級、技能圖示、新增目標選擇、並排主要操作、計算進度、方案預覽、取消/套用/撤銷的互動。
- [ ] 明示人員及計算結果只是草圖示意；手動配隊只顯示沿用現況的提示。
- [ ] 驗證技能篩選後的選項索引正確、點擊新增和取消都符合預期；冒險追蹤目標可轉為 Lv.1 優化目標。
- [ ] 將本地 HTML 草圖交給使用者預覽，等候回饋；回饋前不得修改小程序頁面程式碼。

### Task 2: Presenter 目標進度

**Files:**
- Modify: `miniprogram/presenters/battle-fleet-presenter.ts`
- Modify: `miniprogram/presenters/adventure-fleet-presenter.ts`
- Modify: `miniprogram/presenters/fleet-proposal-presenter.ts`
- Test: `tests/presenters/battle-fleet-presenter.test.ts`
- Test: `tests/presenters/adventure-fleet-presenter.test.ts`
- Test: `tests/presenters/fleet-proposal-presenter.test.ts`

**Interfaces:**
- 兩個 target view model 均增加 `currentLevel: number`；UI 依 `currentLevel` 和 `targetLevel` 顯示達成狀態/差值，沿用既有 `skillIconPath`。
- 戰鬥值來自當前船技能摘要；冒險值來自全艦隊技能摘要。
- `FleetProposalTargetDiffView` 增加 `skillIconPath: string`，從既有 skill record 投影 `ip`。

- [ ] RED：測試戰鬥目標顯示當前船的累計，不混入另一艘船；空目標顯示零且不達成。
- [ ] RED：測試冒險目標的累計合併所有船的貢獻，Lv.0 追蹤列與優化列分類不變。
- [ ] GREEN：在現有摘要資料上建立 skillId 對照，投影 `currentLevel`；缺失摘要回退零，不修改 Solver。
- [ ] GREEN：執行兩個 Presenter 測試檔並確認新案例通過。

### Task 3: 戰鬥自動目標選擇

**Files:**
- Modify: `miniprogram/subpkg-fleet/pages/index/index.ts`
- Modify: `miniprogram/subpkg-fleet/pages/index/index.wxml`
- Modify: `miniprogram/subpkg-fleet/pages/index/index.wxss`
- Modify: `miniprogram/subpkg-fleet/pages/index/index.json`
- Modify: `miniprogram/domain/battle-fleet.ts`
- Test: `tests/pages/fleet-page.test.ts`
- Test: `tests/domain/battle-fleet.test.ts`

- [ ] RED：覆蓋 `onAddTarget` 開啟選擇面板但不新增空目標、取消不改目標、選取後新增 Lv.1 目標並關閉面板。
- [ ] RED：覆蓋舊空槽目標為 Lv.7 時取消保留原值、選取技能後新目標重設為 Lv.1。
- [ ] GREEN：新增頁面本地 `showTargetPicker` 狀態；自動模式以明確按鈕開啟既有 picker 的 sheet 樣式，手動模式維持原內嵌選技能流程。
- [ ] GREEN：填充舊空槽時保留目標 ID、但將新選入技能的目標等級設為 Lv.1。
- [ ] Lv.0 戰鬥目標顯示目前值與「追蹤中，不參與計算」；正數目標才顯示達成/差值。
- [ ] 註冊既有 `skill-icon`；目標及技能統計行均顯示圖示或 fallback。
- [ ] 在目標列顯示目前/目標等級和文字狀態；標明「僅計算目前船」，計算按鈕標明影響範圍。
- [ ] 將「新增優化目標」與「計算目前船方案」放在同一行，重要按鈕保留至少 `88rpx` 高度。
- [ ] 執行 `tests/pages/fleet-page.test.ts`，並確認既有船切換、重複目標與方案預覽行為保留。

### Task 4: 冒險全艦隊目標層級

**Files:**
- Modify: `miniprogram/pages/adventure-fleet/index.wxml`
- Modify: `miniprogram/pages/adventure-fleet/index.wxss`
- Modify: `miniprogram/pages/adventure-fleet/index.json`
- Test: `tests/pages/adventure-fleet-page.test.ts`

- [ ] RED：覆蓋每個優化目標同列顯示目前/目標等級，追蹤區保持預設展開並有「不參與計算」說明。
- [ ] RED：覆蓋每條展開追蹤項目顯示其全艦隊目前累計等級。
- [ ] GREEN：沿用既有 `showTargetPicker` 與技能選取事件；目標區明確標明全艦隊範圍，目標列展示 Presenter 累計值。
- [ ] 註冊既有 `skill-icon`；優化目標、展開的追蹤列表與技能統計均顯示圖示或 fallback。
- [ ] 保持新增/計算按鈕左右並排並收緊區塊間距，不縮小重要操作熱區。
- [ ] 保持追蹤清單展開及兩類目標分區；不增加 Solver 輸入或改變 Lv.0 promotion/duplicate 語義。
- [ ] 執行 `tests/pages/adventure-fleet-page.test.ts`，確認目標編輯、追蹤提升、取消預覽和撤銷流程不回退。

### Task 5: DevTools 場景與頁面報告

**Files:**
- Modify: `tools/miniprogram-review/scenarios/battle-calculation.json`
- Modify: `tools/miniprogram-review/scenarios/adventure-calculation.json`
- Modify: `miniprogram/components/result-preview-sheet/index.wxml`
- Modify: `miniprogram/components/result-preview-sheet/index.wxss`
- Modify: `miniprogram/components/result-preview-sheet/index.ts`
- Modify: `miniprogram/components/result-preview-sheet/index.json`
- Test: `tests/pages/fleet-page.test.ts`
- Test: `tests/pages/adventure-fleet-page.test.ts`

- [ ] 更新兩個現有場景：戰鬥點「新增優化目標」後選技能並驗證進度；冒險檢查目標進度、追蹤行目前等級與追蹤說明；兩者均驗證範圍文字及方案預覽。
- [ ] 共用方案預覽註冊 `skill-icon`、接收頁面 `assetReady` 並在每個目標差異列顯示圖示或 fallback。
- [ ] `watchPaths` 加入對應 Presenter 檔案，並保留頁面 WXML/WXSS/Controller 的觸發範圍。
- [ ] 在微信 DevTools 執行 `/subpkg-fleet/pages/index/index` 和 `/pages/adventure-fleet/index` 頁面 review，讀取實際截圖與 `report.html`。
- [ ] 確認 320/375/393/430px 與安全區下主要目標、範圍及操作可讀且無頁面橫向溢出。
- [ ] 執行 `npm run verify`；如環境阻塞，報告明確標示 blocked，不宣稱頁面通過。
- [ ] 展示最終變更、驗證證據及建議 commit message；等待使用者授權後才 commit。
