# doodle-relay 專案交接

## 目標與使用情境
- **作品名稱**：限筆畫縮時你畫我猜（Doodle Relay）
- **版本**：`v001 · Beta`
- **目標裝置**：全裝置（手機 `390×844` 單手繪畫優先，兼顧桌機 `1280×800` 與平板）。
- **核心體驗**：系統抽題（內建 144 題搞笑生活／美食／動物／成語中英題庫，支援自訂題目）→ 限 10 筆畫作（4 色＋3 筆寬＋復原＋雙擊清空）→ 純前端 RDP＋量化 Delta ZigZag Varint＋XOR 混淆＋CRC16 壓縮成極短 `#d=` 網址 → 朋友點開自動播放 2× 縮時作畫動畫並以 4 選 1 或自由輸入猜題 → 下載拍立得 PNG 戰報圖／一鍵反擊畫下一題。

## 使用者已確認的偏好、專案例外及原因
- 本次為使用者明確授權的全流程直建批次（「全都做。自己排程，一個對話負責一個 app。直接開工，git，gh 收尾，archive。全程自己判斷。不要問我。」）。
- 移除 `.github/workflows/verify.yml`（本機 `gh` token 無 `workflow` scope）。
- 依任務要求保留不修改 `webApps` 公開目錄（交由主排程對話統一處理）。

## 檔案分工、資料保存、版本與快取機制
- `index.html`：主頁面與 `<!-- web:head -->` / `<!-- web:install -->` 建置標記。
- `style.css`：暖象牙速寫紙極簡視覺（無 `@import`、無 `url()`），支援 `prefers-reduced-motion` 與 `ar` RTL。
- `prompts.js`：144 題中英雙語題庫（`life` / `food` / `animal` / `idiom` 各 36 題，索引 0..143）。
- `codec.js`：迭代式 RDP 簡化、0..255 量化、ZigZag Delta Varint、XOR 金鑰流混淆答案、確定性干擾選項、CRC16-CCITT 校驗與 Base64URL 編解碼。
- `audio.js`：WebAudio 合成引擎（紙張沙沙微聲、落筆音、復原音、猜中大九和弦、猜錯低音），首次互動解鎖、附靜音鍵。
- `app.js`：完整繪畫／分享／2× 弧長重播猜題／PNG 戰報卡匯出／本機近期紀錄控制器；提供 `isWorkInProgress()` 供 `site.js` 更新防中斷檢查。
- `locales.js`：完整 18 語系（`zh-TW`、`en` 原生打磨，其餘 16 語系完整無空值）。
- `tools/directory-names.json`：18 語系當地名稱皆已填妥。
- `tools/icons.mjs`：純 Node 超取樣繪製之 180 / 192 / 512 PNG 原創圖示。
- 本機儲存鍵：`doodle-relay.language`、`doodle-relay.state.v1`（損毀 JSON 安全容錯重置）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/prepare-preview.mjs` 產生 `offline.html`，內嵌 `prompts.js` / `codec.js` / `audio.js` / `app.js` / `locales.js` / `version.js` / `style.css` 與完整 MIT License。
- 全站零外部 CDN、零外部圖片或音檔。筆名純文字不可點擊 `by TaiOne`，MIT License。

## 正式站瀏覽統計
- 保留 `site.js` 之 GoatCounter 固定路徑 `/doodle-relay/`；僅於 `https://peterkuo.github.io/doodle-relay/` 頂層線上可見時計一次，完全排除 `#d=...` hash 與任何遊戲內容。

## 共用測試清單與公開目錄狀態
- 已登記至 `webapp-kit` 本機清單（`catalog.mjs --add doodle-relay "Doodle Relay"`）。
- 依排程要求，本次**未修改** `webApps` 公開目錄。

## 本機預覽、測試、建置及發布指令
```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`peterkuo/doodle-relay`（branch: `main`, path: `/`）
- 正式網址：`https://peterkuo.github.io/doodle-relay/`
- （實際建立／Pages／是否受次級限流狀態見對話收尾回報）

## 已知限制與下一步
- 實機（iOS Safari / Android Chrome）觸控手感、主畫面安裝與安全區實測待後續真人抽測。
- 答案在純前端網址內採用 XOR 金鑰流混淆（可防一般偷看），非密碼學強度加密，符合純前端無伺服器架構特性。
- `webApps` 公開目錄待主排程對話統一同步。
