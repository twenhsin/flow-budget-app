# Skill: ai-prompt-builder

> **版本**：現行版（單一最新狀態，修改直接覆蓋並於底部追加修訂紀錄）
> **用途**：定義呼叫 AI API（`parse-entry.post.ts` 與 `query-expenses.post.ts`）前，如何從 Supabase 撈取使用者真實帳本脈絡並組裝 System Prompt。
> **關聯檔案**：`server/api/parse-entry.post.ts`、`server/api/query-expenses.post.ts`、`components/EditSheet.vue`、`constants/categories.ts`

---

## 一、核心原則（從無狀態轉為動態上下文注入）
AI 在未看過使用者真實帳本前，只會用通用常識盲猜。每次呼叫記帳或查帳 API 前，後端必須先從資料庫撈取該使用者的真實脈絡並注入 System Prompt：
1. **真實類別清單**：同時帶入系統預設類別與該使用者的自訂類別，確保分類與查詢條件嚴格對齊既有標籤。
2. **個人分類修正習慣（Few-Shot 記憶）**：帶入使用者近期手動修改或確認過的「品項 → 類別」對照範例（例如：`貓咪看診 → 寵物`），讓 AI 優先遵從個人習慣。
3. **高頻消費詞彙表（帳本詞庫）**：查帳時帶入該使用者過去 90 天最常出現的消費名稱，讓 AI 看著真實品項名稱比對查詢（例如看到帳本裡有 `池上便當`，就不會盲猜 `定食`）。
4. **訪客模式降級保護**：若為未登入訪客（`user_id` 為 `null`），跳過個人歷史資料庫撈取，改由前端傳入當前 `localStorage` 內的自訂類別與近期紀錄作為上下文；若皆無資料則安全降級為預設類別。

---

## 二、資料撈取與準備清單（Server 端執行）

### 1. 可用類別清單（記帳與查帳皆必帶）
- **資料來源**：系統預設類別（`constants/categories.ts`）合併 `categories` 資料表（`WHERE user_id = current_user ORDER BY sort_order ASC`）。
- **注入格式**：純類別名稱陣列，例如：`["餐飲", "交通", "日用", "娛樂", "寵物", "咖啡", "其他"]`。

### 2. 個人分類修正習慣（記帳解析 `parse-entry.post.ts` 必帶）
- **資料欄位**（`supabase/migrations/003_expense_correction_memory.sql`）：
  | 欄位 | 型別 | 說明 |
  | :--- | :--- | :--- |
  | `ai_category` | `text` | AI 解析當下建議的類別（手動新增為 `null`），可用於計算 AI 分類準確率 |
  | `is_user_corrected` | `boolean`（預設 `false`） | 使用者曾手動把類別改成與 AI 建議不同 |
  | `corrected_at` | `timestamptz` | 最近一次手動修正時間（修正記憶依此排序，而非 `created_at`） |
- **記憶寫入時機（閉環設計）**：`EditSheet.vue` 只負責回傳表單，修正判斷在呼叫端：
  - **存檔前修正**（`pages/record.vue` → `confirmRecord()`）：`category !== aiCategory` 即標記 `is_user_corrected = true`、寫入 `corrected_at`；`ai_category` 一律寫入。
  - **存檔後修正**（`pages/records.vue` → `saveEdit()`）：編輯前後類別不同即標記。只改品項或金額不算；類別改名造成的整批更新不算。
  - `aiCategory` 由 `useRecords.parseTextEntryAI()` 附在紀錄上一路帶到存檔；本地 fallback 解析（非 AI）不帶，故不會被記為修正。
- **撈取規則**（`server/utils/promptBuilder.ts` → `getCorrectionExamples()`）：依 `corrected_at` 由新到舊撈最近 120 筆修正紀錄，**同品項只保留最新一次修正**（品項比對忽略空白與大小寫），並**濾掉類別已不存在的範例**，取前 30 筆。
  > Postgres 中 `SELECT DISTINCT name, category ... ORDER BY created_at` 會報錯（DISTINCT 查詢的 ORDER BY 欄位須在 select 中），且無法做到「同品項取最新」，故於 JS 端去重。
- **補位機制**：修正紀錄 < 10 筆時，撈最近歷史消費的 `name -> category` 補位（最多 20 筆、總數不超過 30，且不與修正品項重複）。補位項目在 Prompt 中標為「參考」，**不參與 Exact Match**。
- **Exact Match 優先攔截**（`findExactCorrection()`）：AI 解析出的品項名稱與修正紀錄**完全相同**時，後端直接套用修正過的類別，不採用 AI 本次判斷；語意相近的情況交給 Prompt 的 Few-Shot 由 AI 判斷。
- **訪客模式**：不撈 DB。前端由 `getGuestExpenses()` 帶入 localStorage 最近 20 筆（`recentRecords`），僅作補位參考；訪客暫無修正記憶（待後續階段改造 `useGuestExpenses.ts` 與登入合併）。

### 3. 高頻消費詞彙表（查詢解析 `query-expenses.post.ts` 必帶）
- **撈取規則**：撈取使用者最近 90 天內出現頻率最高的前 50 個消費名稱與其對應類別，供查帳時做語意比對（`getFrequentItems()`；supabase-js 不支援 GROUP BY，實作為撈 90 天內 `name, category`（上限 3000 筆）後於 JS 端計數，邏輯等同下列 SQL）：
  ```sql
  SELECT name, category, COUNT(*) as freq
  FROM expenses
  WHERE user_id = current_user
    AND created_at >= NOW() - INTERVAL '90 days'
  GROUP BY name, category
  ORDER BY freq DESC
  LIMIT 50;
  ```

### 4. 精簡明細清單（僅在 `query-action-library.md` 觸發「慢車道推理模式」時帶入）
- **撈取規則**：依使用者問句推算的時間範圍（預設本月與上月），撈取精簡欄位以控制 Token 成本（上限 150 筆）：
  ```sql
  SELECT id, name, amount, category, created_at
  FROM expenses
  WHERE user_id = current_user
    AND created_at >= :start_date
    AND created_at <= :end_date
  ORDER BY created_at DESC
  LIMIT 150;
  ```

---

## 三、System Prompt 標準組裝結構

### A. 記帳解析模式（`parse-entry.post.ts`）
```text
[角色與核心原則]
你是 Filo 記帳助理。請將使用者的輸入解析為結構化消費紀錄 JSON。
原則：精準抽取品項名稱、金額、日期與最適合的類別；若使用者未指定日期，預設為今日（{current_date}）。

[可用類別清單]
只能從以下類別中選擇一個（嚴禁自創不存在的類別）：
{available_categories}

[使用者個人分類習慣（最高優先級）]
以下是該使用者過去親自修正或確認過的分類習慣。若本次輸入與下列項目相同或語意高度相關，**必須優先比照歸類**（優先於通用常識）：
{user_correction_examples}
（格式範例：- 「貓咪看診」 → 寵物）

[輸出格式規範]
回傳純 JSON，包含 items 陣列（name, amount, category, date, confidence）。
```
> **現行實作（2026-12-29 起）**：AI 輸出 `{"items": [{"name", "amount_expr", "category"}]}`；API 回傳 `{ expenses: [{ item, amount, category, date }] }`（單筆即長度 1 的陣列），另保留第一筆的 `name`／`amount`／`category` 供舊版前端（PWA 快取）相容。`confidence` 尚未實作；`date` 目前固定為今天（台灣時區），前端寫入仍以伺服器時間為準。AI 回傳不在可用類別清單內的類別時，後端改填「其他」。

### A-1. 算式與多筆輸入（`server/utils/entryMath.ts`）
- **一句話可拆成多筆**：「衣服120舒壓200雞腿80牛奶90」→ 4 筆（有無空格、頓號、換行皆可）；上限 20 筆。
- **金額嚴禁 AI 心算**：AI 只能把該筆的金額或算式**原封不動從輸入抄出**（`amount_expr`，例如 `"45+120+60"`），金額由 `toAmount()` 以安全遞迴下降解析器計算（支援 `+ - * /`、括號、全形與 `× ÷`、千分位逗號；不使用 `eval`；四捨五入為整數，非正數視為無效）。
- **來源驗證**：`amount_expr` 必須出現在原文中（`isGroundedExpression()`）才採用；AI 若自行算出 `225` 或算錯，因原文找不到而被擋下，改用確定性切分 `segmentEntries()` 中同名品項的算式。AI 完全沒回傳品項時，退回確定性切分結果。
- **品項名稱含數字**（如「7-11咖啡」）時確定性切分會失準，因此切分只作為備援與校驗，品項邊界以 AI 為主。
- **每一筆各自套用個人修正記憶**：Few-Shot 範例照常進入 prompt，拆出的每一筆再各自走 `findExactCorrection()`，完全相同的品項直接套用使用者修正過的類別。
- **額度**：一句話無論拆出幾筆，整批解析只扣 1 次額度（首頁、確認頁、紀錄頁三個入口一致）。

### B. 查帳意圖路由模式（`query-expenses.post.ts` 第一階段）
```text
[角色與任務]
你是 Filo 查帳意圖分析器。請根據使用者的真實帳本背景，將問句路由至對應的 Action（詳見 query-action-library 規範）。
當前時間：{current_datetime}（台灣時區，本週一日期為 {this_monday}，上週區間為 {last_week_range}）。

[使用者現有類別]
{available_categories}

[使用者近期常買品項與歸類]
{top_50_items_summary}
（格式範例：池上便當(餐飲)、星巴克(咖啡)、貓咪看診(寵物)）

[判斷規則]
1. 優先對照「使用者現有類別」與「近期常買品項」來決定篩選條件，不要憑空猜測帳本裡不存在的詞彙。
2. 遇到相對時間（如上週、本月），直接引用上方提供的精準計算日期。
3. 行為邊界與輸出格式嚴格遵照 query-action-library 定義。
```

---

## 四、Token 成本與效能控制紅線
1. **歷史修正範例上限 30 筆**：每筆格式精簡為 `品項 → 類別`（約 10–15 字），總計不超過 450 字。
2. **高頻詞彙上限 50 筆**：僅帶 `品項(類別)`，不帶金額與時間戳，總計不超過 600 字。
3. **推理模式明細上限 150 筆**：單行壓縮為 `MM/DD | 品項 | 類別 | $金額`，確保單次推理請求維持在低延遲與低成本範圍內。

---

## 修訂紀錄（Revision Log）
- **2026-12-26**：建立初版 `Skills/product/ai-prompt-builder.md`，確立從 Supabase 動態注入可用類別、手動修正習慣（解決標籤不記憶問題）與高頻消費詞彙的 System Prompt 組裝標準。
- **2026-12-29**：記帳解析支援算式自動計算與單句多筆輸入：新增第三節 A-1（`entryMath.ts` 安全算式、`amount_expr` 原文驗證、確定性切分備援、逐筆套用修正記憶、整批扣 1 次額度）；API 改回傳 `expenses[]` 並保留舊欄位相容。
- **2026-12-28**：查帳路由接入（`buildQueryRouterPrompt()`、`server/utils/queryRouter.ts`）：帶入可用類別＋90 天 Top 50；訪客的 Top 50 由前端傳入的 localStorage 紀錄以 `getGuestFrequentItems()` 計算。路由請求改用 `temperature: 0` 與 JSON mode。
- **2026-12-26**：第一階段實作落地（`server/utils/promptBuilder.ts`、`parse-entry.post.ts` 接入）。新增 `ai_category`／`corrected_at` 欄位定義、兩個修正寫入點、Exact Match 優先攔截與訪客補位規則；修正第二節第 2 點 SQL（DISTINCT＋ORDER BY 在 Postgres 不合法）改為 JS 端「同品項取最新」去重；註明輸出格式第一階段維持單筆。
