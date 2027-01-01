# 直連版（live.js）說明 · 2027-01-01

## 為什麼要改

天氣是即時性的，靠 GitHub Actions 定時跑 `fetch_data.py` 再 commit `data.json`，中間至少延遲十幾分鐘，而且 GitHub 的 `schedule` 常常不準時（實測 `17 * * * *` 也會漏跑）。所以改成：**打開頁面時，瀏覽器直接向資料來源取最新資料**，並加上本地快取與載入動畫。

## 改了哪些檔案 (6 個)

| 檔案 | 動作 | 說明 |
| --- | --- | --- |
| `live.js` | **新增** | 直連資料層：攔截 `app.js` 對 `data.json` 的請求，回傳「即時＋快照」合併後同一結構的 JSON；內含 localStorage 快取與載入 spinner |
| `index.html` | 改 | 加 `<script src="live.js?v=20270101-windy">`；七日預報換成新版容器；天氣圖卡片改成 HKO／Windy 兩個分頁；各資源版本號推到 `20270101-refresh` |
| `app.js` | 改 | 地圖視窗範圍（三個常數＋右側留白）、七日預報改新版面、天氣圖分頁切換與 Windy lazy 載入（見下）|
| `style.css` | 改 | 新增七日預報版式樣式（`.fc-*`、`.forecast-outlook`、`.fc-details`）與天氣圖分頁樣式（`.wx-tabs`、`.wx-tab`、`.windy-wrap`）|
| `service-worker.js` | 改 | 預快取加入 `live.js`、更新資源版本，快取版本 `v26 → v31` |
| `.github/workflows/update-data.yml` | 改 | 移除 `schedule`，只留手動 `workflow_dispatch` |

`data.json` **保留**，角色由「定時更新的主資料」變成「直連失敗時的後備快照」。

## 一、本地快取（localStorage）

| 資料 | 快取時間 | key |
| --- | --- | --- |
| 氣象局即時天氣（實時監測／逐時／7 天預報／警告） | **5 分鐘** | `moweather:live:agg` |
| 珠澳雷達清單（澳門雷達 240 km） | **5 分鐘** | `moweather:live:dsmg-radar` |
| HKO 雷達幀清單（64／128／256 km） | **5 分鐘** | `moweather:live:hko-frames` |
| HKO 天氣圖探測結果 | **12 分鐘** | `moweather:live:hko-chart` |
| 華南雷達（NMC）可用性探測 | **12 分鐘** | `moweather:live:nmc-frame` |

規則：

- 快取新鮮就直接用，完全不發請求（開頁／重開 App 幾乎即時）。
- 快取過期才去直連；**直連失敗時退回舊快取**（即使已過期）。
- 5 分鐘的項目留 5 秒餘量，確保 `app.js` 每 5 分鐘的自動刷新一定取到新數，不會被自家快取擋住。
- localStorage 寫入失敗（配額、私密模式）會自動放棄快取，不影響頁面。

## 二、載入中的 spinner

打開頁面（或 PWA）到資料到手之前，顯示全屏淺色底 + 旋轉圈 + 「正在取得最新天氣資料…」，不再只有白畫面。

- 由 `live.js` 自己建立元素與樣式（`#live-loading`），不用改 CSS 檔。
- `z-index: 800`，低於密碼門的 `10000`，所以未解鎖時仍是密碼門在最上層。
- 等 `app.js` 真正把內容畫出來（實時監測卡片有內容，或錯誤訊息出現）才淡出移除，避免「收起後仍然空白」。
- 直連失敗也會收起 spinner，讓 `app.js` 的錯誤訊息看得見。
- 只有第一次載入出現；之後每 5 分鐘的背景刷新不會再蓋住畫面。

## 三、地圖視窗範圍

| 常數 | 範圍（south, west → north, east） | 用途 |
| --- | --- | --- |
| `MACAU_INITIAL_VIEW_BOUNDS` | `[[22.100, 113.529], [22.222, 113.603]]` | 預設視窗：澳門半島 + 氹仔 + 路環（不含橫琴）；東邊界刻意多留 0.017°，讓最右測站的溫度氣泡不被切掉 |
| `MACAU_HENGQIN_BOUNDS` | `[[22.070, 113.418], [22.228, 113.612]]` | 勾選「顯示合作區」後的視窗：澳門 + 氹仔 + 路環 + 橫琴；同時用來算 `minZoom` |
| `MAP_PAN_LIMIT_BOUNDS` | `[[22.020, 113.360], [22.280, 113.680]]` | 只是可拖移範圍（`maxBounds`），比上面兩個視窗再放寬一圈 |

**為甚麼要分三個常數（手機只顯示到澳門的 bug）**：原本 `maxBounds` 直接用「澳門＋橫琴」的分區範圍。手機窄螢幕把 7 個澳門測站排成上下兩列的長條時，`fitBounds` 需要的可視範圍比 `maxBounds` 還寬，Leaflet 的 `_limitCenter` 會把中心拉回 `maxBounds` 的中心（經度 113.509），整個地圖就被推向西邊，澳門半島擠到畫面最右、氹仔／路環的氣泡被推出畫面外 —— 桌面的地圖卡片較寬，`fitBounds` 用不著那麼寬的視野，所以不會觸發 clamp，才會出現「桌面正常、手機只顯示到澳門」。現在 `maxBounds` 換成明顯更寬的 `MAP_PAN_LIMIT_BOUNDS`，只負責限制拖移，不再干擾 `fitBounds`。

`fitBounds` 的邊距也不再是四邊相同的 `[18, 18]`，改成：

```js
weatherMap.fitBounds(viewBounds, {
    paddingTopLeft: [16, 16],
    paddingBottomRight: [46, 16],   // 右邊多留 46px，給溫度氣泡的標籤
    animate: false,
});
```

座標是照 `data.json` 內實際測站位置定的：澳門測站經度 113.5306–113.5803、緯度 22.1172–22.2153；橫琴測站 113.4364–113.5281、22.0831–22.1631。標記的 `iconSize` 是 `[110, 30]`、`iconAnchor: [49, 15]`，也就是氣泡會向測站右邊伸出約 55px，所以右邊一定要留白。

## 四、天氣圖分頁：香港天氣圖（HKO）／華南氣壓圖（Windy）

「天氣圖」卡片由單一 HKO 圖改成兩個 tab：

| 分頁 | 內容 | 來源 |
| --- | --- | --- |
| 香港天氣圖 | 原本的 `<img id="weather-chart-img">`，由 `data.weatherChart` 指向 `hko.gov.hk/wxinfo/currwx/wxchart/*r.gif` | HKO |
| 華南氣壓圖 | `<iframe id="windy-frame">` 嵌 `https://embed.windy.com/embed2.html?...&overlay=pressure&product=ecmwf&zoom=7`，中心 21.9°N / 113.55°E | Windy.com |

- **lazy 載入**：iframe 刻意不寫 `src`，第一次點到「華南氣壓圖」才由 `initWeatherChartTabs()` 填入，避免每次開頁面都拉一整張 Windy。
- Windy 的 embed 頁實測沒有 `X-Frame-Options`、也沒有 `frame-ancestors` CSP，可以直接 iframe；它會自己畫海浪／氣壓圖層，不需要 API key。
- 兩個分頁的顯示切換靠 `hidden` 屬性 + `.active` class，`.windy-wrap` 用 `:has(iframe.loaded)` 把「載入中」遮罩淡出。
- 若日後想換區域，只要改 `app.js` 最下方的 `WINDY_EMBED_URL`（`lat` / `lon` / `zoom` / `overlay` 等參數）。

## 五、七日預報新版面（照氣象局版式）

原本是 Chart.js 折線圖 + 每日文字清單，現改成和氣象局網站一致的一週表格：

- 橫向 7 欄：`今日／明日／週X` + 日期（如 `1-1`）+ 每日天氣圖示（`weatherIconUrl`，直接 `<img>` 載入 cdn.dsmg.gov.mo 的官方圖示）。
- 中間「溫度」折線：高溫（橙 `#f0a330`）、低溫（藍 `#2f7ed8`），線是 SVG `polyline`（`vector-effect="non-scaling-stroke"` 保持 2px），點與數值標籤用絕對定位的 HTML，縮放時字不會變形。
- 下方「濕度」：每欄顯示最高／最低濕度（如 `90%` / `45%`），中間一條細分隔線。
- 再下面「天氣展望」：直接用 `sevenDaysForcast.description` 原文。
- 每日較長的文字描述收進「▸ 每日天氣描述」可展開區，不再佔版面。
- 資料來源欄位（`live.js` 已一併映射）：`dayLabel`、`iconUrl`、`humidityMax`、`humidityMin`、`forecastOutlook`；若退回舊 `data.json` 快照（只有日期／高低溫／描述），圖示與濕度會自動留白，不會報錯。

## 六、頁首「更新資料」按鈕（手動強制刷新）

`index.html` 的 `<header>` 右邊加了 `#refresh-btn`（`⟳ 更新資料`），按一下就會繞過本機快取，重新向氣象局／HKO 抓一次，完成後再覆寫 localStorage。

流程是這樣跑通的：

1. `app.js` 的 `initRefreshButton()` 綁 `click` → `loadData({ force: true })`。
2. `loadData(force)` 對 `fetch("data.json")` 多帶一個標頭：`headers: { "X-Moweather-Refresh": "1" }`。
3. `live.js` 覆寫的 `window.fetch` 用 `wantsForceRefresh(init)` 檢查這個標頭（支援 `Headers` 物件、陣列、純物件三種寫法），命中就 `currentPayload(true)`。
4. `cachedLoad(key, ttl, loader, staleNote, force)` 在 `force` 時連「還新鮮」的快取都跳過，直接打網絡；成功照舊 `cacheWrite()` 覆寫快取，失敗才退回舊快取。
5. 按鈕狀態：載入中 `disabled` + `.is-loading`（圖示旋轉、文字變「更新中」）→ 成功顯示「已更新」約 2.2 秒 → 復原為「更新資料」。失敗則復原並由 `#load-error` 說明原因。

## 七、七日預報：點某日 → 垂直高亮框 + 當日描述

- `renderForecast()` 產生的 `.fc-inner` 內多了兩層：`.fc-band`（垂直高亮框，`position:absolute`、百分比定位，橫跨圖示列、折線、濕度三行）與 `.fc-hit`（七個透明 `<button class="fc-hit-cell">`，`display:grid` 七等分，鋪滿整個預報區，點哪一欄都行）。
- 點某一日：顯示該欄高亮框、把該欄 `今日／明日／週X` 變色加粗，並在預報區下方彈出 `#forecast-tip`（`role="status"`），內容是「日名＋日期」、「低–高溫」、「當日天氣描述」、「濕度區間」。再點同一日或點別日就切換／收起。
- Tip 是 `position:absolute` 相對 `.forecast-card`（已加 `position:relative`）；寬卡片用 `left = 欄位中心 - 卡左邊界` 定位並夾在左右各 10px 內，`window.resize` 時重算。
- **一律橫向鋪滿卡片**：JS 加 `.fc-tip-full`（`left:0; right:0; transform:none; max-width:none`），文字不會被壓成一行兩三個字。原本出問題的原因是絕對定位元素同時設 `left` 與 `translateX(-50%)`，可用寬度只剩「容器寬 − left」，於是自動縮到很窄。
- **貼士直接佔用「天氣展望」那塊淺藍框的位置**（`top = 展望框頂`）：展望本身 `visibility:hidden` 但仍佔位，所以版面不跳；若貼士比展望高，會把展望的 `padding-bottom` 補足差額，確保下方的「▸ 每日天氣描述」按鈕一定不會被遮住（實測手機 500px 寬：貼士底部 1509px、按鈕頂 1536px，無重疊）。
- 無障礙：每個 `button` 有 `aria-label`、`aria-pressed`，可用 Tab + Enter 操作；`@media (prefers-reduced-motion)` 時關掉過渡動畫。

## 直連得到什麼（已用瀏覽器 Origin 實測 CORS）

| 來源 | 狀態 | 內容 |
| --- | --- | --- |
| `api/common/get-weather-data` | ✅ `Access-Control-Allow-Origin: *` | 實時監測（10 站）、逐時天氣、7 天預報、空氣質量概況、警告／特別天氣信息 |
| `api/images/get-images/radar` | ✅ 同上 | 珠澳天氣雷達 240 km 共 10 幅（新增「澳門雷達」按鈕） |
| `hko.gov.hk/wxinfo/radars/rad_0xx_png/*.jpg` | ✅ 圖片用 `<img>`，不受 CORS 限制 | HKO 64／128／256 km 雷達，時間戳往前探測最新 20 幅 |
| `hko.gov.hk/wxinfo/currwx/wxchart/*r.gif` | ✅ 同上 | 天氣圖，逐小時往前探測 |
| `cdn.dsmg.gov.mo/uploads/weather/zh-MO/*.json` | ❌ 無 CORS 標頭 | 潮位、橫琴、24 小時序列、逐站空氣質量 |
| `xml.dsmg.gov.mo/c_7daysforecast.xml` | ❌ 無 CORS 標頭 | 7 天預報 XML（已改由整合介面取得，問題解決） |
| `image.nmc.cn/...`（華南雷達） | ❌ 檔名含 token，無法推導 | 沿用快照那一幅；載入失敗自動收起「華南雷達」按鈕 |

**結論**：實時監測、逐時天氣、7 天預報、警告、三檔 HKO 雷達、珠澳雷達、天氣圖都是真直連；潮位／橫琴／24 小時序列／逐站空氣質量仍是快照，頁面頂部會標示它們的時間，不假裝即時。

## 頁面上的時間標示

`#page-top` 下方多一行小字，例如：

```
直連：氣象局 2027-01-01 12:00 · HKO 雷達 01-01 11:48 · 珠澳雷達 2027-01-01 11:52:37 · 天氣圖 01-01 02:00
｜快照：潮位／橫琴／序列／空氣質量 2027-01-01T08:34+08:00、華南雷達 01-01 00:12
```

全部直連失敗時顯示「直連失敗，暫時顯示快照 …」，頁面仍可正常瀏覽。

## 部署步驟

1. 上傳這 6 個檔案到 repo 根目錄（`live.js` 是新檔，其餘覆蓋）：`live.js`、`index.html`、`app.js`、`style.css`、`service-worker.js`、`.github/workflows/update-data.yml`。
2. **一定要按 `Commit changes`**（之前多次「上傳了但沒生效」都是漏了這一步）。
3. 等 Pages 重新發佈（約 1 分鐘），強制重新整理 `https://markwong20211010.github.io/moweather/`。
4. 已安裝的 PWA：關掉 App 再開；必要時到 Edge「應用程式 → 清除網站資料」後重裝（快取版本已升到 v29，會自動清舊 SW 快取）。

## 之後還需要跑 Actions 嗎

不需要。想更新快照（讓潮位／序列／空氣質量不至於太舊）才去 Actions → *Update weather data* → **Run workflow** 手動跑一次。

## 本機測試

`run.bat` / `weather_server.py` 一樣可用；`live.js` 在 `localhost` / `127.0.0.1` / `file://` 下照常運作（不受密碼門影響）。

已用無頭 Chromium 實測：載入中 spinner 會出現、資料到手後自動淡出、實時監測 10 站、7 天預報 01-01～01-07、雷達與天氣圖正常、狀態列時間正確。
