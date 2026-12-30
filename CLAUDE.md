# Filo（flow-budget-app）— 專案施工憲法

## 1. 產品定位與核心原則
- **產品名稱**：Filo 記帳 PWA（GitHub: `twenhsin/flow-budget-app`）
- **核心主張**：**AI 觀察與建議，人來決定** — 不取代使用者判斷，降低記帳與查帳摩擦力。
- **技術棧**：Nuxt 3（Vue 3 Composition API）、Supabase（PostgreSQL + Auth + RLS）、Tailwind CSS + CSS Custom Properties、Vercel、OpenAI API（GPT-4o / GPT-4o Vision）+ Web Speech API（`zh-TW`）。

---

## 2. 專案與文件目錄地圖
在修改任何檔案前，先確認目標檔案所屬職責：

```text
flow-budget-app/
├── CLAUDE.md                        # 本文件：專案總綱與最高施工紅線
├── tokens.json                      # 視覺數值唯一事實來源（SSOT：primitive → semantic → component）
├── docs/
│   ├── DECISIONS.md                 # 產品核心取捨與設計決策備忘錄（不可違背的產品初衷）
│   └── CHANGELOG.md                 # 動態開發進度、已完成功能與當前測試斷點
├── Skills/
│   ├── dev/                         # 開發與視覺工程規範
│   │   ├── design-system.md         # 視覺規範、元件規則、Token 同步與檢查腳本 SOP
│   │   └── scan-hardcoded-values.js # 視覺防呆檢查腳本（掃描未授權的寫死色碼與字級）
│   └── product/                     # AI 行為與產品業務邏輯
│       ├── ai-prompt-builder.md     # 呼叫 AI 前的 Supabase 真實資料與個人習慣注入規則
│       ├── query-action-library.md  # 查詢意圖路由表、雙軌推理模式與低信心澄清機制
│       └── capability-driven-schema.md # 對話動態擴展結構（自訂欄位）的架構、護欄、生命週期與排版守則
├── pages/                           # index, records, query-result, analysis, account, auth
├── components/                      # EditSheet, RecordTable, CatIcon 等共用元件
├── composables/                     # useRecords, useUserCategories（含訪客 localStorage 合併邏輯）
├── constants/                       # categories.ts, lucide-icons.ts, morandi-colors.json
└── server/api/                      # parse-entry.post.ts, query-expenses.post.ts, suggest-category.post.ts
```

---

## 3. 跨領域強制閱讀路由（Action Routing）
執行任務前，必須先讀取對應的規格文件，嚴禁憑記憶猜測：
1. **涉及 UI 排版、樣式微調、新增元件**：必須先讀取 `tokens.json` 與 `Skills/dev/design-system.md`。
2. **涉及文字記帳解析、類別記憶、查帳對話邏輯**：必須先讀取 `Skills/product/ai-prompt-builder.md` 與 `Skills/product/query-action-library.md`。
3. **涉及自訂欄位、對話動態擴展資料結構（Capability-driven UI）、JSONB 擴充欄位或列表屬性排版**：必須先讀取 `Skills/product/capability-driven-schema.md`。
4. **涉及產品功能增刪或互動流程變更**：必須先讀取 `docs/DECISIONS.md` 確認未違反既有產品決策。

---

## 4. 不可逾越的施工紅線（Guardrails）
1. **只動指定檔案**：本次任務只修改或新增明確指定的檔案，未提及的檔案一律不動。
2. **背景透明原則**：動態暖橙漸層與三色光球位於 `layouts/default.vue`，**所有頁面與卡片元件禁止添加不透明背景色**（僅可使用 `tokens.json` 定義的半透明 `surface`）。
3. **共用元件與路由保護**：除非明確要求，否則不修改現有頁面路由，也不直接改動共用元件原始檔。
4. **手機版與 SSR 邊界**：
   - 全站最大寬度 `430px`、`margin: auto` 置中。
   - 所有 `<input>` 字級強制 `16px`（`semantic.typography.size-input`），防止 iOS 自動縮放。
   - SSR 環境嚴禁直接讀取 `localStorage`，必須在 `onMounted` 或 `process.client` 判斷後執行。
   - 相對時間計算（如「上週」）一律在 `server/api/` 端用 JS 精準推算，不信任 GPT 輸出的日期。
5. **查詢結果頁（`pages/query-result.vue`）樣式鎖定**：
   - Header 區與總結區背景永遠透明，禁止加 `background`、`bg-*`、`backdrop-*`。
   - 數據條固定為三層疊層結構（底色 `#e0ccba` → 類別色 → 橘色），區塊 padding 與間距固定 `24px`，明細列表與說明文字統一 `12px`（大金額標題與 SVG 圖表軸線字級維持現有視覺層級），趨勢圖線條必須呼叫 `catColor(類別名稱)`。

---

## 5. 視覺 Token 與設計規則穩定機制
- `tokens.json` 為全專案視覺數值的**唯一事實來源（SSOT）**（舊版盤點檔已封存，嚴禁讀取）。
- **視覺調整 SOP**：任何顏色、字級、圓角、間距的修改，必須**先更新 `tokens.json`**，再更新元件對 CSS 變數的引用，嚴禁在 `.vue` 檔內直接寫死新色碼或字級（`Skills/dev/design-system.md` 明列之例外項目除外）。

---

## 6. 任務收尾與 Skills 滾動進化 SOP
每次完成開發或修改任務後，必須依序執行以下動作：
1. **視覺檢查**：若有修改 `.vue` 或樣式，執行 hardcoded 檢查腳本確認無違規色碼/字級。
2. **文件同步更新**：
   - 在 `docs/CHANGELOG.md` 追加本次變更摘要與修改檔案清單。
   - 若本次開發調整了「系統規則、視覺 Token 規範或 AI 判斷邏輯」，**直接覆蓋更新**對應的 `Skills/` 檔案（不保留 v1/v2 多份檔案），並在該 Skill 檔案最底部的 `## 修訂紀錄` 追加一行日期與變更原因。
3. **回報變更清單**：向使用者條列本次新增與修改的所有檔案路徑以供 Review。
