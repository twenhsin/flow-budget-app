# Filo 開發進度紀錄

## 2026-06-27

### 修復
- 登入 session 自動登出問題：`nuxt.config.ts` 補上 `cookieOptions.maxAge`，從預設 8 小時延長至 30 天
- 已登入用戶新增的自訂類別，AI 分類功能讀不到：`useRecords.ts` 的 `parseTextEntryAI()` 原本呼叫只讀 localStorage 的 `getUserCategories()`，改為從 `useUserCategories()` 取得 reactive 的 `categories`，已登入與訪客兩種情況現在都能正確讀到最新分類清單

### 進行中
- 使用者行為追蹤：已定案最小架構（`event_logs` 表 + RLS 限制僅白名單內 3 位測試帳號可寫入，client 端搭配 `TEST_USER_IDS` 判斷），尚未實際建表與實作

### 已知問題
- 已登入用戶新增的自訂類別，AI 分類功能讀不到（`useRecords.ts` 呼叫的 `getUserCategories()` 讀 localStorage，但已登入用戶的類別寫入 Supabase，兩邊資料源沒接通）。建議在開始蒐集測試者的分類相關行為數據前先修，否則「AI 分類被修正」這個追蹤事件會被這個 bug 污染，不能反映真實的 AI 判斷力

---

## 已完成（v1 功能盤點，建置時未逐項記錄日期）
- [x] 首頁 UI 與 tab 切換（紀錄／查詢）
- [x] 文字輸入流程（AI 解析 → 確認 → 儲存）
- [x] 語音輸入（Web Speech API，zh-TW，5 秒 silence timeout）
- [x] 拍照辨識（GPT-4o Vision，嚴格 prompt 不自行推測品項）
- [x] 紀錄頁面（月份切換、流水帳單、編輯、刪除）
- [x] 分析頁（週/月/年切換、類別佔比、趨勢折線圖）
- [x] 自然語言查詢（多關鍵字、語意擴展、top_n/ranking/list/grouped）
- [x] 查詢結果頁（標題粗體關鍵字橘色、總結區、清單區）
- [x] 帳號系統（Supabase Auth、登入/註冊/登出）
- [x] 自訂類別（新增/編輯/刪除，AI 推薦 icon + 莫蘭迪色）
- [x] 類別遷移到 Supabase categories 表（跨瀏覽器同步）
- [x] 訪客模式資料合併（登入時 merge localStorage → Supabase）
- [x] AI 安全防護（off-topic 拒絕、prompt injection 防護、輸入長度限制）
- [x] 查詢結果頁 analysis_full（模糊分析意圖：總計、佔比數據條、與上月比較、消費明細、趨勢圖）
- [x] 查詢結果頁 analysis_compare（上週 vs 上上週，週一到週日，server 端直接計算日期不依賴 GPT 解析；單一週期問句不觸發比較模式）
- [x] 查詢結果頁 analysis_peak（高低峰日卡片 + BarChart，總結區三維度：最高消費項目／類別／日）
- [x] 動態背景移至 layouts/default.vue（全頁共用，各頁面背景保持透明）
- [x] Design token 系統建立（tokens.json，三層架構，已套用至全專案）