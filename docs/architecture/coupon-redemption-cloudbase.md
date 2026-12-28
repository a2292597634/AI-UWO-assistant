# 兌換碼 CloudBase 部署

## 雲函數

`cloudfunctions/coupon-redemption/` 是唯一向 LINE Games 官方兌換 endpoint 發出 HTTPS 請求的元件。

```text
cloudfunctions/coupon-redemption/
  index.js                       — CloudBase entry、呼叫來源雜湊與安全回應
  coupon-redemption-service.js   — 伺服器白名單、節流、官方結果映射
  line-games-client.js           — 官方頁面 session、URL encoded POST 與 timeout
  package.json                   — wx-server-sdk@5.0.1-beta.1
  cloudbaserc.json                 — CloudBase CLI 部署設定（函數逾時 10 秒）
```

官方請求固定送往：

```text
POST https://coupon-front.line.games/sbc/UWOGL/useGameCoupon
Referer: https://coupon-front.line.games/sbc/UWOGL
```

請求欄位為 `gameServerId`、`userNo` 與 `couponNo`，並照官方表單帶入空白的 `os`、`appStoreCd` 隱藏欄位。雲函數不將玩家設定或兌換碼寫入 CloudBase Database；日誌只記錄 request ID 與結果代碼，不記錄暱稱、兌換碼、官方原始 body 或完整 OpenID。

提交前會先 GET 官方頁面取得 `Set-Cookie`（例如 `JSESSIONID`），再將 cookie 帶入 `useGameCoupon` 的 POST；POST 同時使用官方 AJAX 的 `charset=UTF-8`、`Origin`、`X-Requested-With` 與瀏覽器 `User-Agent` 標頭。這與官方頁面在同一瀏覽器 session 內提交表單的流程一致，也可避免 CloudFront 將無瀏覽器標頭的請求攔截。

## 部署前核對

下列操作需另行授權。先核對 [新舊端維護規則](../development/dual-app-maintenance.md) 與 [新端設定](../../cloudbaserc.json)，比較目標函數和備份。新端以 `project.config.json`、`cloudbaserc.json` 和 runtime 三者一致為準。舊端 `cloud1-d7gxfuxfe813b4eaa` 僅保留相容性，不得照歷史範例向舊端部署。

1. 確認當次新端 CloudBase 環境，且出站 HTTPS 可連至 `coupon-front.line.games:443`。
2. `cloudbaserc.json` 將 `coupon-redemption` 的函數逾時設為 10 秒；官方 HTTP client 的總逾時預算為 5 秒（GET 與 POST 共用），兩者需保持前者較長。
3. 在微信開發者工具中，右鍵 `cloudfunctions/coupon-redemption/`，選擇「上傳並部署：雲端安裝依賴」後，確認雲函數逾時仍為至少 10 秒。
4. 如使用 CloudBase CLI，明確指定核實的新端環境，來源包含同目錄的 `package.json`。先驗證函數，再驗證新前端，部署與上傳分別授權。
5. 不需設定 AppSecret、API token 或資料庫 collection；不要在環境變量、程式碼、測試或日誌中加入兌換碼。
6. 先執行本地測試與 `npm run verify`，再由使用者在微信開發者工具中以一組有效玩家設定和一次性兌換碼手動驗證。

## Runtime 網路邊界

- 兌換分包經 `miniprogram/subpkg-coupon/runtime/coupon-redemption-service.ts` 呼叫已登記的 `coupon-redemption` 雲函數。
- 兌換頁可顯示可長按選取的[國際服官網](https://uwo.floor.line.games/tw/main)與[兌換券頁](https://coupon-front.line.games/sbc/UWOGL)。僅允許固定文字，未新增網路權限。頁面不呼叫 `wx.request`，也不直接訪問 CloudBase Database。
- 官方伺服器清單是版本控制中的固定資料；官方清單變更時要修改 contract、雲函數白名單與測試後重新部署小程序與雲函數。

## 失敗與重試

服務不會自動重送。GET 失敗、工作階段缺失、送出前逾時可稍後再試。進入 POST 後，斷線、截斷、非 2xx、逾時、不明發獎結果及矛盾回覆均提示先到官方頁面核對。成功與明確的業務拒絕仍按原契約返回。只在小批次整體明示未提交時，才共用確定失敗提示。個別回覆異常時保留其餘有效結果，數量不匹配則無法可靠對應，整個小批次需復核。

切入背景即停止接續下一批，保留同號已處理者的結果，標出尚未送出的玩家。同一頁核對失敗會先遮蔽結果，確認同一本機資料區及名單才可復原。真正換號、卸載或開始新一輪時隔離上次回執。關閉頁面後無跨裝置結果查詢能力。

### 1.1.41 整合相容性

同一輪勾選的玩家只看一次廣告。完整觀看後核對前台、帳號及名單原件，再依原順序分批送出。更換代碼、變更勾選或更新玩家設定都會取消免費重試資格。暫停的整批清除勾選，不會為未送出或結果不明的玩家接續提交。

舊雲函數會將提交後斷線和準備階段失敗都回為 `retry-later`。單人和批次個別結果只接受 `rate-limited` 或附有固定訊息「兌換請求尚未送出，請稍後再試。」的 `retry-later` 作為免費重試依據。舊版或不符的 `retry-later` 一律顯示「需復核」。固定訊息屬於跨版本回執契約，兩端測試同步核對，無須另查狀態。整個小批次明確拒絕受理時沿用現有錯誤處理。重試仍需玩家點擊，保留原有節流，並無新增資料表或紀錄。

## 本機玩家設定

- `coupon_profiles_v1` 保留舊版可讀的 JSON 格式。首次使用、讀取異常、局部損壞、正常資料分開處理。讀不到原件時只能重讀，禁止清空重建。
- 異常時先列出可辨認的玩家與無法採用的筆數，凍結一般寫入與兌換。只有玩家明確選擇「備份並復原」，才再次核對原件，以獨立的 `coupon_profiles_v1_backup_` 本機鍵保存原值並讀回，最後寫入可用項。備份失敗或原件改變就停下。復原後不預選，需手動選用。備份留在此裝置，沒有自動上傳或批次清理。
- 玩家鍵包含 ID、伺服器及修剪後暱稱。相同 ID 換暱稱或伺服器不得繼承舊勾選。異常重讀期間保留同號表單草稿，身份標記只核對本機資料區，雲端身份仍由服務端確認。

## 新端批次兌換

只有經過既有共享身分校驗的新端可使用 `redeemBatch`。前端一次最多選擇 20 位不同玩家，每次呼叫送出同一兌換碼和一至兩位玩家。服務端同時處理該小批並按輸入順序回傳結果，前端收到回覆後更新進度，再送下一批。離開頁面會停止尚未送出的批次。

在同一雲函數實例內，新端單選與批次共用每來源 60 秒內最多 20 位的限額，同一來源對同服同暱稱也有 60 秒冷卻。舊端單人入口維持原有回傳格式及限流。部署須以新端共享身分相容版為基礎，只更新兌換函數，並分別核對舊端單人入口與新端批次入口。
