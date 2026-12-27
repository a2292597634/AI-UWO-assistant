# 小程序 AI 自主页面验收

本工具在 Windows 上通常优先使用微信开发者工具随附的 `wechatide.cmd` 技能接口连接项目窗口；显式 WebSocket、找不到该接口或批次包含需要组件作用域查询的技能弹窗场景时，使用 `miniprogram-automator`。包含组件场景的整批统一使用 SDK。SDK 启动优先探测并使用官方 `cli agent start`，不支持时回退到旧 `cli auto` 路径。自动化结果写入 `artifacts/miniprogram-review/`，该目录不会提交 Git。`report.html` 是主报告，打开后直接显示场景和修改过程截图；`report.json`、`report.md` 用于机器读取和兼容脚本。

## 首次设置

1. 使用微信开发者工具打开仓库根目录并登录。
2. 在「设置 → 安全设置」开启服务端口。
3. 开启「自动化接口打开工具时默认信任项目」，避免自动启动时停在项目授权弹窗。
4. 保持项目窗口打开。首次授权、扫码登录和真机确认仍由用户完成。
5. 运行诊断：

```powershell
npm run devtools:doctor
```

工具会探测常见安装位置，包括本机的 `D:/微信web开发者工具/cli.bat`。非标准安装可在当前终端设置：

```powershell
$env:WECHAT_DEVTOOLS_CLI = 'D:/微信web开发者工具/cli.bat'
$env:WECHAT_DEVTOOLS_SERVICE_PORT = '55975'
$env:WECHAT_AUTOMATION_PORT = '9420'
```

也可连接已经启动的自动化端点：

```powershell
$env:WECHAT_AUTOMATION_WS_ENDPOINT = 'ws://127.0.0.1:9420'
```

自动化端点必须是本机 `ws` 地址。不要把服务端口或自动化端口暴露到公网。

`doctor` 会先确认服务端口可访问，再调用开发者工具服务 API `/v2/islogin` 检查登录状态；如果设置了
`WECHAT_AUTOMATION_WS_ENDPOINT`，还会读取自动化端点的 `Tool.getInfo`。因此它不会把任意一个普通 TCP
监听端口误判为可用的开发者工具会话。

## 命令

```powershell
npm run devtools:doctor
npm run devtools:start
npm run devtools:inspect -- --page /pages/catalog/index
npm run devtools:run -- --scenario catalog-search
npm run devtools:review -- --page /pages/catalog/index
npm run devtools:changed -- --mode iterate --summary "调整目录页布局" --note "确认小屏没有横向溢出"
npm run devtools:changed -- --mode final --summary "目录页布局最终验收"
```

- `doctor`：检查项目路径和 CLI，不启动或修改开发者工具。
- `start`：启动自动化连接，显示当前页面后断开，用于验证连接。
- `inspect`：打开单个页面并截图。
- `run`：运行一个命名场景或 JSON 文件路径。
- `review`：运行入口路径相符的全部已保存场景。
- `changed`：根据当前 Git 页面变更选择场景，并生成带修改过程和截图的迭代报告；`--mode` 必须是 `iterate` 或 `final`，可用 `--summary` 和重复的 `--note` 补充修改说明。

除 `doctor` 外，实际启动和页面验收命令在发现开发者工具环境阻塞时，会自动尝试最多 2 次恢复。配置了 CLI 时，恢复顺序是关闭旧自动化会话、使用相同项目和查询能力重新启动、读取实际端口后重新连接并继续当前场景；只有 WebSocket 端点时则只尝试重新连接，不会假装可以启动开发者工具。恢复成功后只重跑当前未完成场景；已经完成的场景不会重复执行。元素找不到、文字断言失败等页面问题不会触发重启。

艦隊分享圖场景：

```powershell
npm run devtools:run -- --scenario battle-fleet-share
npm run devtools:run -- --scenario adventure-fleet-share
npm run devtools:run -- --scenario battle-full
npm run devtools:run -- --scenario trade-long
```

戰鬥與冒險的基本分享場景檢查預覽首屏。另用 battle-full 載入七艘各十一人的隔離配置，trade-long 開啟特納拉克的十七港月份表。兩者都保留首屏、中段、底端與回頂截圖。scrollElement 設定 expectEdge 為 bottom 或 top 時，SDK 必須連續兩次量到內容高於視口、位置距指定邊界不超過一像素。此檢查驗證程式捲動，手勢另以開發者工具座標觸摸或手機核對。

修改
`fleet-share-renderer`、`fleet-share-layout`、海圖／航海裝飾来源或其 UI recipe 时，`devtools:changed` 会自动选中这两个入口；
只修改数据或文档时则不会打开开发者工具。

退出码 `0` 表示命令通过，`1` 表示诊断、连接、步骤或断言失败，`2` 表示命令参数错误。

## 场景格式

场景保存在 `tools/miniprogram-review/scenarios/`。示例：

```json
{
  "name": "航海士目录搜寻与详情",
  "entry": "/pages/catalog/index",
  "state": "normal",
  "devices": ["iphone-small", "iphone-standard", "android-large"],
  "steps": [
    {
      "action": "input",
      "selector": ".catalog-page__search-input",
      "value": "達納"
    },
    { "action": "tap", "selector": ".catalog-page__officer-row" },
    { "action": "assertExists", "selector": ".detail-page" },
    { "action": "scrollElement", "selector": ".detail-page", "distance": 800 },
    { "action": "screenshot", "name": "officer-detail-bottom" }
  ]
}
```

支持的动作包括 `navigate`、`switchTab`、`tap`、`input`、`clearInput`、`scrollPage`、`scrollElement`、`waitFor`、`waitUntil`、`assertExists`、`assertVisible`、`assertText` 和 `screenshot`。场景不支持执行任意 JavaScript。

`waitUntil` 使用 `condition` 描述條件：`{ "kind": "exists", "selector": ".loading", "exists": false }` 等待元素消失；`{ "kind": "text", "selector": ".title", "equals": "完成" }` 等待文字相等，也可改用互斥的 `contains`（容許空字串）；`{ "kind": "page", "path": "/pages/home/index" }` 等待頁面路徑。`exists` 必填布林值，動作只接受 `condition` 和可選的 `timeoutMs`（1–30000 毫秒）。預設總期限 5000 毫秒、輪詢間隔 100 毫秒，必須連續兩次成立；單次探針也受剩餘總期限限制。普通條件不達是場景失敗，協議或連接錯誤保留原分類供上述有限恢復；報告保留失敗條件和最後觀察值。頁面路徑到位不等於轉場動畫完成，仍需等待具體可操作 UI 並保留原有斷言。既有 `waitFor` 行為保持相容。

## AI 标准验收流程

每次新增或修改页面后，AI 必须：

1. 完整阅读 Design Foundation 与该功能的规格文档。
2. 运行相关 Vitest、TypeScript、ESLint 和架构门禁。
3. 运行 `devtools:doctor`；完成一批页面修改后运行 `devtools:changed -- --mode iterate`。
4. 交付前在页面改动仍存在于工作区或暂存区时运行 `devtools:changed -- --mode final`。
5. 如果命令提示环境阻塞，等待自动恢复流程完成；若恢复仍失败，再根据报告中的每次尝试结果处理 CLI、登录、授权或端口问题。
6. 读取生成的 `report.html`，确认报告内已经直接显示修改过程、场景和失败现场截图；`report.json`、`report.md` 只作为结构化兼容输出。
7. 检查信息层级、间距、文字溢出、按钮可发现性、安全区、空状态和交互结果。
8. 修复发现的问题并重复场景，直至自动断言和视觉检查均无阻塞问题。
9. 把 `report.html`、实际覆盖项和待人工项交给用户核验；不得要求用户自行按路径寻找截图。

## 状态与设备覆盖

新页面设计时默认考虑 `normal`、`empty`、`loading`、`error` 和 `long-text` 五类状态。当前第一阶段场景执行器不会在生产页面中注入调试后门；只有页面存在安全、确定性的测试输入时才标记对应状态已覆盖，否则报告必须列为豁免或待人工核验。

目标设备为小屏 iPhone、标准 iPhone 和安卓大屏。当前 SDK 不能稳定替代开发者工具的全部设备切换操作，因此报告只把实际运行的当前模拟器记为已覆盖，并把场景声明的三档目标设备列为待人工核验。报告还会单独列出未声明场景的状态（`empty`、`loading`、`error`、`long-text`），不得根据场景声明虚报实际设备或状态覆盖。

每个场景的截图会写入 `current-simulator/<序号-场景名>/`，避免多个场景同名截图互相覆盖。`report.html`
会直接显示成功截图、失败现场截图以及修改前/修改后截图；`report.json` 保留绝对路径，`report.md` 使用相对图片链接，终端仍会打印 `截图证据：...` 供工具定位。

## 故障恢复

启动、端点、组件查询及防回归的唯一规范见 [页面验收规范 8.6](superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md#86-sdk-启动组件查询与防回归规则规范性)；本次原因及验收证据见 [2026-10-03 修复记录](audits/2026-10-03-ui-automation-scope-repair.md)。

- 找不到 CLI：设置 `WECHAT_DEVTOOLS_CLI` 为 `cli.bat` 的绝对路径。
- Windows 若 `cli.bat` 同目录存在 `wechatide.cmd`，普通批次优先使用新版窗口接口；包含技能弹窗组件场景的批次统一使用 SDK。新增其他组件场景时须同步扩展能力识别，不能假定已有技能选择器检测会自动覆盖。
- 无法连接：确认开发者工具已登录、项目窗口已打开，并在安全设置开启服务端口。
- 首次启动卡在授权：确认已开启「自动化接口打开工具时默认信任项目」，再关闭并重新打开项目。
- 端口占用：先区分启动入口。`agent start` 可以复用现有服务，实际 `autoPort` 可能不同于请求值，后续连接以返回值为准；旧 `auto` 路径占用时再设置另一个 `WECHAT_AUTOMATION_PORT`。不要把普通 TCP 监听当作 SDK 已就绪。
- 找不到元素：查看失败步骤和 `failure-step-NNN.png`，确认选择器、页面状态及是否位于自定义组件内部。组件内部使用真实组件作用域，禁止用 `>>>`／`/deep/` 根节点误命中或业务 handler 绕过 UI。
- 点击后消失断言失败、或新页刚出现即返回造成超时：按上述规范 8.6 第 7 项核对渲染与转场时序。当前名册应用筛选及兑换玩家设置场景有 1000ms 有界等待，保留原断言；这是 SDK 3.17.0 当前模拟器的实测安排，不代表所有设备的转场保证。对照、route queue 重叠和剩余限制见 [项目收尾记录](audits/2026-10-03-project-final-closeout.md)。
- 登录或授权失效：由用户在开发者工具处理一次，再重复原命令。

实际验收命令遇到连接阻塞时，会自动执行以下恢复顺序：

1. 关闭当前自动化会话或项目窗口。
2. 使用相同项目重新启动微信开发者工具自动化会话。
3. 重新连接并检查当前页面。
4. 恢复成功后重跑当前场景，最多尝试 2 次。

两次仍失败时，命令会生成 `blocked` 报告并返回非零退出码。`doctor` 保持只读，不会自动重启；只有缺少 CLI、首次扫码登录、项目授权或服务端口权限时，才需要用户在开发者工具中处理一次。页面断言失败不会触发这套恢复流程。

SDK 持续超时时，先记录启动入口、工具版本、请求／实际端口及失败层，再做最小对照：读取 `Tool.getInfo` 的 SDKVersion、当前页及一个真实元素。`doctor` 尚未自动完成这三项检查，其通过、首页截图、更新完成或重启完成均不能替代 SDK 场景证据。系统内存不足等原因需要单独证据，不能将其直接当作全部超时原因。

修改适配器、恢复流程或升级工具后，最小检查通过再运行默认冒险页整批回归，读取三个场景的 HTML 及截图：

```powershell
npm run devtools:review -- --page /pages/adventure-fleet/index
```

显式 `--ws-endpoint` 仅用于对照，不替代默认启动验收；其他设备、状态及页面仍按实际覆盖结果记录。

`miniprogram-automator@0.12.1` 包含较旧传递依赖，只能用于可信本机项目，不得暴露端口或用它执行不受信任的场景。
