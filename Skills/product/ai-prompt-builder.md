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
  - **存檔前修正**（`pages/record.vue` → `confirmRecord()`）：最終類別與建議類別（`aiCategory`，降級解析時為 `suggestedCategory`）不同即標記 `is_user_corrected = true`、寫入 `corrected_at`；`ai_category` 只寫 AI 真正判斷的類別（降級時為 `null`，不污染 AI 準確率）。
  - **存檔後修正**（`pages/records.vue` → `saveEdit()`）：編輯前後類別不同即標記。只改品項或金額不算；類別改名造成的整批更新不算。
  - `aiCategory`／`suggestedCategory` 由 `useRecords.parseTextEntryAI()` 附在紀錄上一路帶到存檔。AI 不可用時的規則解析也帶 `suggestedCategory`，使用者在確認頁改類別同樣記為修正（以前不記，導致 AI 掛掉期間的修正全部遺失）。
- **撈取規則**（`server/utils/promptBuilder.ts` → `getCorrectionExamples()`）：依 `corrected_at` 由新到舊撈最近 120 筆修正紀錄，**同品項只保留最新一次修正**（品項比對忽略空白與大小寫），並**濾掉類別已不存在的範例**，取前 30 筆。
  > Postgres 中 `SELECT DISTINCT name, category ... ORDER BY created_at` 會報錯（DISTINCT 查詢的 ORDER BY 欄位須在 select 中），且無法做到「同品項取最新」，故於 JS 端去重。
- **補位機制**：修正紀錄 < 10 筆時，撈最近歷史消費的 `name -> category` 補位（最多 20 筆、總數不超過 30，且不與修正品項重複）。補位項目在 Prompt 中標為「參考」，**不參與 Exact Match**。
- **Exact Match 優先攔截**（`findExactCorrection()`）：以**清洗後**的品項名稱（剝掉自訂欄位值，見第 5 點）比對修正紀錄，**完全相同**時後端直接套用修正過的類別，不採用 AI 本次判斷；語意相近的情況交給 Prompt 的 Few-Shot 由 AI 判斷。
- **記憶名稱正規化**（`normalizeMemoryNames()`）：修正紀錄與補位歷史的品項名稱，也剝掉頭尾連寫的單選選項（含簡稱）再比對與放進 prompt。欄位上線前或清洗不完整時存下的「沙士街口 → 飲料」可命中這次的「沙士」。
- **AI 不可用時的降級**（`parse-entry.post.ts`）：GPT 回應失敗（額度用完 429、逾時、回應壞掉）時不回錯誤，改用確定性切分 `segmentEntries()` 產生品項。類別依序取修正記憶 → 歷史同名品項 → 關鍵字分類 `guessCategoryByKeyword()`（使用者自建類別名稱優先）。回傳 `degraded: true`；前端顯示「AI 暫時無法使用，已用基本規則解析，請確認類別」，**且不扣額度**。Vercel log 只記錄錯誤類型（例如 `GPT 429 insufficient_quota`）。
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

### 5. 使用者自訂欄位（動態欄位系統，記帳與查帳皆帶）
- **資料表**（`supabase/migrations/004_custom_fields.sql`）：`user_custom_fields`（`name` 1–10 字（DB 約束；應用層上限 6 字，見護欄第 2 點）、`field_type` 為 `text`／`select`、`options` jsonb、`is_visible`、`sort_order`），同名（忽略大小寫與前後空白）唯一、每人最多 3 個（trigger `enforce_custom_field_limit` 保險）、RLS 限本人。消費值存在 `expenses.custom_data`（jsonb，預設 `{}`）。
- **四條決策**：
  - **A｜key 一律是欄位 id**：`custom_data = { "<欄位 id>": "值" }`，改名不影響舊資料。
  - **B｜「列表顯示」只控制紀錄列表是否顯示該欄位**（列表只顯示單選欄位，文字欄位一律只在編輯面板）：關閉後 AI 記帳萃取、確認頁與編輯面板、查帳路由與推理**照常使用**；只有「刪除」才停用欄位。
  - **C｜刪除欄位不刪舊值**：`custom_data` 舊值留在資料庫，畫面與 AI 一律以現存欄位過濾（`liveCustomData()`）；編輯紀錄存檔時，已刪除欄位的舊值原樣保留。
  - **D｜紀錄、查詢兩個 Tab 都認得建欄位指令**：提案、確認卡片、護欄攔截都不扣額度。
- **撈取**（`server/utils/customFields.ts` → `getCustomFields()`）：登入者從 DB 依 `sort_order` 撈；訪客的欄位定義存在 localStorage `guest_custom_fields`，由前端在 `parse-entry`／`query-expenses`／`field-command` 請求帶入 `customFields`，server 以 `sanitizeFields()` 清理（最多 3 個、格式不符丟棄）。訪客暫不做登入合併。
- **領域護欄**（`constants/customFields.ts` → `checkFieldDraft()`，確定性、不經 AI；建立前、確認卡片編輯後、欄位設定改名時、server 回傳前都會跑）：
  1. 名稱或任一選項含收入／資產詞（收入、薪水、存款、餘額、資產、退款…）→ 攔截並回覆固定訊息：「Filo 專注於消費支出追蹤，暫不支援收入或資產類欄位；建議可新增「支付方式」、「消費地點」或「備註」等消費屬性欄位。」不建立、不扣額度。
  2. 名稱 1–6 字（`FIELD_NAME_MAX`，紀錄列表與筆記氣泡在 375px 不換行）；金額／品項／類別／日期等內建欄位 → 提示已內建。
  3. 名稱重複、已達 3 個 → 提示。
  4. 單選選項每個最多 10 字、**最多 8 個**、去重；單選沒有選項時改為文字欄位（前端編輯器則直接提示至少 1 個選項）。
- **建欄位指令**（`detectFieldCommand()` → `/api/field-command`）：新增類動詞須在「欄位」前 12 字內且不跨標點，含刪除／隱藏或查詢語氣（多少、哪些、查、看…）的句子不算。原文含收入詞時在呼叫 AI 前就攔截；否則 GPT 萃取 `{name, field_type, options}`（失敗時以確定性 `extractFieldDraft()` 備援，選項以頓號、逗號、斜線、和／跟／或切分，不以空白切分，保留「Line Pay」「Apple Pay」），再跑護欄。API 只回提案或攔截訊息，**不寫入資料庫**；使用者在「新增欄位」確認頁按 ✓ 才由前端建立。
- **首頁模糊意圖**（`detectFieldIntent()`，只在首頁「紀錄」Tab）：沒有數字、不含「欄位」，整句是「（請／幫我／我想／我要）新增／增加／建立／加入／設定＋2–6 字屬性詞」（例：「增加消費地點」）→ 不送 AI、不扣額度，跳出提問「您是想新增「消費地點」自訂欄位，還是要記錄一筆消費呢？」：
  - 「前往新增欄位」：以屬性詞直接產生文字欄位提案（不呼叫 AI），經 `checkFieldDraft()` 護欄後進「新增欄位」確認頁，可再改類型與選項。
  - 「重新輸入消費」：把原句放回輸入框讓使用者補金額。
  - 屬性詞是收入類時不提問，照一般記帳流程。欄位的主要管理入口仍是紀錄頁的「欄位設定」。
- **記帳注入**（`buildParsePrompt()` 的 `[使用者自訂欄位]` 段落，含列表隱藏的欄位）：AI 在每筆輸出 `custom: { 欄位名稱: 值 }`，server `extractCustomData()` 轉為 id key 並驗證：單選值優先對齊選項（忽略大小寫與空白、接受簡稱），選項外的值必須出現在使用者原文才保留，且不可是其他單選欄位的選項、品項名稱或數字；文字值必須出現在使用者原文（防止編造備註）；去掉 AI 抄進來的欄位名稱前綴。prompt 中單選欄位標示為「常用選項」，並規定同一個詞只填一個欄位。
  - **單選簡稱對齊**（`matchOption()`／`optionKeys()`，前後端共用）：忽略大小寫與空白；選項去掉「支付／付款」字尾（剩 2 字以上）也算；另有同義群組（信用卡↔刷卡、現金↔付現、街口↔街口支付、LinePay↔Line Pay、ApplePay↔Apple Pay…）。「街口」→「街口支付」、「信用卡」→「刷卡」。查帳路由也用同一套比對。
  - **品項頭尾連寫選項**（`findOptionAtEdge()`／`fillOptionsFromName()`）：AI 沒填欄位、但品項寫成「沙士街口」「街口沙士」時，由程式補上欄位值並剝離。只看頭尾，剝離後至少留 2 字（「現金卡」不拆）。
  - **地點類欄位**：欄位名稱跟地點、店家、通路有關時，「在／於／去／到＋店名或網站」就算有提到（「在momo購買掃地機器人11112」→ 消費地點「momo」）。
  - **品項清洗**（`stripFieldText()`）：去掉本筆萃取到的欄位值與欄位名稱，**連同緊接在前的介系詞**（在／於／去／到）一起移除；本筆有萃取到欄位值時，再清掉句首的購買動詞（購買／購入／買了；單獨的「買」只在剩下 3 字以上時移除，保留「買菜」）。例：「在momo購買掃地機器人」→「掃地機器人」、「午餐刷卡」→「午餐」；「到府清潔」不受影響（介系詞後面不是欄位值）。
- **查帳注入**：見 `Skills/product/query-action-library.md` 第三節第 5 點。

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
- **相對日期由程式換算**（`constants/entryDate.ts`，前後端共用）：時間詞「今天／今日（0）、昨天／昨日（1）、前天／前日（2）、大前天（3）」有無空格皆可（「昨日咖啡100」）。
  - `entryDateOffsets()`：時間詞套用到它後面的品項，直到下一個時間詞；句尾時間詞（「咖啡100 昨天」）套用到前面；沒有時間詞為今天（台灣時區）。
  - `stripDateWords()`：品項頭尾的時間詞剝離，品項中間的不動；AI 不可用的降級解析同樣適用。prompt 另註明時間詞不是品項名稱。
  - 回傳每筆的 `date`（YYYY-MM-DD）；前端存檔時非今天的日期換成 `created_at`（時分秒沿用現在）。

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
4. **自訂欄位最多 3 個**：每個單選欄位最多 8 個選項；推理明細只附有值的現存欄位（`| 備註:請同事`），值最多 50 字。

---

## 修訂紀錄（Revision Log）
- **2026-12-31**：固定支出對話建立：`parse-entry` 先以 `detectRecurringIntent()` 判斷週期，每月語句去掉週期與扣款日後照常解析並回傳 `recurring` 提案，不支援的週期不呼叫 AI 直接回覆；記帳 prompt 的單選自由值規則補支付方式範例（「轉帳」），記帳 Eval 37/37。
- **2026-12-30**：單選欄位改為「常用選項＋自由輸入」：記帳 prompt 改寫單選規則（選項外原文照抄、嚴禁編造、同一詞只填一欄），`extractCustomData()` 新增自由值護欄；記帳 Eval 的消費地點改為單選並新增 3 題（32/32）。
- **2026-12-30**：第二節第 5 點決策 B 改為「列表顯示只控制紀錄列表」，紀錄列表只顯示單選欄位（文字欄位只在編輯面板）。
- **2026-12-30**：第三節 A-1 新增相對日期換算（今天／昨天／前天／大前天，含無空格寫法）與品項時間詞剝離，記帳 prompt 補一條規則；記帳 Eval 新增 6 題（29/29 連續兩輪）。
- **2026-12-26**：建立初版 `Skills/product/ai-prompt-builder.md`，確立從 Supabase 動態注入可用類別、手動修正習慣（解決標籤不記憶問題）與高頻消費詞彙的 System Prompt 組裝標準。
- **2026-12-29**：記帳解析支援算式自動計算與單句多筆輸入：新增第三節 A-1（`entryMath.ts` 安全算式、`amount_expr` 原文驗證、確定性切分備援、逐筆套用修正記憶、整批扣 1 次額度）；API 改回傳 `expenses[]` 並保留舊欄位相容。
- **2026-12-28**：查帳路由接入（`buildQueryRouterPrompt()`、`server/utils/queryRouter.ts`）：帶入可用類別＋90 天 Top 50；訪客的 Top 50 由前端傳入的 localStorage 紀錄以 `getGuestFrequentItems()` 計算。路由請求改用 `temperature: 0` 與 JSON mode。
- **2026-12-30**：修正記憶與 AI 降級：Exact Match 改以清洗後品項比對、記憶名稱正規化；單選簡稱對齊與品項頭尾連寫選項剝離；AI 失敗時降級為確定性解析（不扣額度、前端提示）；確認頁對降級解析的類別修正也寫入記憶，`ai_category` 只存 AI 判斷。起因：OpenAI 額度用完時前端靜默改用本地規則，「沙士」被分到「其他」且完全不讀修正記憶。
- **2026-12-29**：Phase 2 驗收修正：欄位名稱上限改為 6 字；新增首頁模糊意圖提問（`detectFieldIntent()`）；`stripFieldText()` 連同介系詞移除欄位值並清句首購買動詞；記帳 prompt 補地點類欄位規則（記帳 Eval 新增 5 題，20/20 連續兩輪）。
- **2026-12-29**：Phase 2 動態欄位系統：第二節新增第 5 點（資料表、決策 A–D、訪客 localStorage、領域護欄與固定攔截訊息、建欄位指令偵測與萃取、記帳 `custom` 萃取與原文驗證）；第四節新增欄位數量上限。單選選項上限由 10 調整為 8（Kelly 規格）。
- **2026-12-26**：第一階段實作落地（`server/utils/promptBuilder.ts`、`parse-entry.post.ts` 接入）。新增 `ai_category`／`corrected_at` 欄位定義、兩個修正寫入點、Exact Match 優先攔截與訪客補位規則；修正第二節第 2 點 SQL（DISTINCT＋ORDER BY 在 Postgres 不合法）改為 JS 端「同品項取最新」去重；註明輸出格式第一階段維持單筆。
