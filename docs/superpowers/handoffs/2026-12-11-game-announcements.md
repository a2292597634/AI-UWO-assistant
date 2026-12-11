# 遊戲公告雲端同步與訂閱

## 接手摘要

- 任務 ID `phase-20261211-10571901-game-announcements`。更新時間 2026-12-11 21:09 +08:00，維護者 Codex。
- 狀態 `ready`。一期已通過真雲與公告頁面專項驗收，二期已配置模板、部署函數與核驗微信定時觸發。
- 已完成首頁入口、按官網發布時間倒序列表、標題與內文搜尋、圖文詳情，以及新端 CloudBase 每 10 分鐘同步。
- 接續驗證微信真機授權、實收及詳情跳轉。

## 候選身份與保護

- Windows `DESKTOP-UA4D9OB`。新端 AppID `wxd0bc7afdc9cd334a`，雲環境 `uwo-staging-d4guwh8hyd3932655`。
- 基線為當時遠端 `main` 的 `dd8a0f1a740507247cacafc93a0901336e6f6666`，候選分支 `codex/phase-20261211-10571901-game-announcements`。候選由基線與本工作樹的未提交 diff 和新增檔案識別。
- 獨立工作樹已附加。執行倉庫驗證使用其 E 盤實體路徑。C 盤別名經過 junction，會觸發生成路徑防護並影響動態匯入測試。
- 原實體目錄的 `miniprogram/pages/catalog/index.wxss` 有既有未提交變更與 ignored 輸入。查驗時 `E:/AI-UWO-new` 未找到。原目錄和入口均保留。

## 實作與決策

- 詳見[公告雲端架構](../../architecture/game-announcements-cloudbase.md)、[實作計畫](../plans/2026-12-11-game-announcements.md)與 [D-0005](../../../DECISIONS.md#d-0005)。
- [官網繁中公告欄](https://uwo.floor.line.games/tw/bbs/notice/notice_tw/1)有置頂、跨版公告和相對時間。只保留 `notice_tw`，以官方 ID 去重，以詳情頁的絕對發布時間排序。從近期頭兩頁開始補入。
- 兩個雲函數分別承擔採集和只讀查詢，UI 使用獨立分包。頁面用結構化節點呈現分段、強調、圖片及表格。現有 [Design Foundation](../specs/2026-08-09-design-foundation-design.md) 及[頁面驗收規範](../specs/2026-09-16-miniprogram-review-html-report-design.md)已讀並適用。
- 新公告提醒依一次性模板語義設計。現有大流行提醒模板和過往設備證據不套用於此模組。

## 一期驗收證據

- 新端雲環境已部署 `game-announcements` 和 `game-announcements-sync`，公告集合 `ADMINONLY` 已讀回，排序索引 `published_desc` 建立成功。
- 2026-12-11 11:15 建立並啟用 10 分鐘 Timer，觸發器 ID `5431326`。手動首次同步寫入 24 篇，請求 ID `be9a409b-13d3-4018-a543-cb659ef3af9f`。11:20 定時點後只讀接口讀到 26 篇，期間沒有再次手動採集。
- 真雲首批 20 篇、次批 6 篇，按發布時間倒序且無重複。正文詞「藍鑽12,000個」命中 2 篇，公告樣本標題沒有該詞。詳情含已驗證來源的 LINE Games 正文圖。
- [公告專項模擬器 HTML 報告](../../../artifacts/miniprogram-review/2026-12-11T032013498Z-wmk8zm/report.html)供本機查看。首頁入口、列表、搜尋、詳情及原圖實際載入均通過，已人工核對搜尋和詳情截圖。
- [全量頁面驗收報告](../../../artifacts/miniprogram-review/2026-12-11T032405615Z-yncld1/report.html)供本機查看。全場景回歸因開發者工具頁面讀取超時和項目窗口識別失敗而阻塞，兩次恢復均未通過。
- 先觀察採集和查詢六項紅測試，再確認通過。實體工作樹定向重跑首頁、採集、場景、艦隊元件與生成路徑共 52 項測試，全數通過。網路門禁和主包大小估算均通過，估算主包含工程預留 1940.4 KiB。
- 遠端 CI、微信真機、上傳包與發布均待驗證。完整倉庫門禁通過預檢、格式、lint 及型別檢查。全量 Vitest 報告 3831 項通過、包邊界測試在負載下超時，以及另一 worker 異常退出。包邊界獨立重跑通過。完整門禁未通過，詳見本機日誌 `artifacts/miniprogram-review/game-announcements-verify-physical.log`。

## 授權與後續

- 已批准只讀公告函數、精確 LINE Games 文章圖片來源、採集雲函數加入 Cheerio，以及一期在新端雲環境定時同步。
- 已批准 `miniprogram/runtime/shared-cloud-client.ts` 新增固定 `game-announcement-subscriptions`，供使用者主動登記和取消提醒。實際配置與發送仍需要該 AppID 的模板證據。
- Edge 已開啟。當前會話自動導航受限，已把微信公眾平台官方入口交給用戶手動登入。
- 未提交、合併、推送、上傳或發布小程序。擬用提交訊息 `feat(game-announcements): 新增遊戲公告雲端同步與搜尋`。

## 二期模板對接

- 2026-12-11 已確認公共模板庫有「服务公告发布通知」，目前提供的截圖仍為「配置关键词」，未顯示已提交的模板 ID 或欄位標識。
- 本地已實作新端專用的 `game-announcement-subscriptions`、列表訂閱／取消、服務端版本核對與原子發送領取。未填模板設定時不接受新訂閱。
- 一期同步和查詢程式未重新部署。15 項公告及訂閱定向測試、型別、lint、網路邊界、主包估算通過。二期模板欄位配置、通知定時器、正式模擬器和真機授權及實收均待驗證。
- 接續取「我的模板 → 详情」顯示的完整 ID 與實際欄位標識，核對名稱和時間，再配置二期候選。不要從關鍵字中文名稱推測字段編號。

## 二期真實模板與雲端部署

- 2026-12-11 使用者提供「我的模板」詳情。新端一次性模板「服务公告发布通知」編號 `78825`，場景為遊戲公告發布提醒，公告名稱 `thing1`、發布時間 `time4`。完整對接設定見[模板設定樣本](../../../cloudfunctions/game-announcement-subscriptions/template-config.example.json)。
- 只在新端 `uwo-staging-d4guwh8hyd3932655` 建立提醒集合和 `pending_granted` 索引，已回讀 `ADMINONLY`。公告集合增設 `first_seen_desc` 索引。
- `game-announcement-subscriptions` 使用 Nodejs20.19、60 秒。CloudBase 與微信開發者工具 CLI 部署均返回成功，部署後狀態為 Active；四個環境配置欄位逐一回讀相符，通知跳轉版本為 `developer`。
- 51 項定向測試通過。模擬器從真雲讀到模板並顯示「訂閱下一則公告」，同區公告列表可見，見[公告提醒入口驗收](../../../artifacts/miniprogram-review/2026-12-11T122739318Z-hee4d9/report.html)。真雲管理入口缺少微信身分時返回 `FORBIDDEN`。
- 雲端列表尚無通知觸發器。開發者工具的兩個窗口均無法取到狀態，已請使用者在本任務項目右鍵 `cloudfunctions/game-announcement-subscriptions/config.json` 上傳觸發器。一般 CloudBase CLI 定時器不能代替微信 IDE 定時器。 [平台說明](https://docs.cloudbase.net/faq/knowledge/missing-wxcloudapitoken-error)
- 尚待微信定時器安裝及真機授權、實收和跳轉；小程序版本尚未上傳，未提交或發布。既有完整門禁和全量頁面驗收仍未通過。

## 微信提醒定時執行核驗

- 使用者回報已在微信開發者工具上傳觸發器。新端 `game-announcement-subscriptions` 的 SCF 每分鐘監控在 21:05、21:06、21:07（UTC+8）各有 1 次調用，這三個時間點的錯誤指標均為 0。本輪僅查詢管理與監控接口，未手動調用提醒函數。
- `GetMonitorData` 的 Invocation 請求 ID 為 `2de461be-315c-4dcc-bae6-1fc43d9cb281`，Error 請求 ID 為 `5ccd69b2-7388-4062-8531-db24861b1f74`。一般觸發器列表及執行日誌沒有返回微信定時器的逐次業務結果，以獨立分鐘監控為調度核驗證據。真機授權與收到通知仍待測。
- 官網讀取由 `game-announcements-sync` 每 10 分鐘執行，同環境監控有 20:50、21:00 的取樣。提醒函數每分鐘掃描已入庫公告及待發授權。兩者使用不同觸發器。
