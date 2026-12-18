# MyAccounting · 雲端記帳 PWA

以個人 Google 試算表（Google Sheets）作為資料庫的輕量級 Progressive Web App（PWA），採用**純靜態 HTML / CSS / JavaScript**，無須任何建置工具（Zero-build），可直接透過 GitHub Pages 部署。

## 隱私與安全設計

- **公開 Repo 零機敏資訊**：程式碼內**不包含**任何 Google 試算表網址、Spreadsheet ID、API Key 或 OAuth Client ID。
- **本機儲存設定**：試算表 ID 與 OAuth Client ID 僅儲存於使用者自己裝置瀏覽器的 `localStorage`。
- **OAuth 2.0 直接授權**：透過 Google Identity Services（GIS）在瀏覽器端取得短期 Access Token，直接呼叫 Google Sheets API v4，無須後端伺服器。

## 檔案結構

- `index.html`：PWA 主頁面結構
- `styles.css`：響應式深色介面樣式（無外部 CDN 依賴）
- `app.js`：Google OAuth、Sheets API v4、試算表解析、快速記帳與展示模式邏輯
- `manifest.webmanifest`：PWA 安裝設定檔
- `sw.js`：Service Worker 離線快取
- `pwa-icon.svg`：應用程式圖示

## 部署方式

1. 推送至 GitHub 後，在 Repository Settings → Pages 選擇從 `main` 分支根目錄（`/`）直接發佈即可。
2. 在 Google Cloud Console 啟用 **Google Sheets API**，建立「網頁應用程式」類型的 **OAuth 用戶端 ID**，並將網站 Origin（例如 `https://<你的帳號>.github.io`）加入「已授權的 JavaScript 來源」。
3. 開啟 PWA 的「設定」分頁，填入試算表網址與 Client ID 並登入即可使用（亦可先開啟「展示模式」體驗）。
