# 遊戲公告雲端同步

## 資料流程

[官方繁中公告欄](https://uwo.floor.line.games/tw/bbs/notice/notice_tw/1) → `game-announcements-sync` → `game_announcements` → `game-announcements` → 小程序的「遊戲公告」。

- 新端採集每 2 小時整點檢查公告欄頭兩頁，置頂與列表按文章 ID 去重。每輪最多擷取 24 篇，新文章優先補入，近期已同步文章在上次檢查滿 4 小時後重新擷取。逐篇原子寫入，來源失敗時保留該篇上次成功內容。
- 公告摘要及正文分開讀取。排序使用官方發布時間和 ID，各自降序。使用官方 UTC+9 標準顯示，搜尋以 NFKC 規範化的常值片段匹配標題和正文。
- 正文使用結構化節點，保留圖文順序、分段、標題、清單和表格。小程序端獨立驗證官網正文圖片來源和有限的排版屬性。圖片保存在官網原 CDN，雲資料集合保存正文和圖片連結。

## 新端 CloudBase 資源

| 資源                                  | 設定                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `game_announcements`                  | `ADMINONLY`。唯一文件 ID 為官方文章 ID。索引 `published_desc` 依 `publishedAt DESC, _id DESC`。                                                                                 |
| `game-announcements`                  | Nodejs20.19，入口 `index.main`，12 秒。僅接受 `list` 和 `detail`。                                                                                                              |
| `game-announcements-sync`             | Nodejs20.19，入口 `index.main`，60 秒。使用固定來源讀取官網，客戶端不能執行同步。                                                                                               |
| `game-announcements-every-10-minutes` | 保留原觸發器識別名稱，週期由 `0 0 */2 * * * *` 決定。普通 SCF Timer 需要私密 CustomArgument，對應採集函數的 `GAME_ANNOUNCEMENTS_TIMER_TOKEN`。微信 IDE 定時入口由平台身分識別。 |

2026-12-20 已由微信 IDE 上傳採集和訂閱 Timer。一般 SCF 原 10 分鐘採集已停用，微信上傳後不再出現在普通觸發器列表中。不要另建同名觸發器。資源恢復後核對整點入庫及後續四輪發送。回退時先核對微信託管的投遞與採集，再依備份逐一回復。

普通 SCF Timer 權杖由部署端產生 32 個隨機位元組並編為 64 位小寫十六進位。平台日誌與證據只記觸發狀態、變更數量及請求 ID。採集函數沒有 HTTP 路由，預設小程序共用客戶端僅允許只讀函數。

本機以 Node 22 在倉庫外的隔離目錄複製採集函數的 `package.json` 和鎖檔，執行 `npm ci`，將該次驗證的 `NODE_PATH` 指向隔離目錄的 `node_modules`，然後執行 `npm test -- tests/cloudfunctions/game-announcements.test.ts`。頁面可執行 `npm run devtools:run -- --scenario game-announcements`。頁面場景使用已配置的新端雲環境。

## 提醒接入

`game-announcement-subscriptions` 的候選程式支援查詢狀態、登記使用者在微信原生彈窗中接受的一次性授權、取消待發提醒和定時發送。小程序只從服務端取得已配置的模板 ID。每人同時只保存一則待發提醒，以版本號防止重送登記或舊請求取消新授權。

以公告的 `firstSeenAt` 和官方發布時間判定是否晚於授權。既有公告改稿不會改變 `firstSeenAt`。定時發送前原子領取待發記錄。明確拒絕或結果不明的發送均結束該次嘗試，排程不會重發。微信服務通知點開該篇公告詳情。

新增集合 `game_announcement_subscriptions` 使用 `ADMINONLY` 權限，待發索引按 `state`、`templateId`、`grantedAt`。公告集合由採集流程繼續保存 `firstSeenAt`，提醒服務以 `first_seen_desc` 索引查詢。服務端使用微信身分取得收件者，不接受客戶端傳入收件者或公告正文。

新端一次性模板已核對為「服务公告发布通知」（模板編號 78825），「公告名称」對應 `thing1`，「发布时间」對應 `time4`。模板 ID 及測試版設定見[部署設定樣本](../../cloudfunctions/game-announcement-subscriptions/template-config.example.json)。

| 環境變數                              | 意義                                               |
| ------------------------------------- | -------------------------------------------------- |
| `GAME_ANNOUNCEMENT_TEMPLATE_ID`       | 新端已選用的一次性公告模板完整 ID                  |
| `GAME_ANNOUNCEMENT_TITLE_FIELD`       | 「公告名称」欄位標識                               |
| `GAME_ANNOUNCEMENT_TIME_FIELD`        | 「发布时间」欄位標識                               |
| `GAME_ANNOUNCEMENT_CATEGORY_FIELD`    | 如模板選了「公告类别」，填實際文字欄位標識         |
| `GAME_ANNOUNCEMENT_MINIPROGRAM_STATE` | 跳轉已驗證的 `developer`、`trial` 或 `formal` 版本 |

微信發送使用微信 IDE 配置的定時器 `game-announcement-reminders`，週期為 `0 1-4 */2 * * * *`。雙數小時整點同步後，第 1 至 4 分鐘各檢查一次，每輪最多 10 批、每批 24 人，維持最多 4 路併發並為回寫保留時間。未領取的積壓項下輪續處理。同步失敗或長時間積壓可能延到下一輪。缺少有效模板設定或平台雲調用票據時停止該次發送。應以受測 AppID 的真機授權與實收驗證部署。 [CloudBase 雲調用定時器](https://docs.cloudbase.net/faq/knowledge/missing-wxcloudapitoken-error)
