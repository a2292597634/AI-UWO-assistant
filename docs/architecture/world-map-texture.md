# 世界地圖底圖

世界地圖使用大航海旅團（Voyage）的預設分區海圖。站長、程式開發為神偷偷尼，地圖整理為游火（Yu）。[作者發布帖](https://forum.gamer.com.tw/Co.php?bsn=35715&sn=662) · [原始 JPEG](https://i.voyage.tw/9NKtSvL.jpg)

原圖為 9,972 × 5,886，SHA-256 為 `d716e962a339995c7f59c5116fae3864a92e0ca12835ebfb4bbf96a928b20fbb`。總覽與 6 欄 × 4 列瓦片共用相同範圍，製作時僅縮放、裁切並重新編碼。

港口的來源格網是 Voyage 城鎮容器的左上角。小程序以繁中原站在最大倍率顯示的城鎮圖標底緣中點作為定位錨點。實測 224 個港口，水平偏移為容器寬度的一半，垂直偏移為 20.25 原圖像素。村莊、釣魚和圖像探索標記以原站最高倍率的圖心定位，即來源格網向左 15、向下 10 原圖像素。天文和線索使用來源格網位置，同址物件共用點位。詳情中的「來源格網」直接顯示原始 X/Y，「海圖經緯」則從實際顯示錨點換算。[Voyage 世界地圖](https://voyage.tw/)

從 24 倍起，只有座標重合的物件合併為一個標記。比例尺顯示視窗中心緯度的近似東西向距離，單位為海里。

使用專案現有的 Node 22 與 sharp，將原圖輸出至一個新資料夾：

```powershell
npx tsx tools/ui-assets/build-voyage-map-texture.ts <原圖路徑> <新輸出資料夾>
```

核對輸出後，把 `world-chart.jpg` 和 `chart-detail/` 的 JPEG 更新至 `miniprogram/subpkg-world-map/assets/`。小程序從世界地圖分包讀取圖片。
