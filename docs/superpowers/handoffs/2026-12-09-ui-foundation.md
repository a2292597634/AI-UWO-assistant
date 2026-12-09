# UI 規範修訂與核對記錄

## 接手摘要

- 任務 `phase-20261209-15034301-ui-foundation`，2026-12-09 15:10 +08:00，Codex 整理。狀態 `ready`，供審查。
- 使用者要求以 `make-interfaces-feel-better` 對照目前程式碼修訂規範。交付為原路徑的 [Design Foundation](../specs/2026-08-09-design-foundation-design.md)，另有本記錄及根目錄 [HANDOFF](../../../HANDOFF.md) 索引。本輪沿用單一 WXSS Token 來源與既有頁面驗收流程，無新增架構或流程決策。
- Dell 工作樹實體位於 `E:\CodexData\worktrees\phase-20261209-15034301-ui-foundation\AI UWO assistant`（僅本機）。分支 `codex/phase-20261209-15034301-ui-foundation` 從開工時遠端 main `4e4f0c61dbc3c44b11cbcdd85fb9b121f46f5adf` 建立；候選為該基線加上述三份文件。固定工作區原有 `miniprogram/pages/catalog/index.wxss` 修改獨立保留，這次核對使用主線版本。本輪無額外 ignored 設計輸入。
- 2026-12-09，使用者確認提交、合併與推送這三份文件。提交訊息為 `docs(ui): 依現行小程序修訂介面設計規範`。接手先查[任務 PR 與檢查結果](https://github.com/a2292597634/AI-UWO-assistant/pulls?q=is%3Apr+head%3Acodex%2Fphase-20261209-15034301-ui-foundation)，依 PR 的實際狀態與合併 SHA 核對遠端 main。

## 完整核對（full）

核對範圍為設計規範及其在原生 WXML、WXSS 和英文 BEM 類別中的實作依據。下表列的是規範修正；位置均在同一份 Design Foundation，行號為本次候選。

| 類別 | 讀取的實作 | 核對結果 |
| --- | --- | --- |
| 排版 | 首頁展示標題、交易品詳情、配隊計算面板 | 補充局部展示字體、長名稱、月份矩陣與動態數字規則 |
| 表面與控件 | Foundation、名鑒行與篩選、模式切換、玩家設定、技能選擇器 | 校正共享樣式、圓角、底部陰影、緊湊尺寸、熱區與安全區 |
| 動效 | 技能 Sheet 的進場、減少動態效果分支、模式切換的按壓態 | 區分高頻切換和一次性進場，說明打斷及靜態回饋 |
| 圖示 | skill-icon、名鑒頭像與技能入口、首頁入口、海圖操作按鈕 | 分清操作語義、裝飾圖層、遊戲素材及讀取失敗狀態 |
| 效能 | 搜尋全小程序 WXSS 的 transition、animation、will-change；讀取計算面板的進度過渡 | 限定過渡屬性與預先建立合成層的適用條件 |

| 影響 | 規範位置 | 修訂前 | 修訂後 | 使用者影響 |
| --- | --- | --- | --- | --- |
| 中 | 第 5、9、113、207 行 | 仍描述 P3 安裝步驟，按鈕布局及共用元件已有實作 | 說明唯一樣式入口、元件隔離、全局 button 預設及實際驗收入口 | 避免重造共用控件或誤改整頁按鈕 |
| 中 | 第 55、77、159 行 | 著重字級，缺少長名、數字位數與密集狀態的判準 | 展示標題引用同一 Token；摘要能查全名，動態欄位留寬，月份與狀態可讀 | 避免數字更新擠動標籤，玩家能辨識待確認資料 |
| 中 | 第 119、153、198 行 | 只詳列標準按鈕，沒有界定緊湊控件與圖示的實際命中範圍 | 明列 88／64rpx、窄屏換算、獨立事件外層、焦點和底欄占位 | 降低點技能誤開人物及遮住最後一項的風險 |
| 中 | 第 159、179 行 | 圖示與錯誤說明停留於一般原則 | 用名鑒清除篩選、欄位錯誤關聯、操作名稱、遊戲圖層與替代文字定義狀態 | 缺圖、空結果或輸入有誤時仍能辨識和操作 |
| 中 | 第 184、207 行 | 沒有處理重複進場、中斷及減少動畫 | 搜尋和清單直接顯示；Sheet 可短暫進場，等待計算保留文字，按實際場景驗收 | 反覆輸入或切換時不必等動畫完成 |
| 低 | 第 79、95、106 行 | 只有尺度表，陰影用途漏列底部計算面板 | 密集名鑒列以分隔線掃讀；平行輪廓按內距配圓角，貼底面板使用既有陰影 | 保持列間對齊，讓浮層與內容邊界易辨 |
| 低 | 第 184 行 | 沒有交代過渡範圍或 will-change 使用條件 | 保留進度填充層的既有過渡，只有可重現卡頓且實測改善才預加提示 | 避免高頻長列表的額外繪製成本 |

### 技能建議的取捨

| 位置 | 考慮項 | 採用現行做法的原因 |
| --- | --- | --- |
| 基礎按鈕 | 統一改用 `scale(0.96)` | 目前的 `translateY(2rpx)` 與透明度已有按下和禁用契約，疊加縮放會使每次點按出現兩種位移感。 |
| 名鑒與技能圖示 | 全部換為可著色 SVG 或統一描邊 | 頭像、稀有度框及技能圖有各自的素材與資料語義；操作圖形可沿用文字色，遊戲圖沿用分層與缺圖回退。 |
| 繁體標題與正文 | 全局套用 `text-wrap: balance/pretty` 或桌面字體平滑 | 本輪沒有不同微信裝置上的渲染證據；採用可換行、穩定位寬與實測長名稱等判準。 |

## 驗證與界限

- Node 22.23.3、npm 10.9.9，依鎖檔執行 `npm ci --offline --no-audit --no-fund`。在工作樹實體路徑執行下列命令，6 個檔案、31 項測試通過。先前在 C 槽聯結路徑執行時，計算面板 2 項動態載入測試未取得元件；切到同一工作樹的實體路徑重跑，不需改碼。
- 基礎 WXSS 的 40 個 Token 名稱與值均和規範相符。用 `ConvertFrom-Markdown` 核對規範 9 張表格及本記錄 3 張表格的結構，另檢查相對連結與 `git diff --check`。
- **規範核對結論：Approve**。提交前完整 `npm run verify` 的本機日誌在 `E:\AI-UWO-verification\phase-20261209-15034301-ui-foundation\verify.log`；遠端結果見任務 PR 及其合併提交的 Verify。本輪僅修訂文件，未做微信模擬器逐態操作、0.1 倍速回放或真機／真雲驗收。

```powershell
npm test -- tests/architecture/design-foundation.test.ts tests/architecture/page-review-convention.test.ts tests/components/entity-search-picker.test.ts tests/components/skill-icon.test.ts tests/components/skill-sheet.test.ts tests/components/fleet-calculation-panel.test.ts
```
