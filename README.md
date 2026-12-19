# MyAccounting · 雲端記帳 PWA

以個人 Google 試算表（Google Sheets）作為資料庫的輕量級 Progressive Web App（PWA），採用**純靜態 HTML / CSS / JavaScript**，無須任何建置工具（Zero-build），可直接透過 GitHub Pages 部署。

## 隱私與安全設計

- **公開 Repo 零機敏資訊**：程式碼內**不包含**任何 Google 試算表網址、Spreadsheet ID、Apps Script 網址、API Key 或密碼。
- **本機儲存設定**：連線網址、密碼或 OAuth Client ID 僅儲存於使用者自己裝置瀏覽器的 `localStorage`。
- **雙連線模式**：
  - **Apps Script 模式（推薦・免重登）**：透過 `Code.gs` 部署為 Web App（搭配 `ACCESS_KEY` 密碼驗證），徹底解決純前端 OAuth 1 小時逾時的問題。
  - **Google OAuth 模式**：透過 Google Identity Services（GIS）直接從瀏覽器呼叫 Google Sheets API v4。

## 檔案結構

- `index.html`：PWA 主頁面結構
- `styles.css`：響應式深灰／鋼藍介面樣式（無外部 CDN 依賴，支援 iOS 安全區域）
- `app.js`：Apps Script / OAuth 雙模式連線、試算表解析、快速記帳（含自訂幣值 `round(幣值*金額)`）、明細與本機快取
- `Code.gs`：Google Apps Script Web App 後端程式碼（可貼至試算表的「擴充功能 → Apps Script」）
- `manifest.webmanifest`：PWA 安裝設定檔
- `sw.js`：Service Worker（Network-first 自動更新與離線快取）
- `pwa-icon.svg`：應用程式圖示

## 快速設定（推薦：Apps Script 免重登）

1. 開啟你的 Google 試算表 → **擴充功能 → Apps Script**。
2. 將本 repo 的 [`Code.gs`](./Code.gs) 完整貼上並儲存。
3. 點擊左側 **專案設定（齒輪）→ 指令碼屬性**，新增屬性 `ACCESS_KEY`（填入自訂高強度密碼）。
4. 點擊右上角 **部署 → 新增部署作業 → 網頁應用程式**：
   - **執行身分**：我（Me）
   - **誰可以存取**：所有人（Anyone）
5. 複製產生的 `.../exec` 網址，打開 PWA 右上角 **⚙ 設定 → Apps Script（免重登）**，填入網址與相同的 `ACCESS_KEY`，點擊 **「儲存並連線」** 即可永久免重登使用！
