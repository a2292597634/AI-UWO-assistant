# 世界地圖底圖

世界地圖使用大航海旅團（Voyage）的預設分區海圖。站長、程式開發為神偷偷尼，地圖整理為游火（Yu）。[作者發布帖](https://forum.gamer.com.tw/Co.php?bsn=35715&sn=662) · [原始 JPEG](https://i.voyage.tw/9NKtSvL.jpg)

原圖為 9,972 × 5,886，SHA-256 為 `d716e962a339995c7f59c5116fae3864a92e0ca12835ebfb4bbf96a928b20fbb`。港口、村莊及各類探索點使用原始海圖格網。總覽與 6 欄 × 4 列瓦片共用相同範圍，製作時僅縮放、裁切並重新編碼。

使用專案現有的 Node 22 與 sharp，將原圖輸出至一個新資料夾：

```powershell
npx tsx tools/ui-assets/build-voyage-map-texture.ts <原圖路徑> <新輸出資料夾>
```

核對輸出後，把 `world-chart.jpg` 和 `chart-detail/` 的 JPEG 更新至 `miniprogram/subpkg-world-map/assets/`。小程序從世界地圖分包讀取圖片。
