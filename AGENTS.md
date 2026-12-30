# Agent 長期記憶：澳門即時天氣 PWA

## 專案目的
- 本專案位於 `macau_weather`，供個人使用、程式開發與學習參考。
- 保留官方資料來源及其版權歸屬；不擅自重發、商用或宣稱擁有第三方資料權利。
- 這是本機 localhost PWA，不是官方氣象服務或緊急警報來源。

## 架構與重要檔案
- `fetch_data.py`：下載 DSMG 即時 JSON、官方站點座標、SMG 七日預報、HKO 天氣圖及 HKO/NMC 雷達；完成所有抓取後以暫存檔替換 `data.json`。
- `weather_server.py`：只綁定 `127.0.0.1:8100`；處理本機 PBKDF2 密碼驗證及 HttpOnly session cookie，不負責排程抓取資料。
- `setup_schedule.bat`、`fetch_data_task.bat`：建立每兩小時執行 `fetch_data.py` 的 Windows 工作排程，並將輸出記錄到 `fetch_data.log`。
- `generate_auth.py`：獨立互動式密碼設定程式；以 PBKDF2-HMAC-SHA256 產生 `auth.json`，絕不將明文寫入檔案。
- `auth.json`：本機驗證設定，只含 salt/hash，已加入 `.gitignore`。不可送出、複製到公開版本或回報其內容。
- `login.html`、`auth.js`、`auth.css`：驗證頁；瀏覽器只送密碼到本機伺服器，由伺服器比對 PBKDF2 hash。
- `index.html`、`app.js`、`style.css`：澳門測站地圖與七日預報並列、HKO 天氣圖與雷達並列、24 小時序列置底及右下圓形快速跳轉。
- `icons/`、`manifest.json`：PWA SVG/PNG 圖示、maskable 圖示及安裝中繼資料；iOS 主畫面圖示由 `index.html` 指定。
- `service-worker.js`：PWA 快取；首頁、程式及 `data.json` 是受保護資源，不可快取或離線繞過驗證。
- `readme.md`：使用方式、資料來源、個人學習用途與版權說明。
- `run.bat`：抓取新資料、啟動本機驗證服務及開啟瀏覽器。

## 開發與維護原則
- 修改前先閱讀受影響檔案及相關呼叫端；保持變更聚焦。
- 密碼只能在 `generate_auth.py` 的隱藏互動提示輸入；不要硬編碼到 HTML、JavaScript、命令列、README 或 Agent 記憶。
- 更改 `auth.json` 後必須重啟 `weather_server.py`，因為伺服器啟動時才讀取 hash 設定。
- 調整 hash schema 時，同步修改 `generate_auth.py` 和 `weather_server.py`，並驗證錯誤密碼拒絕、正確密碼通過、受保護檔案未登入時拒絕。
- 本機驗證後的 cookie 為 HttpOnly、SameSite=Strict，效期七日；伺服器重啟會使記憶體 session 失效，需重新登入。
- 不可把 localhost 簡易登入描述為面向網際網路的安全邊界；若改為對外部署，需另作正式身分驗證、HTTPS、CSRF 及部署安全設計。
- 更新資料來源時保留官方歸屬與 OSM attribution；來源失敗要記錄錯誤並保留最後成功資料。
- 依賴 Leaflet、MarkerCluster、Chart.js、OpenStreetMap 瓦片及官方公開 feed；它們需要網絡連線。

## 驗證方式
- Python：用 Pylance 語法/診斷檢查及專案 Python 執行環境驗證。
- JavaScript：`node --check app.js`、`node --check auth.js`、`node --check service-worker.js`。
- UI：以 `run.bat` 啟動後，測試未登入導向驗證頁、錯誤密碼、正確登入、直接讀取 `data.json` 的拒絕，以及已登入的地圖/資料表和 PWA。