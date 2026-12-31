# 開發經驗速查

開工只取相關提醒，無須通讀。可用 `npm run -s lessons -- 公告 分享` 或 `npm run -s lessons -- miniprogram/subpkg-game-announcements/pages/detail/index.wxml`。只讀本檔，取命中詞數最多的提醒，同分時高風險優先。最多三行，沒命中就繼續。需要細節才依編號搜尋本檔。查詢詞以空格分隔。無需安裝依賴也可直接搜尋標題，例如 `rg -m 3 "^### .*公告" LESSONS.md`，略過已替代項。

標題是預防動作，下一行是查詢詞或路徑段。內文交代曾出現的問題、處理方式與驗證界限。測試連結指向已存在的回歸，人工項需另核實。已修復的問題仍提醒。過時做法改標「已替代」，保留原文並指向新條目。[維護方式](docs/development/handoff-and-decisions.md#如何維護經驗)

## 公告與介面

### L-01 重複｜公告浮動按鈕在微信量首屏、文末、兩側熱區與安全區

`公告` `公告詳情` `公告详情` `公告分享` `公告按钮` `公告按鈕` `懸浮` `悬浮` `按鈕` `按钮` `分享` `subpkg-game-announcements/pages/detail` `subpkg-game-announcements/reminder`

[原生小按鈕曾分行擋住文末](docs/superpowers/handoffs/2026-12-17-timezone-announcement.md)。沿用[獨立操作](docs/superpowers/handoffs/2026-12-12-announcement-share-style.md)，[修復後](docs/superpowers/handoffs/2026-12-17-announcement-actions.md)只在組外畫框。[場景](tools/miniprogram-review/scenarios/game-announcements-detail-route.json)查捲動後可見。末行留白、誤觸與真機仍要實測。

### L-02 一般｜公告分享須用兩個不同 ID 直接開啟，失敗時不提供分享

`公告` `分享` `公告分享` `轉發` `转发` `share` `subpkg-game-announcements/pages/detail`

只從列表進入會漏掉接收者沒有上一頁的情形。[分享交接](docs/superpowers/handoffs/2026-12-12-game-announcement-share.md)採用官方 ID。[回歸](tests/pages/game-announcement-detail-page.test.ts)核對路徑、正文及失敗狀態。真實聊天送達另驗。

### L-03 重複｜寬表格和分類列只在仍可右捲時顯示提示，驗首尾與無溢出

`表格` `寬表` `宽表` `橫滑` `横滑` `分類列` `article-blocks.ts` `horizontal-scroll-hints.ts` `subpkg-game-announcements/pages/detail`

[巢狀表格](docs/superpowers/handoffs/2026-12-11-game-announcements-ui.md)受容器限制，換頁後還可能沿用舊提示。拆出可捲區、重測尺寸，提示不攔截操作。[內容順序測試](tests/pages/game-announcement-article.test.ts)及[提示測試](tests/pages/horizontal-scroll-hints.test.ts)之外，保留[寬窄屏對照](docs/superpowers/handoffs/2026-12-12-ui-third-batch.md)。

### L-04 重複｜密集列表先量文字與點擊範圍，保留操作次數、順序和作用對象

`UI` `列表` `按鈕` `按钮` `熱區` `热区` `留白` `冒險` `冒险` `skill-picker-sheet` `adventure-fleet` `design-foundation.wxss`

[統一加高曾撐大整列](docs/superpowers/handoffs/2026-12-12-ui-first-batch.md)。先調水平留白，分辨整列與短動作，窄屏點邊緣並比行高。[規範復核](docs/superpowers/handoffs/2026-12-09-ui-foundation.md)與[靜態測試](tests/architecture/design-foundation.test.ts)不能代替實機觸控。

### L-05 一般｜配隊分享要用有成員、有技能的樣本檢查實際輸出圖

`分享` `分享圖` `分享图` `配隊分享` `配队分享` `Canvas` `配隊` `配队` `fleet-share` `fleet-share-preview`

空編隊能開預覽，卻查不出換 CDN 後全部變成佔位圖。兩頁均核對素材來源和失敗降級，依[成圖要求](docs/superpowers/specs/2026-09-16-miniprogram-review-html-report-design.md)打開成品查頭像、技能及文字。[場景契約](tests/miniprogram-review/fleet-share-scenarios.test.ts)只檢查測試覆蓋。

### L-06 一般｜公告漏文先按官方 ID 核對欄目、定時結果和線上清單

`公告同步` `同步公告` `公告採集` `公告采集` `公告漏文` `漏公告` `漏文` `活動公告` `活动公告` `採集` `采集` `game-announcements-sync` `game-announcements` `game-announcements-service.ts`

官網「公告」與「活動」各有入口。[新年活動漏文](docs/superpowers/handoffs/2026-12-31-announcement-events-source.md)由欄目範圍定位。以同時發文、單欄拒絕、舊活動排除的[定時回歸](tests/cloudfunctions/announcement-daytime.test.ts)核對收錄，再讀回線上清單與正文。

保留各欄目的有效 ID，跨欄去重，按詳情絕對時間排序，缺頁保留最近成功資料。[正文回歸](tests/cloudfunctions/game-announcements.test.ts)核對正文圖、時間及可搜尋文字。

## 訂閱、時間與效能

### L-07 高風險｜訂閱先由點擊授權，完整觀看後重新核對場次或版本再登記

`公告` `訂閱` `订阅` `大流行` `大流行提醒` `廣告預載` `广告预载` `公告订阅` `公告訂閱` `廣告` `广告` `激勵` `激励` `subpkg-game-announcements/reminder` `subpkg-game-announcements/pages/list` `game-announcement-subscription-service.ts` `major-event-reminder-controller.ts`

[舊流程](docs/superpowers/handoffs/2026-12-13-subscription-reward.md)有二次確認，[現行流程](docs/superpowers/handoffs/2026-12-13-auto-subscribe.md)須防連點、切場、卸載及中斷。核對[公告重試、免費取消與返回同步](tests/pages/announcement-reward.test.ts)和[大流行過期](tests/pages/major-event-reminder-controller.test.ts)。真機授權、廣告及登記分開驗，不動既有訂閱。

### L-08 重複｜提醒未送達先查目標環境的定時調用，再查微信受理、跳轉版本及手機實收

`大流行` `大流行提醒` `提醒未送達` `提醒未送达` `訂閱` `订阅` `提醒` `通知` `定時器` `定时器` `Timer` `pending` `跳轉` `跳转` `major-event-reminder-worker` `game-announcement-subscriptions`

[定時器曾停擺](docs/architecture/major-event-reminder-cloudbase.md)，函數 Active 或已登記仍可能未發送。分別檢查[公告](cloudfunctions/game-announcement-subscriptions/service.js)與[大流行](cloudfunctions/major-event-reminder-worker/shared/config.js)的跳轉設定。[發送回歸](tests/major-event-reminder/worker.test.ts)不能證明手機收件。恢復觸發器或改線上配置另需授權。

### L-09 高風險｜兌換與通知遇到結果不明先核實，不能逕自重送

`兌換` `兑换` `unknown` `重試` `重试` `發送` `发送` `coupon-redemption` `subpkg-coupon` `major-event-reminder-worker`

外部可能已受理但回執丟失。依[兌換規則](docs/architecture/coupon-redemption-cloudbase.md)保留玩家與輸入快照、分項結果及未知狀態。提醒保留嘗試身分。用[兌換回歸](tests/pages/coupon-redemption-page.test.ts)及[發送回歸](tests/major-event-reminder/worker.test.ts)查切換、逾時、取消和積壓，真實交易另驗。

### L-10 重複｜大流行用絕對時間識別場次，時刻表和提醒一起驗跨日、零時差及重開

`大流行` `提醒` `時區` `时区` `跨日` `UTC` `時刻表` `时刻表` `event-time-zone.ts` `popularity` `major-event-presenter.ts`

手機偏移可能改變，固定時差也可能為零。切換顯示時區須保留原場次與選擇。按流行查下一場不能被七天範圍截斷。[頁面回歸](tests/pages/major-event-page.test.ts)後，仍要在手機核對[原生選擇器](docs/superpowers/handoffs/2026-12-17-timezone-announcement.md)與實收時間。

### L-11 一般｜多日提醒分開驗清單重置與發送資格，跨檢查點用模擬時鐘

`日常任務` `日常任务` `每日` `每週` `每周` `多日` `routine-tasks` `提醒` `模板`

12 月 15 日清單設計復盤（僅設計待驗，未納入產品）：延後一次和連續多次的權限不同。先查主體、平台、類目與模板頻次，試用、付費與訂閱授權分開驗，覆蓋勾選、跳過、授權耗盡與重置。發送前再查同一玩家進度。既有[單次訂閱設計](docs/architecture/game-announcements-cloudbase.md)不授予新功能權限。

### L-12 一般｜效能先量重算、傳輸量及等待階段，再用同機同網路比較

`效能` `性能` `廣告` `广告` `預載` `预载` `setData` `popularity` `major-event-reminder-platform.ts` `subpkg-game-announcements/pages/list`

[首屏曾建立非當前視圖](docs/superpowers/handoffs/2026-12-15-page-ad-performance.md)。按需計算、合併更新，等待時給回饋。[廣告預載](tests/runtime/major-event-reminder-platform.test.ts)不提前展示。分開量兩個廣告位的授權和首幀，版本差異查真機錯誤及元件審核狀態，不能只憑模擬推斷根因或提速幅度。

## 資料、生成與素材

### L-13 高風險｜匯入先出候選，驗正式資料未變，再用真實下游核對人工補錄

`匯入` `导入` `導入` `採納` `采纳` `主資料` `主数据` `資料` `数据` `import` `data/master` `trade-goods.json` `run-trade-import.ts`

[早期匯入約束](docs/superpowers/handoffs/2026-07-29-phase-3-handoff.md)有階段限制，現行以 [D-0001](DECISIONS.md#d-0001) 為準。[舊貿易候選缺人工資料](docs/superpowers/handoffs/2026-12-03-freeze-p1.md)。[回歸](tests/import/run-trade-import.test.ts)查主表未被覆寫，採納前還要比地圖引用。拒絕的來源不可用推測補回。

### L-14 高風險｜合併 official 和 custom 一起驗，寫回按來源，失敗連同生成物還原

`航海士` `提督` `工單` `工单` `資料校驗` `数据校验` `data/master` `load-officers.ts` `sync-maintenance-work-orders.ts`

[只驗單表會漏掉跨來源衝突](docs/audits/2026-10-03-review-repair-closeout.md)。核對[合併後引用與唯一性](tests/data-contract/master-dataset.test.ts)，模擬[同步失敗](tests/tools/sync-maintenance-work-orders.test.ts)比對所有原檔內容與原先不存在的檔案。

### L-15 重複｜技能等級、解鎖門檻與主被動分開核對，未確認的欄位不推算

`航海士` `提督` `技能` `角標` `角标` `解鎖` `解锁` `skill-icon` `skills.json` `officers.json` `transform-officers.ts`

把門檻當等級或來源分組當分類會誤標。依[欄位規範](docs/superpowers/specs/2026-09-13-skill-level-and-badge-convention-design.md)對照片段與槽位，驗[遷移冪等](tests/import/skill-level-semantics.test.ts)和[工單負例](tests/tools/sync-maintenance-work-orders.test.ts)。

### L-16 重複｜地圖先核舊名與 ID，分清實測座標、備用欄位和區域參考點

`地圖` `地图` `世界地圖` `世界地图` `打撈` `打捞` `星座` `村莊` `村庄` `座標` `坐标` `world-map` `world-map.ts` `subpkg-world-map`

[改名易重複建點](docs/development/2026-12-02-world-map-data-refresh.md)，[舊欄位可能存多組座標](docs/superpowers/handoffs/2026-12-08-world-map-salvage.md)。先核結構化資料與精度，再[測匯入](tests/import/world-map.test.ts)。衝突標待核，代表點不可聲稱是精確位置。

### L-17 一般｜搜尋兼容簡繁混輸，結果仍按原 ID 去重並顯示繁體

`搜尋` `搜索` `簡繁` `简繁` `名鑑` `名册` `catalog` `search-text.ts` `search-variants.ts`

只試整個繁體名稱會漏掉混輸。用相同實體對照[生成字形表](tests/data-pipeline/search-variants.test.ts)、[名鑑查詢](tests/domain/catalog-query.test.ts)與[交易品查詢](tests/domain/trade-query.test.ts)，實際頁面另試別名和空結果。

### L-18 高風險｜驗生成結果用同一候選跑兩次，先分辨漂移、非確定性和輸入變動

`生成` `生成物` `資料生成` `数据生成` `確定性` `确定性` `generate:check` `data-pipeline` `generated` `data/master`

[直接重建會覆蓋合法修改](docs/development/current-state.md)。只讀跑 `npm run generate:check`，對照[輸出清單](tests/data-pipeline/generated-output-paths.test.ts)和[錯誤分類](tests/data-pipeline/check-generated.test.ts)。固定候選，未比對前不做寫回。

### L-19 重複｜素材換源查快取指紋，乾淨環境按發布清單補齊忽略檔

`素材` `快取` `缓存` `CI` `PNG` `CDN` `manifest` `assets:ci` `asset-pipeline` `ui-assets` `data/assets`

[本機有 PNG 而 CI 缺檔](docs/audits/2026-10-04-closeout-validation.md)，同名資源換源也會命中舊檔。查[下載分流與快取](tests/asset-pipeline/download-assets.test.ts)、[清單與既有檔保護](tests/asset-pipeline/prepare-ci-assets.test.ts)。僅在乾淨隔離副本跑 `assets:ci`，不盲目覆寫。

### L-20 高風險｜頁面只走既有資料服務，新增網路例外先確認檔案、API 和來源

`網路` `网络` `白名單` `白名单` `例外` `wx.cloud` `CDN` `runtime` `shared-cloud-client.ts` `check-runtime-network.ts`

[頁面直讀生成資料](docs/superpowers/handoffs/2026-07-30-runtime-architecture-baseline.md)使依賴散落。沿用[分層修正](docs/superpowers/handoffs/2026-07-30-runtime-architecture-completion.md)。跑[依賴測試](tests/architecture/runtime-dependencies.test.ts)及 `npm run check:runtime-network`。歷史全禁或舊白名單不取代現行精確邊界。

## 狀態、資料寫入與雲端

### L-21 高風險｜配隊衝突綁原配置、版本和操作，切換後不得沿用覆寫權限

`艦隊` `舰队` `配隊` `配队` `配置` `艦隊配置` `舰队配置` `衝突` `冲突` `fleet-config` `fleet-config-service.ts` `battle-fleet` `adventure-fleet`

[列表刷新與重試曾混用目標](docs/development/operation-contracts.md)。核對[衝突判定](tests/domain/fleet-config-conflict.test.ts)及[戰鬥](tests/pages/fleet-page.test.ts)、[冒險](tests/pages/adventure-fleet-page.test.ts)的切換、放棄、失敗與卸載。草稿須可恢復，真雲並發另驗。

### L-22 重複｜配隊分清本船與全隊、追蹤與計算，空值不可悄悄變成零

`配隊` `配队` `戰鬥` `战斗` `冒險` `冒险` `Lv.0` `battle-fleet` `adventure-fleet` `battle-fleet.ts` `adventure-fleet.ts`

目標與範圍混用會把 Lv.0 算成達成。以全零、混合及上限核對[戰鬥計算](tests/domain/battle-fleet.test.ts)與[冒險計算](tests/domain/adventure-fleet.test.ts)。依[輸入規範](docs/superpowers/specs/2026-08-09-design-foundation-design.md)實測清空、失焦與恢復。

### L-23 高風險｜回報、工單與附件要測同時提交、回執遺失後重試及並發回收

`回報` `回报` `工單` `工单` `附件` `頭像` `头像` `冪等` `幂等` `officer-error-reports` `officer-maintenance` `officer-error-report-service.ts`

[同時上傳有撞鍵風險](docs/superpowers/handoffs/2026-12-03-freeze-p1.md)。核對[批次物件鍵](tests/runtime/officer-error-report-service.test.ts)，在外部成功但回執尚未落盤時斷開，再驗[建單](tests/cloudfunctions/officer-error-report-service.test.ts)及[回收](tests/cloudfunctions/officer-maintenance-portrait-upload.test.ts)，避免重複寫入或誤刪已採用檔案。

### L-24 高風險｜共享雲遷移要測新身分首次建立及舊身分相容，讀取成功仍要驗寫入

`遷移` `迁移` `共享雲` `共享云` `雲函數` `云函数` `CloudBase` `fleet-config` `officer-custom` `officer-maintenance` `shared-cloud-client.ts` `RunCommands` `UnauthorizedOperation` `fleet_configs`

[新帳號曾可讀列表卻不能首次保存](docs/development/2026-11-02-miniprogram-migration.md)。分開處理缺文件與其他資料庫故障，驗[首次建立](tests/cloudfunctions/first-document-sdk.test.ts)及[共享客戶端](tests/runtime/shared-cloud-client.test.ts)。新端 PG 盤點遇到 `RunCommands` 拒絕時，先按[配隊唯讀盤點](docs/development/cloud-data-guards.md)核對實例和文件庫參數，不推定空庫或直接要求擴權。真雲寫入和清理都須有授權。

### L-25 高風險｜部署前先核實目標環境與線上差異、備份，部署後回讀程式和運行紀錄

`部署` `雲端部署` `云部署` `雲函數` `云函数` `共享雲` `共享云` `CloudBase` `cloudfunctions`

[舊實作與主線可能不同](docs/superpowers/handoffs/2026-12-03-freeze-followup.md)。人工逐檔比對相容變更與觸發器，保留回退方案。前端上傳回執不能證明函數已更新，歷史部署授權也不能沿用到新操作。[維護手冊](docs/development/dual-app-maintenance.md)

### L-33 高風險｜共用名單先比對本機歸屬與待辦，雲端寫入回包不明先讀回

`本機快取` `本地缓存` `持有名單` `持有名单` `ownership-service.ts` `切號` `切号` `待同步`

同一前台的記憶體可能比本機儲存舊，也可能在儲存被替換後繼續存在。以[清理、替換及回包遺失用例](tests/runtime/ownership-local.test.ts)驗證未過期仍隔離錯誤歸屬，待辦依順序核對，分不清兩台裝置的相反修改時交給玩家選擇。先單測再連跑名單與兩種配隊場景，避免新模擬儲存繼承上個場景的成功狀態。

## 驗收、交付與接手

### L-26 重複｜改首頁或共用模組，從入口點進去並確認受影響的檔案與路由都有場景

`首頁` `首页` `路由` `共用` `驗收` `验收` `app.json` `watchPaths` `pages/home` `trigger.ts`

[新增入口](docs/superpowers/handoffs/2026-08-01-ui-deep-polish-handoff.md)牽連分包、圖示與路由。依[觸發測試](tests/miniprogram-review/trigger.test.ts)補齊漏配，直達與點入都要走。[歷史路由測試](docs/audits/2026-10-06-message-board-home-entry.md)不表示入口今天仍啟用。

### L-27 重複｜DevTools 先驗實際端口、SDK、當前頁及真元素，分清渲染等待和通訊逾時

`DevTools` `SDK` `模擬器` `模拟器` `驗收` `验收` `自動化` `自动化` `超時` `超时` `miniprogram-review` `adapter.ts`

[端口可能重分配](docs/audits/2026-10-03-ui-automation-scope-repair.md)，轉場後舊節點可能失效。按[元件作用域](tests/miniprogram-review/component-scope.test.ts)重新定位，保留[條件等待](tests/miniprogram-review/wait-until.test.ts)及原斷言，不以 doctor、延長 RPC 或直接呼叫業務方法代替實測。

### L-28 高風險｜新端離線替身不能攔截共享連線時保留阻塞，禁止改用真實寫入湊通過

`fixture` `離線` `离线` `共享雲` `共享云` `模擬器` `模拟器` `miniprogram-review` `fixtures.ts`

[兌換](docs/superpowers/handoffs/2026-12-08-world-map-salvage.md)和[提醒](docs/superpowers/handoffs/2026-12-17-timezone-announcement.md)都遇過此限制。保留[安全拒絕測試](tests/miniprogram-review/fixtures.test.ts)，同候選的只讀補測另列，不抹去整批結果。新端已切回原生入口的場景須先驗證雲端和儲存均已隔離，完成後比對還原結果，並執行[連續切換的回歸](tests/miniprogram-review/fixtures.test.ts)。

### L-29 重複｜跨工作樹或重跑驗收，先比候選內容，再分列原失敗、補測與未測項

`驗收` `验收` `工作樹` `工作树` `worktree` `基線` `基线` `超時` `超时` `PR` `合併` `合并` `CI` `verify` `miniprogram-review`

[命令目錄曾與實際受測工程不同](docs/audits/2026-10-04-closeout-validation.md)。比較 [HEAD、檔案摘要與啟動綁定](tests/miniprogram-review/evidence.test.ts)。包體逾時先隔離負載、原時限重跑再驗全套。[本機、遠端與真機分列](docs/superpowers/handoffs/2026-12-15-page-ad-performance.md)。

### L-30 高風險｜上傳前核對同 AppID 版本與驗收指紋，先試用再提交，主線發布另驗

`上傳` `上传` `小程序上传` `小程序上傳` `微信上传` `微信上傳` `版本号` `版本號` `發布` `发布` `版本` `發版` `发版` `AppID` `CI` `推送` `PR` `合併` `合并` `release` `check-target.ts`

只看本機單份回執會漏版。依[維護手冊](docs/development/dual-app-maintenance.md)查開發、體驗與正式版，缺項明記。[目標檢查](tests/release/check-target.test.ts)之外，試用包串起未提交差異、基線、指紋、版本、退出碼和包體回執。使用者試用通過並要求提交後才提交，再對照 SHA 和 CI。不要只認一種成功符號或盲目重傳。上傳、送審、發布分別授權。

### L-31 高風險｜歸檔或清理前查工作樹真實位置、未追蹤與忽略檔，先核對備份能恢復

`歸檔` `归档` `封存` `清理` `worktree` `工作樹` `工作树` `junction` `ignored` `遷移` `迁移`

對話歸檔可能連帶排程移除工作樹，乾淨狀態也可能藏有素材與證據。依[管理規範](docs/development/workspace-and-evidence-management.md)人工比對清單、雜湊、附加樹及佇列，參考[恢復實測](docs/development/2026-11-12-repository-closeout.md)。具體移除須另獲授權。

### L-32 一般｜交接沿用原記錄，先對基線與適用範圍，再從目標目錄驗證連結

`交接` `決策` `决策` `範本` `模板` `經驗` `经验` `AGENTS.md` `HANDOFF.md` `DECISIONS.md` `LESSONS.md` `task-record-template.md` `workflow`

[交接模板曾在複製後斷鏈](docs/superpowers/handoffs/2026-12-03-handoff-decisions.md)。依[接手流程](docs/development/handoff-and-decisions.md)核對工作樹、未合併決策和目前授權。區分專案規則、特定計畫及當次可用工具，歷史情境不直接升格為全局要求。[回歸](tests/workflow/lessons.test.ts)查編號可定位與模板相對路徑。
