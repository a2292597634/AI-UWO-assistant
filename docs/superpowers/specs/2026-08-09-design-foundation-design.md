# Design Foundation 設計規格

最近一次按新端主線核對為 2026-12-09（`4e4f0c6`）。以下以現有頁面為例，說明新增或修改介面時如何套用。

## 適用範圍

本規格用於《Uncharted Waters Origin》微信小程序的頁面與共享元件。界面採繁體中文、原生 WXML 和 WXSS，類名沿用英文 BEM。視覺延續「古典航海資料館」：首頁以港景和展示標題建立氛圍；進入名鑒、時刻表或配隊後，玩家應先看見要查的資料和可執行的操作。

## 樣式從哪裡取

| 修改對象 | 實作入口與使用方式 |
| --- | --- |
| 跨頁顏色、字級、間距、圓角及陰影 | [全局樣式入口](../../../miniprogram/app.wxss) 只引入 [Design Foundation WXSS](../../../miniprogram/styles/design-foundation.wxss)。新增樣式引用對應的 `--uwo-*` Token。 |
| 多頁共用的互動 | 先找已有元件，例如 [模式切換](../../../miniprogram/components/mode-tabs/index.wxml)、[狀態標籤](../../../miniprogram/components/status-badge/index.wxml) 和 [空狀態](../../../miniprogram/components/empty-state/index.wxml)。使用全局類別前確認元件的樣式隔離設定，可參照 [empty-state 的 apply-shared](../../../miniprogram/components/empty-state/index.ts)。 |
| 單一頁面或元件的版面 | 在同目錄的 WXSS 組合 Token，沿用該處的行、欄、分隔與操作層級。歷史硬編碼值隨該處改動逐步替換。 |

[AGENTS.md](../../../AGENTS.md) 與 [CLAUDE.md](../../../CLAUDE.md) 指向本文件。UI 實施計畫沿用編碼前完整閱讀的要求。實際頁面驗收、迭代與截圖證據統一依 [小程序頁面驗收規格](2026-09-16-miniprogram-review-html-report-design.md)。

## 色彩 Token

規格名稱與 WXSS 自訂屬性的對應如下：

| Token | WXSS 自訂屬性 | 色值 | 用途 |
| --- | --- | ---: | --- |
| `canvas` | `--uwo-color-canvas` | `#E7DECA` | 頁面底色 |
| `surface` | `--uwo-color-surface` | `#F5EFE0` | 主卡片、表單與浮層 |
| `surface-muted` | `--uwo-color-surface-muted` | `#E8DFCE` | 次級區塊、Chip 與禁用底色 |
| `ink` | `--uwo-color-ink` | `#26332F` | 導航、深色標題區與主要按鈕 |
| `text-primary` | `--uwo-color-text-primary` | `#292A26` | 主正文 |
| `text-secondary` | `--uwo-color-text-secondary` | `#625947` | 輔助正文 |
| `accent-brass` | `--uwo-color-accent-brass` | `#B99552` | 深色底上的裝飾、焦點與強調 |
| `accent-text` | `--uwo-color-accent-text` | `#76501A` | 淺色底上的黃銅語義文字 |
| `success` | `--uwo-color-success` | `#596257` | 已達成、已保存 |
| `warning` | `--uwo-color-warning` | `#7A541C` | 未達成、需復核 |
| `danger` | `--uwo-color-danger` | `#8B3A3A` | 錯誤、刪除與全局排除 |
| `event-brass` | `--uwo-color-event-brass` | `#85661F` | 大流行事件分類籤：贊助、節慶 |
| `event-rust` | `--uwo-color-event-rust` | `#923F38` | 大流行事件分類籤：戰爭、洪水、傳染病 |
| `event-forest` | `--uwo-color-event-forest` | `#526F54` | 大流行事件分類籤：奢侈、開發 |
| `event-sea` | `--uwo-color-event-sea` | `#32677E` | 大流行事件分類籤：繁榮 |
| `event-schedule-green` | `--uwo-color-event-schedule-green` | `#10D62E` | 遊戲式大流行矩陣事件條背景，搭配深色文字 |
| `time-current-hour` | `--uwo-color-time-current-hour` | `#E4D21B` | 遊戲式大流行矩陣目前時段背景，搭配深色文字 |
| `border-subtle` | `--uwo-color-border-subtle` | `#C8BDA4` | 普通分隔 |
| `border-strong` | `--uwo-color-border-strong` | `#8C7E63` | 表單、按鈕與焦點邊界 |

色彩使用規則：

- `accent-brass` 不用作淺色背景上的小號正文；此情境使用 `accent-text`。
- 正常正文與背景的對比度以 4.5:1 為底線。
- 同一頁最多使用一個主要強調色；狀態色只表達狀態，不與主要強調色競爭。
- `event-schedule-green` 和 `time-current-hour` 僅用於大流行矩陣，文字使用 `ink`，對比度至少 4.5:1；事件條只代表週期預測，不表示事件即時生效。
- `event-brass`、`event-rust`、`event-forest` 和 `event-sea` 僅用於大流行事件分類籤與相同類型的小型圖形標記，不用作操作按鈕或成功／警告／錯誤狀態；淺色籤文字使用 `surface`，對比至少 4.5:1。
- 成功、警告與錯誤不能只依賴色相差異，必須同時提供可見文字或明確圖形語義。
- 不為按下、焦點或陰影新增另一套品牌色；使用既有 Token、透明度、位移與邊界表達互動狀態。

## 字體與排版

### 字體家族

- 正文與操作 Token `--uwo-font-family-body`：`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Microsoft JhengHei", sans-serif`。
- 展示標題 Token `--uwo-font-family-display`：`Georgia, "Times New Roman", "Noto Serif TC", "PMingLiU", serif`。
- 不引入自訂字體文件或字體依賴。
- 襯線限於展示標題。新標題優先使用 `.ui-display-title`，例如 [首頁港景標題](../../../miniprogram/pages/home/index.wxml)。既有[交易品詳情標題](../../../miniprogram/subpkg-trade/pages/detail/index.wxss)也在局部類別引用同一個展示字體 Token。正文、表單、按鈕、狀態和導覽使用正文字體。

### 字體層級

| 層級 | WXSS Token | 字級 | 字重 |
| --- | --- | ---: | ---: |
| 頁面／展示標題 | `--uwo-font-size-page-title` | `40rpx` | `700` |
| 區塊標題 | `--uwo-font-size-section-title` | `32rpx` | `600–700` |
| 強調正文 | `--uwo-font-size-emphasis` | `28rpx` | `600` |
| 正文、按鈕 | `--uwo-font-size-body` | `26rpx` | `400–600` |
| 輔助正文 | `--uwo-font-size-supporting` | `24rpx` | `400` |
| 小型標籤與操作下限 | `--uwo-font-size-minimum-action` | `22rpx` | `400–600` |

獨立操作文字不得小於 `22rpx`。標題和操作預設可換行；交易品名、航海士名等放在彈性欄位時，先讓文字欄可收縮（`min-width: 0`）。摘要行若需省略，完整名稱須可在對應詳情讀到。確認、刪除和錯誤原因須完整可讀，空間不足時讓操作換行。

倒數、經過時間、百分比及逐列比較的數值使用 `font-variant-numeric: tabular-nums`。位數改變時，按預期最長值預留欄寬或靠同一側對齊；等寬數字只能穩定同位數的字寬。用「9% → 10% → 100%」檢查相鄰標籤是否移動。[配隊計算面板](../../../miniprogram/components/fleet-calculation-panel/index.wxss)

## 間距、圓角與陰影

### 間距序列

| Token | 值 |
| --- | ---: |
| `--uwo-space-1` | `4rpx` |
| `--uwo-space-2` | `8rpx` |
| `--uwo-space-3` | `12rpx` |
| `--uwo-space-4` | `16rpx` |
| `--uwo-space-6` | `24rpx` |
| `--uwo-space-8` | `32rpx` |
| `--uwo-space-12` | `48rpx` |

新增內距、欄距與區塊間隔從此序列取值。名鑒這類密集清單以共用底面、對齊的欄位和行間細線維持掃讀節奏；首頁入口以圖示和名稱成組。兩者各自按內容安排留白。[名鑒列表](../../../miniprogram/pages/catalog/index.wxss) · [首頁入口](../../../miniprogram/pages/home/index.wxss)

### 圓角

| Token | 值 | 用途 |
| --- | ---: | --- |
| `--uwo-radius-control` | `10rpx` | 按鈕、輸入與一般控件 |
| `--uwo-radius-card` | `16rpx` | 卡片與主容器 |
| `--uwo-radius-sheet` | `28rpx` | Bottom Sheet 頂部圓角 |
| `--uwo-radius-pill` | `999rpx` | Chip、Badge 與 Pill |

相鄰且平行的內外圓角以「外半徑 ≈ 內半徑 + 兩輪廓間距」檢查，再選最接近的既有 Token。例如模式切換列的外框為 `16rpx`、內距 `8rpx`、按鈕為 `10rpx`。同心規則適用於沿同一輪廓內縮的表面，獨立頭像、膠囊和狀態角標保留自己的形狀。[模式切換列](../../../miniprogram/components/mode-tabs/index.wxss)

### 陰影

- 普通內容卡不使用陰影，以 `surface`、間距和邊框建立層級。
- `--uwo-shadow-elevated` 為 `0 12rpx 32rpx rgba(38, 51, 47, 0.18)`，用於有層次需求的 Hero 或浮層。表單輪廓、選中態和行分隔仍用結構邊界。
- `--uwo-shadow-sheet` 為 `0 -12rpx 32rpx rgba(38, 51, 47, 0.16)`，用於 Bottom Sheet 或像[計算面板](../../../miniprogram/components/fleet-calculation-panel/index.wxss)這樣需要和上方內容分層的底部區塊。
- 同一區塊最多一層實體容器，禁止連續使用「頁面卡片 → 區塊卡片 → 條目卡片」。

## 全局基礎規則

`page` 使用 `canvas`、`text-primary`、正文字體與滿版最小高度。`view`、`text`、`button`、`input`、`textarea`、`image`、`scroll-view` 使用 `border-box`。按鈕和表單繼承字體。原生 `button` 已全局使用 flex 水平／垂直置中、置中文字及 `line-height: 1.35`，並由 `button::after` 清除預設邊框。需要靠左的清單按鈕在所屬元件局部調整。保留既有盒模型範圍，避免用通配選擇器重設所有節點。

## 按鈕規範

### 結構與尺寸

| 操作 | 尺寸與行為 |
| --- | --- |
| 頁面主操作、確認、主要導覽 | `.ui-button` 最小高度 `88rpx`，水平內距 `32rpx`、文字 `26rpx`。按用途搭配 `.ui-button--primary`、`.ui-button--secondary` 或 `.ui-button--danger`。 |
| 緊湊的列內操作 | `.ui-button--compact` 與基礎類別、變體並用，最小高度 `64rpx`、文字 `22rpx`。適合「使用」「編輯」等有清楚分組的次要操作。同列按鈕各自可點，放不下時換行。[玩家設定](../../../miniprogram/subpkg-coupon/pages/settings/index.wxml) |
| 純圖形操作 | 可點外層至少 `88rpx × 88rpx`，提供說明動作的名稱。名鑒的技能圖示由獨立外層接收 `catchtap`；點技能開技能詳情，點列表行開航海士詳情。[名鑒結構](../../../miniprogram/pages/catalog/index.wxml) |

觸控目標以綁定事件的元素為準。行動裝置優先爭取 `44 × 44px` 可點範圍；在 375px 視口，`88rpx` 對應 44px，在 320px 視口約為 37.5px。緊湊外觀也不保證有足夠熱區。可用外層按鈕、留白或整行單一操作增加可點範圍，避開相鄰操作；不要用跨過鄰項的透明層擴大點擊。短篩選標籤按內容排寬，保留熱區及項目間距。

### 主要按鈕

- 用途：頁面唯一主要下一步、確認或應用操作。
- 背景：`ink`；文字：`surface`；邊框：`ink`。
- 同一操作區通常只出現一個主要按鈕。

### 次要按鈕

- 用途：取消、返回、展開與不改變核心狀態的操作。
- 背景：`surface`；文字：`text-primary`；邊框：`border-strong`。

### 危險按鈕

- 用途：真正不可逆或影響全艦隊的刪除、全局排除等操作。
- 背景：`danger`；文字：`surface`；邊框：`danger`。
- 危險色不應用於一般移除、取消或返回。

### 禁用狀態

- 同時使用原生 `disabled` 屬性；`.ui-button--disabled` 只供 ViewModel 或視覺測試補充。
- 背景使用 `surface-muted`，文字使用 `text-secondary`，邊框使用 `border-subtle`。
- 禁用原因必須由相鄰說明文字、狀態訊息或無障礙描述解釋；不能只把按鈕變灰。
- 禁用狀態不響應按下位移或按下透明度。

### 按下與焦點狀態

- 基礎按鈕沿用 `translateY(2rpx)` 與 `opacity: 0.88`。在 WXML 中可用 `hover-class="ui-button--pressed"` 表達觸按，鬆開即恢復。沿用單一按壓效果，外層與圖示避免同時位移或縮放。
- 焦點狀態使用 `4rpx` 的 `accent-brass` 外框與 `4rpx` offset；`:focus` 供平台焦點使用，`.ui-button--focused` 供程式狀態或 DevTools 驗收使用。
- 按下與焦點不得縮小實際熱區。

## 狀態表達規範

基礎結構使用 `.ui-status`、`.ui-status__label`，並提供下列變體：

| 狀態 | 類別 | 必須出現的可見語義 | 色彩 Token |
| --- | --- | --- | --- |
| 已達成 | `.ui-status--achieved` | `已達成` 或更具體的成功文字 | `success` |
| 未達成 | `.ui-status--unmet` | `未達成`、`尚差 Lv.N` 等 | `warning` |
| 需復核 | `.ui-status--review` | `需復核` 並說明原因或範圍 | `warning` |
| 錯誤 | `.ui-status--error` | `錯誤` 或可理解的失敗原因 | `danger` |

狀態規則：

- 狀態色只能增強辨識，不能代替文字。
- 單獨的彩色圓點、邊框或背景不構成完整狀態表達。
- 選中、展開、載入、失敗和空結果各自給出可讀提示。能重新操作時給明確動詞，例如名鑒在載入失敗時提供「重試」，篩選無結果時可「清除篩選」。表單錯誤緊鄰對應欄位，沿用 [玩家設定](../../../miniprogram/subpkg-coupon/pages/settings/index.wxml) 的 `aria-invalid` 和說明文字關聯。
- 錯誤訊息必須描述發生什麼事或下一步，不只顯示紅色。
- 密集資料保留欄列標籤和文字或符號。交易品月份矩陣把月份與各港口同欄對齊，並以符號及可讀名稱說明格子；資料待確認時顯示對應說明，避免排出看似已知的月份狀態。[交易品詳情](../../../miniprogram/subpkg-trade/pages/detail/index.wxml)
- `需復核` 與 `錯誤` 分開：前者表示結果可存在但需要確認，後者表示操作或資料無法正確完成。

## 圖示與遊戲素材

- **操作圖示**和同列文字對照可見圖形的中心、線條粗細與基線。以外層對齊熱區，在圖示內調整不對稱的留白。可隨文字著色的線條或邊框沿用 `currentColor`；選中或展開同時給可見的字樣、勾選或形狀變化，並讓 `aria-selected`、`aria-checked` 或 `aria-expanded` 對應實際狀態。裝飾圖層可用 `aria-hidden`，操作名稱放在可點元素上。
- **航海士和技能圖**沿用既有遊戲素材、來源與分層。技能圖用 `aspectFit` 保留輪廓，失敗時保留同尺寸底面和替代文字。已有品質框或結構邊界時避免再描一圈；普通縮圖與底面難以辨識時才加一層細邊。正式圖示沿用現有資產，不用 Emoji 代替。參照 [技能圖示](../../../miniprogram/components/skill-icon/index.wxml)、[頭像分層規範](2026-09-16-officer-avatar-visual-convention-design.md) 和 [技能角標規範](2026-09-13-skill-level-and-badge-convention-design.md)。

## 動效與效能

| 情境 | 實施與檢查 |
| --- | --- |
| 搜尋、連續篩選、切頁籤、捲動長清單 | 直接更新結果與選中態。按壓或顏色改變如需過渡，只列出實際變動的屬性，允許下一次操作立即打斷。首屏和每批列表資料直接顯示。 |
| 使用者打開技能詳情 | [技能 Sheet](../../../miniprogram/components/skill-sheet/index.wxss) 用 `180ms ease-out` 在小段位移中淡入。此類一次性進場可用 keyframes。若設計退場，採更短的位移，快速關閉或重開仍須能操作。`wx:if` 卸載後即無節點可播放退場。 |
| 等候配隊計算 | [計算面板](../../../miniprogram/components/fleet-calculation-panel/index.wxml) 已區分有進度值與仍在等待的狀態。進度條的過渡限於填充層；狀態文字與可用操作持續顯示。沿用面板和技能 Sheet 的 `prefers-reduced-motion: reduce` 分支，關閉動效時仍可辨識進度和操作結果。 |

移動或淡入優先使用 `transform`、`opacity`。避免 `transition: all` 或替整張清單預設 `will-change`。只有在可重現的首幀卡頓經對照改善時，才為具體元素和屬性加入 `will-change`。現有進度條的 `width 100ms linear` 限於單一填充層，不作為列表布局動畫的範例。

## 數值輸入與狀態變更

- 分別處理空白、零值及無效輸入。若零值代表停用、清除或移出計算，只有使用者明確輸入有效的零值才觸發該動作。空白或無效輸入在失去焦點時應提示修正或恢復原值，避免靜默改變已設定狀態。

## 安全區、長文字與窄屏規則

- 固定或貼底操作區的下內距加上 `env(safe-area-inset-bottom)`，並為底欄保留實際高度。Sheet 的長內容可捲動，測到最後一項，確認最後一個操作與系統手勢區都有空間。[技能選擇器](../../../miniprogram/components/skill-picker-sheet/index.wxss)
- 基礎類別不得設定超出視口的固定寬度。
- 長文字操作允許換行並撐開高度，主操作維持至少 `88rpx`。
- 核心分類或切換選項超出首屏時，提供可見的全部選項入口，或讓溢出和滑動方向有明確提示。
- 320px 寬設備不得由 Design Foundation 新增頁面級橫向滾動。
- 375px、393px、430px 寬設備需確認字體替換後不造成標題、按鈕或狀態文字溢出。

## 測試與驗收

[Design Foundation 靜態契約](../../../tests/architecture/design-foundation.test.ts)涵蓋兩份文件入口、唯一 WXSS 引入、色彩與事件配色對比、字級與間距尺度、按鈕和狀態選擇器，以及指定高頻頁面的色值使用。可用 `npm test -- tests/architecture/design-foundation.test.ts` 針對性檢查。實際點擊範圍、字形與動畫流暢度需在受影響頁面觀察。

| 改動涉及 | 在實際頁面觀察什麼 |
| --- | --- |
| 排版、列表、矩陣 | 在上述寬度以長繁體名稱、最長按鈕文案與位數變化檢查換行、欄位對齊及溢出。橫向捲動限於需要的技能列、頁籤或資料區，頁面本身保持可縱向閱讀。 |
| 控件或狀態 | 依功能走過預設、觸按、焦點、選中、禁用、載入、空結果、失敗後重試。點小圖示中心及與鄰項交界，確認只觸發預期操作；檢查缺圖時文字與熱區仍在。 |
| Sheet、底欄或動效 | 捲到底、關閉、立即重開，再以減少動態效果設定觀察一次。有動畫時先按原速操作，工具可調速時再以 0.1 倍速觀察首尾幀及中斷。記錄實測環境和未覆蓋狀態。 |

實際修改頁面時，按[頁面驗收規格](2026-09-16-miniprogram-review-html-report-design.md)選場景與保存證據。純規格修訂核對文件、連結和對應契約；提交前的完整門禁與授權依 [AGENTS.md](../../../AGENTS.md)。
