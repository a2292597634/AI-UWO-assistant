# 十二月尼羅河、探險與換貨資料

2026 年 12 月 18 日核對。以國際服[12 月 9 日更新及 17 日修訂](https://uwo.floor.line.games/tw/bbsCmn/detail/1796638655253021952)、[投資賽季 8](https://uwo.floor.line.games/tw/bbsCmn/detail/1796021559246014623)及[賽季任務板](https://uwo.floor.line.games/tw/bbsCmn/detail/1796608098671015575)為準。此批不含限時聖誕交易品、造船、裝備及其他獨立功能。已錄入的三位航海士維持原有資料。

## 在小程序查詢

- 世界地圖只提供原有搜尋及圖層，沒有手冊入口、書名搜尋或收集清單。陸地探險區與村莊使用舊版名稱標籤。個別發現物仍可搜尋，搜尋星座保留觀測參考。
- [海圖主資料](../../data/master/world-map.json)新增 24 筆，包括 1 港、1 村、3 區、16 項發現物和 3 個星座。古夫金字塔標示尼羅河船隻移動參考點。所有參考圖釘均可由搜尋選取，無法據此推算新河道的通航路線。
- [交易品主資料](../../data/master/trade-goods.json)新增群青及巴拉斯紅寶石，合計 663 種交易品。新增森納爾港後共 225 港。已確認的出售偏好與進貨港分欄。兩件新貨的等級、旺淡季和單次數量待確認，未用玩家個別結果代填。

## 定位與命名

[玩家地圖](https://uwo-map.web.app/)的[地點資料](<https://firestore.googleapis.com/v1/projects/uwo-services-by-astraeus/databases/(default)/documents/locations/data>)給出森納爾（北緯 9.6981、東經 37.8611）、希盧克族的村莊（北緯 11.0692、東經 37.7848）。海域公告為「清尼羅河」，[總監來信](https://uwo.floor.line.games/tw/bbsCmn/detail/1795765014334030917)另用「青尼羅河」，均保留供搜尋。進入條件為抗波力 270、突破力 235。依 12 月 18 日使用者提供的實機港口截圖，在[總覽與細圖](../architecture/world-map-texture.md)補繪青尼羅河東支。森納爾原格網（5719，2690）落在南端港灣，沿用玩家經緯度。截圖未顯示經緯度，河岸輪廓為近似值。

[UWO Tips](https://uwo-tips.netlify.app/) 的 LAND 第 113–115 區及 LANDLINES 以探險區作參考。百分比換算用舊圖上的努比亞人、古希拿族及布干達族三個村莊圖心核對。以下為參考格網，不代表每件陸探物各有精確座標。

| 探險區               | 海圖 X，Y  | 戰鬥／採集／觀察各需 | 發現物數 |
| -------------------- | ---------- | -------------------: | -------: |
| 吉薩，太陽王的陵墓區 | 5575，2337 |                  470 |        3 |
| 阿布辛貝根據地       | 5582，2754 |                  790 |        5 |
| 青尼羅河河口         | 5750，2629 |                 1000 |        4 |

[手冊表](https://docs.google.com/spreadsheets/d/1rrg8_Wv542-VYUWCQHUhu1HpCXlKfGspcYOFZTXGyLk/htmlview#gid=1151105737)和[圖鑑](https://docs.google.com/spreadsheets/d/1rrg8_Wv542-VYUWCQHUhu1HpCXlKfGspcYOFZTXGyLk/htmlview#gid=2078616801)為玩家資料。品級以圖鑑為準，沿用海圖 S 至 D 對應 5 至 1 級。任務板明載古夫金字塔、古夫王的象牙雕像及波江座。其餘新發現物與星座名稱共 16 筆以「暫譯」或「＊」標示。白兀鷹、埃及西臺和約等沿用原名，收集關係仍需繁中實機核對。古夫金字塔見[玩家一](https://gall.dcinside.com/mgallery/board/view/?id=bigtimeofnavigation&no=402354&page=1)與[玩家二](https://gall.dcinside.com/mgallery/board/view/?id=bigtimeofnavigation&no=402402&page=1)的路線說明，採開羅南方、入河西岸、船上探索，另據使用者 12 月 18 日提供的繁中實機截圖，發現卡為 S 級，移動目標為北緯 27.36°、東經 30.46°（格網 5514，2172）。已調查的藍色圖示在目標西南方，未將移動目標當成建築物的精確位置。

| 線索獎勵 | 手冊             | 玩家觀測點，北緯／東經 |
| -------- | ---------------- | ---------------------- |
| 波江座   | 尼羅河的贈禮     | 19.91／30.46           |
| 巨爵座   | 戴著鬍鬚的女王   | 17.26／34.03           |
| 南魚座   | 奧西里斯復活神話 | 9.01／32.55            |

觀測位置採用[天文圖鑑](<https://firestore.googleapis.com/v1/projects/uwo-services-by-astraeus/databases/(default)/documents/discoveries/%EC%9E%90%EC%97%B0>)及同作者工作簿記錄，其他攻略的前兩處位置略有不同，僅供參考。

## 交易與換貨

- 群青於希盧克族的村莊用青金石、乳香黃連木、考里松及橄欖油交換，出售戰略 Lv.24。出售偏好為威尼斯、安科納。原有尼羅尖吻鱸補入同村新來源，原古希拿族配方保留。[12 月 11 日修正](https://uwo.floor.line.games/tw/bbsCmn/detail/1796885370428028800)已撤銷錯誤套用的生薑，希盧克族的村莊依 12 月 18 日使用者換貨實機圖補入雞肉、黃麻、投槍。畫面未勾選最少交換單位，不轉錄庫存數字，不套用古希拿族數量。
- 巴拉斯紅寶石於卡什加族村莊用鑽石、銅板、糖與青花白瓷交換，至 2027 年 3 月 10 日維護前。出售偏好為森納爾、愛丁堡、都柏林。12 月 16 日仍有[城市紅利標示](https://uwo.floor.line.games/tw/bbsCmn/detail/1797409297438030866)與[文化圈套用問題](https://uwo.floor.line.games/tw/bbsCmn/detail/1797409203693013771)，不推算倍率。
- 糖增加馬六甲，銅板增加威尼斯。森納爾的紅豆、莎草紙、雪花石膏、孜然芹取自 UWO Tips 的 PORTS / manual_sennar（12 月 10 日玩家截圖整理）。[城市表](<https://firestore.googleapis.com/v1/projects/uwo-services-by-astraeus/databases/(default)/documents/cities/data>)僅此港將第 12 月列作春季，季節表待核，保留其他港口的月表。

## 圖片與分包

兩張換貨圖示和 27 張發現物縮圖來自 UWO Tips 的 ITEM_ICONS 及 DISCIMG，原站遊戲截圖縮圖為 60 × 60。星座來自[官方地圖](https://uwogl.line.games/map)及玩家自然圖鑑，三個 512 × 512 PNG 檔逐一核對 SHA-256 相同。小程序使用後者對應的 96 × 96 PNG 縮圖。兩張交易品圖示在清單與詳情沿用新端現有 CDN，海圖使用 CDN 回讀核對過的同一份 PNG，隨分包離線載入。31 張發現物詳細圖亦轉為調色盤 PNG，避免依賴本地 WebP。授權增量只含兩個 60 × 60 PNG，版本 nile-trade-20261218-055df94bf9a2。回讀解碼後的 RGBA 與各自的海圖縮圖逐像素相同。原有 2,370 筆清單記錄維持原址及雜湊，未改權限。官方公告補錄品的手工 PNG 僅參與已發布依賴索引，下載器仍只向 Voyage 取得快照圖檔。港村及探險區沿用現有海圖標記。

| 條目                 | 韓文對照               | 素材檔名                     | 公開出處                                                                                                                                                                                                      |
| -------------------- | ---------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 古夫金字塔           | 쿠푸왕의 피라미드      | nile-relb032.png             | 使用者提供的遊戲發現卡，取自第一張截圖                                                                                                                                                                        |
| 古夫王的象牙雕像     | 쿠푸왕의 상아상        | nile-reh079.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15s_%EC%BF%A0%ED%91%B8%EC%99%95%EC%9D%98%EC%83%81%EC%95%84%EC%83%81.webp)                    |
| 古夫王的手杖         | 쿠푸왕의 지팡이        | nile-tre098.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15b_%EC%BF%A0%ED%91%B8%EC%99%95%EC%9D%98%EC%A7%80%ED%8C%A1%EC%9D%B4.webp)                    |
| 卡夫拉王坐像         | 카프레왕 좌상          | nile-art038.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15s_%EC%B9%B4%ED%94%84%EB%A0%88%EC%99%95%EC%9E%90%EC%83%81.webp)                             |
| 奧西里斯像           | 오시리스상             | nile-rer078.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/16_%EC%9C%A0%EB%AC%BC_%EC%A2%85%EA%B5%90%EC%9C%A0%EB%AC%BC/16s_%EC%98%A4%EC%8B%9C%EB%A6%AC%EC%8A%A4%EC%83%81.webp)                                      |
| 伊西斯雕像           | 이시스 조각상          | nile-rer082.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/16_%EC%9C%A0%EB%AC%BC_%EC%A2%85%EA%B5%90%EC%9C%A0%EB%AC%BC/16a_%EC%9D%B4%EC%8B%9C%EC%8A%A4%EC%A1%B0%EA%B0%81%EC%83%81.webp)                             |
| 奈芙蒂斯像           | 네프티스상             | nile-rer080.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/16_%EC%9C%A0%EB%AC%BC_%EC%A2%85%EA%B5%90%EC%9C%A0%EB%AC%BC/16a_%EB%84%A4%ED%94%84%ED%8B%B0%EC%8A%A4%EC%83%81.webp)                                      |
| 荷魯斯像             | 호루스상               | nile-rer079.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/16_%EC%9C%A0%EB%AC%BC_%EC%A2%85%EA%B5%90%EC%9C%A0%EB%AC%BC/16s_%ED%98%B8%EB%A3%A8%EC%8A%A4%EC%83%81.webp)                                               |
| 節德柱護符           | 제드기둥부적           | discov16c009.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/16_%EC%9C%A0%EB%AC%BC_%EC%A2%85%EA%B5%90%EC%9C%A0%EB%AC%BC/16c_%EC%A0%9C%EB%93%9C%EA%B8%B0%EB%91%A5%EB%B6%80%EC%A0%81.webp)                             |
| 菲萊神廟             | 필레신전               | discov14a010.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/14_%EA%B1%B4%EC%B6%95_%EC%A2%85%EA%B5%90%EA%B1%B4%EC%B6%95%EB%AC%BC/14a_%ED%95%84%EB%A0%88%EC%8B%A0%EC%A0%84.webp)                                      |
| 南魚座               | 남쪽물고기자리         | nile-ast058.png              | [圖檔](https://static.line.games/UWOGL/map/image/discovery/Discovery_Card_70414016.png)                                                                                                                       |
| 拉美西斯二世的頭飾   | 람세스 2세의 머리 장식 | nile-reh078.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15s_%EB%9E%8C%EC%84%B8%EC%8A%A42%EC%84%B8%EC%9D%98%EB%A8%B8%EB%A6%AC%EC%9E%A5%EC%8B%9D.webp) |
| 拉美西斯二世的壁畫   | 람세스 2세의 벽화      | nile-reh082.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15b_%EB%9E%8C%EC%84%B8%EC%8A%A42%EC%84%B8%EC%9D%98%EB%B2%BD%ED%99%94.webp)                   |
| 拉美西斯二世的強弓   | 람세스 2세의 강궁      | nile-tre096.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15s_%EB%9E%8C%EC%84%B8%EC%8A%A42%EC%84%B8%EC%9D%98%EA%B0%95%EA%B6%81.webp)                   |
| 阿布辛貝神殿         | 아부심벨신전           | discov14a008.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/14_%EA%B1%B4%EC%B6%95_%EC%A2%85%EA%B5%90%EA%B1%B4%EC%B6%95%EB%AC%BC/14a_%EC%95%84%EB%B6%80%EC%8B%AC%EB%B2%A8%EC%8B%A0%EC%A0%84.webp)                    |
| 阿布辛貝巨像         | 아부심벨거상           | discov15b009.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15b_%EC%95%84%EB%B6%80%EC%8B%AC%EB%B2%A8%EA%B1%B0%EC%83%81.webp)                             |
| 埃及和平談判文書     | 이집트 평화교섭 문서   | nile-reh085.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15d_%EC%9D%B4%EC%A7%91%ED%8A%B8%ED%8F%89%ED%99%94%EA%B5%90%EC%84%AD%EB%AC%B8%EC%84%9C.webp)  |
| 梅爾內普塔碑文       | 메르엔프타하 비문      | nile-reh083.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15b_%EB%A9%94%EB%A5%B4%EC%97%94%ED%94%84%ED%83%80%ED%95%98%EB%B9%84%EB%AC%B8.webp)           |
| 埃及西臺和約         | 히타이트조약문         | discov15a009.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15a_%ED%9E%88%ED%83%80%EC%9D%B4%ED%8A%B8%EC%A1%B0%EC%95%BD%EB%AC%B8.webp)                    |
| 尼羅河丈量儀         | 나일로미터             | discov12b001.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/12_%EA%B1%B4%EC%B6%95_%EC%82%AC%EC%A0%81/12b_%EB%82%98%EC%9D%BC%EB%A1%9C%EB%AF%B8%ED%84%B0.webp)                                                        |
| 尼羅鱷               | 나일악어               | discov07s004.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/07_%EB%8F%99%EB%AC%BC_%ED%8C%8C%EC%B6%A9%EB%A5%98/07s_%EB%82%98%EC%9D%BC%EC%95%85%EC%96%B4.webp)                                                        |
| 尼羅河巨蜥           | 나일왕도마뱀           | discov07a003.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/07_%EB%8F%99%EB%AC%BC_%ED%8C%8C%EC%B6%A9%EB%A5%98/07a_%EB%82%98%EC%9D%BC%EC%99%95%EB%8F%84%EB%A7%88%EB%B1%80.webp)                                      |
| 尼羅異耳骨舌魚       | 나일아로와나           | discov08b012.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/08_%EB%82%9A%EC%8B%9C/08b_%EB%82%98%EC%9D%BC%EC%95%84%EB%A1%9C%EC%99%80%EB%82%98.webp)                                                                  |
| 尼羅河鱸             | 나일퍼치               | discov08a006.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/08_%EB%82%9A%EC%8B%9C/08a_%EB%82%98%EC%9D%BC%ED%8D%BC%EC%B9%98.webp)                                                                                    |
| 白兀鷹               | 이집트독수리           | discov06d010.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/06_%EB%8F%99%EB%AC%BC_%EC%A1%B0%EB%A5%98/06d_%EC%9D%B4%EC%A7%91%ED%8A%B8%EB%8F%85%EC%88%98%EB%A6%AC.webp)                                               |
| 波江座               | 에리다누스자리         | nile-ast059.png              | [圖檔](https://static.line.games/UWOGL/map/image/discovery/Discovery_Card_70414065.png)                                                                                                                       |
| 哈特謝普蘇特女王石像 | 하트셉수트 여왕 석상   | nile-reh084.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15b_%ED%95%98%ED%8A%B8%EC%85%89%EC%88%98%ED%8A%B8%EC%97%AC%EC%99%95%EC%84%9D%EC%83%81.webp)  |
| 哈特謝普蘇特葬祭殿   | 하트셉수트 장제전      | nile-relb033.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/14_%EA%B1%B4%EC%B6%95_%EC%A2%85%EA%B5%90%EA%B1%B4%EC%B6%95%EB%AC%BC/14a_%ED%95%98%ED%8A%B8%EC%85%89%EC%88%98%ED%8A%B8%EC%9E%A5%EC%A0%9C%EC%A0%84.webp)  |
| 圖特摩斯三世的編年史 | 투트모세 3세의 연대기  | nile-reh081.png              | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/15_%EC%9C%A0%EB%AC%BC_%EC%97%AD%EC%82%AC%EC%9C%A0%EB%AC%BC/15a_%ED%88%AC%ED%8A%B8%EB%AA%A8%EC%84%B83%EC%84%B8%EC%9D%98%EC%97%B0%EB%8C%80%EA%B8%B0.webp) |
| 篷特國的浮雕         | 푼트국의부조           | discov12c012.png             | [圖檔](https://uwo-tips.netlify.app/unifiedmap/discov/12_%EA%B1%B4%EC%B6%95_%EC%82%AC%EC%A0%81/12c_%ED%91%BC%ED%8A%B8%EA%B5%AD%EC%9D%98%EB%B6%80%EC%A1%B0.webp)                                               |
| 巨爵座               | 컵자리                 | nile-ast060.png              | [圖檔](https://static.line.games/UWOGL/map/image/discovery/Discovery_Card_70414084.png)                                                                                                                       |
| 群青                 | 울트라마린             | tradeOfficialUltramarine.png | [圖檔](https://uwo-tips.netlify.app/unifiedmap/TradeItem/ultramarine.webp)                                                                                                                                    |
| 巴拉斯紅寶石         | 발루스 루비            | tradeOfficialBalasRuby.png   | [圖檔](https://uwo-tips.netlify.app/unifiedmap/TradeItem/valus_ruby.webp)                                                                                                                                     |

執行 npm run data:generate 和 npm run data:check。海圖點位檔以固定欄位順序去除重複鍵名，在原有延遲載入處還原。單元測試逐筆檢查還原結果、地圖關係、書名不再命中、圖檔、數量及交易品詳情。頁面驗收見 world-map-nile-land、world-map-nile-village 及 trade-nile 場景。
