# 世界地圖打撈、發現物補錄與兌換預填

- 任務 ID 為 `phase-20261208-10320001-world-map-salvage`，基線為 `bde47a0962ba445b4ae77309f7b1118a4b991601`。
- 本機工作樹為 `C:/Users/XB/.codex/worktrees/phase-20261208-10320001-world-map-salvage/AI UWO assistant`。以 `E:/CodexData/worktrees/phase-20261208-10320001-world-map-salvage/AI UWO assistant` 實體路徑執行門禁。
- 使用者確認先核對公開資料再開發，並於 2026-12-08 授權提交、推送及經 PR 合併至 main。微信上傳、正式發布與真實兌換分別待確認。

## 資料與位置

- 「打撈」依 2026 年 1 月 15 日改版公告錄入 8 個常規點。審美學門檻及稀有獎勵沿用公告，7 件發現物在 4 個點內呈現。條頓騎士團團長之劍、巴特西盾牌與魚龍化石標示名稱暫譯。科爾特的現行點位依玩家表記錄，舊圖鑑仍見迪克森附近，頁面標示待遊戲核對。 [改版公告](https://uwo.floor.line.games/tw/bbsCmn/detail/1768290917570002363) · [北極發現物公告](https://uwo.floor.line.games/tw/bbsCmn/detail/1741067188847015707) · [2 月官方修正](https://uwo.floor.line.games/tw/bbsCmn/detail/1770616954763011383) · [Inven 玩家表來源](https://www.inven.co.kr/board/uwo/5714/1491) · [打撈分頁](https://docs.google.com/spreadsheets/d/1rrg8_Wv542-VYUWCQHUhu1HpCXlKfGspcYOFZTXGyLk/htmlview#gid=1683435109)
- 舊快照的抹香鯨、大王魷、大白鯊、灰鯖鯊在 `xy` 保存 7／5／7／4 個格網點。匯入器在缺少 `x`、`y`、`xy2` 時使用舊格式，新的資料已核對格網範圍及底圖水域。已有結構化座標的長鬚鯨沿用現行點位，來源另一欄的差異待核。 [Voyage 快照](https://voyage.tw/js/json.js?v=2026052501)
- 鼯猴、龍眼沿用同探險區蝴蝶蘭的班達區域參考點。北海更新補錄 10 件，藍鯨使用玩家報告的 `63.38, -28.20`。格陵蘭南部與南特使用玩家地圖區域代表點。萊茵河下游的兩項釣魚資料以玩家標示範圍內鄰近河口的水域作參考，上游以史特拉斯堡作參考。法蘭克族的村莊增列山楂樹、天鵝及穴鴞。白尾海鵰補上那維克陸地探索，既有村莊記錄仍可查。 [北海官方公告](https://uwo.floor.line.games/tw/bbsCmn/detail/1765784714432000176) · [日文玩家位置記錄](https://uwo.floor.line.games/jp/bbsCmn/detail/1767091738304000214) · [玩家地圖](https://uwo-compass.lifebefore.co.kr/)
- 「北方的傳說」三件陸地探索資料標示暫譯。斯瓦羅格的浮雕沿用雅典探索區。2026 年 10 月新增的非洲野狗與馬克西米利安狩獵圖依玩家圖鑑放在贊比西河與南特的區域參考點，贊比西河錨點採同區已收錄的鴕鳥。 [玩家發現物圖鑑](https://docs.google.com/spreadsheets/d/1rrg8_Wv542-VYUWCQHUhu1HpCXlKfGspcYOFZTXGyLk/htmlview#gid=2078616801) · [10 月繁中公告](https://uwo.floor.line.games/tw/bbsCmn/detail/1791253716695023995)
- 12 月 9 日預告的新內容、四個星座的實際觀測點與只有名稱的歷史記錄仍待遊戲證據。 [12 月 9 日更新預告](https://uwo.floor.line.games/tw/bbsCmn/detail/1796638655253021952)

## 驗證與交接

| 層級 | 本機結果與證據 |
| --- | --- |
| 資料 | 主資料與分包的 1,735 筆點位逐一對齊。8 個打撈點與 7 件發現物的數量核對通過。 |
| 定向測試 | 新需求先復現失敗。座標一致性、瑪琳切項鍊繁簡搜尋及兌換頁手動輸入回歸均通過。 |
| 世界地圖 | 微信開發者工具 SDK 3.18.2、390 × 753，地圖頁 5 個場景全部通過。包含萊茵河下游釣魚參考位置。見 `artifacts/miniprogram-review/2026-12-08T025336089Z-c6xk6r/report.html`。 |
| 兌換表單 | 同環境截圖讀到 UPDATE2612。見 `artifacts/miniprogram-review/2026-12-08T025520305Z-7glaag/report.html`。 |
| 整批最終頁面報告 | 新端 AppID 的離線兌換 fixture 被既有共享連線保護拒絕。保留 `artifacts/miniprogram-review/2026-12-08T024803083Z-bcqz70/report.html` 的阻塞結果。正式兌換待外部驗收。 |
| 首頁入口 | 首頁地圖入口在模擬器通過。見 `artifacts/miniprogram-review/2026-12-08T025056887Z-jjz4x3/report.html`。 |
| 完整門禁 | Node 22.23.4、npm 11.11.0，以 `VITEST_MAX_WORKERS=2` 執行 `npm run verify` 並退出 0。259 個測試檔、3,812 項測試通過；網路邊界、主包體積、素材、主資料和唯讀生成檢查通過。 |

- 保留本機 `artifacts/miniprogram-review/` 的 HTML、JSON 和截圖，以及 `artifacts/import-candidates/world-map-20261208.json` 匯入候選。三張依 manifest 校驗的 CI PNG 位於忽略的 `data/assets/staging`。
- 固定入口另有一筆圖鑑樣式的未提交改動。任務工作樹透過附加工作樹進入，工作的範圍與審查狀態以本記錄為準。

## 復盤

核對地圖資料時，把原始結構化座標、備用欄位、公開遊戲經緯及攻略區域分別比對。圖鑑或座標有差異時，把來源精度寫入詳情與交接證據。

## 下一步

本機候選使用 `feat(world-map): 新增打撈並補錄發現物` 和 `fix(coupon): 更新預填兌換碼`。GitHub 的 PR 合併記錄和對應 SHA 的 Verify 是整合證據。真機與實際兌換結果另行驗證。
