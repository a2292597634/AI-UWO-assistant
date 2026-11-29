# 技能筛选宽度与冒险等级文案实施计划

> **For agentic workers:** This plan is executed inline with `superpowers:executing-plans`; do not change unrelated primary actions or page layouts.

**Goal:** 让战斗与冒险共用技能选择器中的关闭、筛选和加入目标按钮按内容收窄，并让冒险页的目标等级输入更容易理解。

**Architecture:** 在 `skill-picker-sheet` 覆盖微信原生按钮的整行宽度默认值，使关闭、技能类型、分类和加入目标按钮按文字宽度布局；分类行增加可见横滑提示。冒险配队只改显示文案与等级列头，不改目标计算或输入逻辑。

**Tech Stack:** 微信小程序 WXML/WXSS、现有 `tools/miniprogram-review` 页面场景。

## Global Constraints

- 页面文案使用繁體中文；代码样式类名使用英文 BEM。
- 修改 WXSS 前遵守 `docs/superpowers/specs/2026-08-09-design-foundation-design.md` 的 Token、按钮及触控规范。
- 页面验收遵守 `docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md`；不新增生产依赖。
- 保持技能选择器按钮的 88rpx 最小高度；本次只收窄选择器内按钮，不改按钮高度、颜色或主页面操作布局。
- 冒险页仅调整显示文案及列头，不改变 `targetLevel` 状态和求解行为。
- 不提交、不推送；本次用户仅授权修改与页面验收。

---

### Task 1: 收窄共用技能筛选器并提示横向滚动

**Files:**
- Modify: `miniprogram/components/skill-picker-sheet/index.wxss`
- Modify: `miniprogram/components/skill-picker-sheet/index.wxml`
- Modify: `tools/miniprogram-review/scenarios/battle-calculation.json`
- Modify: `tools/miniprogram-review/scenarios/adventure-calculation.json`

**Interfaces:**
- 输入继续使用现有 `skillKinds`、`skillCategories`。
- 筛选按钮保留现有 `kind-change`、`category-change` 事件与选择状态。
- 战鬥場景覆蓋含多個分類的共享元件狀態並斷言滑動提示；冒險選擇器截圖確認操作按鈕寬度。

- [x] 为 `.skill-picker-sheet__dismiss`、`.skill-picker-sheet__tab` 与 `.skill-picker-sheet__select` 显式设置内容宽度，覆盖微信原生按钮的整行宽度默认值；加入目标按钮保留足以容纳操作文字的最小宽度，所有按钮继续保持 `min-height: 88rpx`。
- [x] 在类别滚动条前增加简短提示“向右滑动查看更多分類”，只在类别选项足够多时显示；不改变类别顺序或滚动事件。
- [x] 在战斗与冒险验收场景的 `watchPaths` 中加入 `miniprogram/components/skill-picker-sheet/`；战斗场景断言分类提示文字，两个场景分别截图记录筛选标签和操作按钮的宽度。

### Task 2: 明确冒险配队的等级设定

**Files:**
- Modify: `miniprogram/pages/adventure-fleet/index.wxml`
- Modify: `miniprogram/pages/adventure-fleet/index.wxss`
- Modify: `tests/pages/adventure-fleet-page.test.ts` (update existing copy expectations only)
- Modify: `tools/miniprogram-review/scenarios/adventure-calculation.json`

**Interfaces:**
- 继续使用现有 `trackingTargets` 与 `onTargetLevelBlur`；不修改 Presenter/domain 接口。
- 页面标题使用 `技能目標等級設定`；数值输入列上方显示 `等級`。
- 提示说明 Lv.0 仅显示累计，设置为正等级后移入上方目标并参与计算。

- [x] 将“技能追蹤”“刪除追蹤”及空状态中的追踪用语改为目标等级设定语义。
- [x] 在等级输入框列上方添加与 64rpx 输入框对齐的 `等級` 列头。
- [x] 更新冒险场景及既有页面契约断言，验证标题、列头和帮助文案，并保留目标与方案预览截图。

### Task 3: 页面验收

**Files:**
- Output: `artifacts/miniprogram-review/` 下本次 `report.html` 与截图。

- [x] 运行战斗和冒险配队页面验收，检查技能标签按内容宽度呈现、类别提示可见及横向滚动仍配置在 `scroll-x` 区域。
- [x] 检查冒险页标题、列头与目标等级输入对齐；在当前 390×753 模拟器视口确认没有横向溢出。
- [x] 运行 `git diff --check`；更新过期页面文案断言，但未运行测试套件；不提交或推送。

## Execution Results

- 战斗页面报告：`artifacts/miniprogram-review/2026-11-29T081308190Z-025buk/report.html`，page passed。
- 冒险页面报告：`artifacts/miniprogram-review/2026-11-29T082546314Z-pomh1x/report.html`，page passed；运行期间开发者工具第一次自动恢复未找到项目窗口，第二次自动恢复成功后场景全部通过。
- 两份页面报告的仓库门禁均为 not-run，外部验收未执行；本轮未运行完整测试套件。
- 更新 `tests/pages/adventure-fleet-page.test.ts` 中的既有标题与说明文案断言；未运行测试套件。
- Ruling: 冒險新增目標選擇器沒有分類篩選，因此只有戰鬥場景斷言橫滑提示；冒險場景驗證緊湊的選取按鈕和等級欄。若日後冒險選擇器加入分類，需補上分類提示斷言；代價是目前冒險頁不會自動保護未來新增的分類提示。
- Ruling: 驗收場景執行器目前只支援縱向 `scrollElement`，本輪沒有新增自動橫向滑動動作；保留原生 `scroll-x` 行為並用可見提示與實際截圖核對。代價是橫向手勢本身未由自動場景逐次操作驗證。
- Final: minor (deferred): `.skill-picker-sheet__select` 的部分 flex/min-width 宣告在兩條 WXSS 規則重複；保留現狀，避免在本輪寬度修正後再做無關整理。
- Final: minor (deferred): 分類不足三項時仍有 `aria-label` 提示可向右滑動；視覺提示只在分類數大於二時出現，螢幕閱讀器可能收到多餘提示。
- Final: minor (deferred): 冒險數字輸入框沒有技能名稱加目標等級的專屬 `aria-label`；可視列頭與技能名稱清楚，但讀屏關聯仍可加强。
- `git diff --check` passed；未提交或推送。
