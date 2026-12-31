# Filo 開發進度紀錄

## 2026-12-31

### 固定支出 Phase 2：對話建立、輸入框輪播統一、錯誤提示框寬度
- **錯誤提示框超出主畫面**：首頁、確認頁、紀錄頁的紅色提示框原本 `max-width: calc(100% - 48px)`，但 fixed 定位以視窗為準，桌機上會超出 430px 主容器 → 改為 `min(calc(100vw - 48px), 382px)` 並允許換行
- **對話建立固定支出**：
  - `constants/recurring.ts` 新增 `detectRecurringIntent()`：每月、每個月、月繳…＋扣款日（阿拉伯／中文數字）；每年、每週、每天、每季、每兩個月等回傳 unsupported（「每日C」例外）
  - `parse-entry`：每月語句去掉週期與扣款日後照常解析，回傳 `recurring: { status: 'proposal', day_of_month, day_missing }`；不支援的週期不呼叫 AI，回傳 `rejected` 與固定訊息
  - `useRecords` 新增 `parseInput()`，首頁、確認頁、紀錄頁三個輸入入口共用；API 失敗時本機備援同樣認得週期語句
  - 確認頁新增 `mode=recurring` 確認卡片：品項、金額、類別、欄位值、可直接調整的扣款日；缺扣款日時預設今天並標示「請確認扣款日」；按 ✓ 才建立，套用 Phase 1 的首月與立即入帳規則，完成後回到原頁並提示
  - 表單抽成 `components/RecurringEditor.vue`，管理彈窗與確認卡片共用
  - 額度：固定支出提案比照記帳扣 1 次（解析有呼叫 AI）；不支援的週期不扣
- **輪播提示統一**：新增 `composables/useHintRotation.ts`，首頁與紀錄頁底部輸入框共用；紀錄 Tab 清單新增「試試固定支出：每月 5 號 Netflix 390」
- **記帳 prompt**：單選自由值規則補支付方式範例（「房租 15000 轉帳」→ 支付方式「轉帳」）。實測原本一般記帳也會漏掉選項外的支付方式
- **工作區修復**：`scripts/eval/harness/stub-supabase.mjs` 被改名成 ` .mjs`（內容相同），測試工具找不到檔案 → 改回原名
- **測試**：
  - `recurring.test` 新增 4 項，共 17/17（每月語句與中文數字、缺扣款日、不支援的週期、一般記帳不受影響）
  - `parse-entry.test` 新增 4 項，共 24/24（Netflix 提案且 AI 只看到去掉週期的句子、worldgym 缺日與降級、每年直接攔截不呼叫 AI、一般記帳不帶 recurring）
  - `custom-fields.test` 34/34（輪播清單多 1 句）；`query-fields.test` 19/19、`query-reasoning.test` 26/26、等價比對 0 不一致
  - `parse-entry.eval` 新增 5 題（每月 5 號 Netflix、每個月 1 號房租轉帳、每月 worldgym、每年 google drive、午餐悠遊卡），真實 GPT 37/37 連續兩輪
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

## 2026-12-30

### 固定支出 Phase 1：資料表、紀錄頁管理、自動入帳
- **⚠️ 需手動執行 migration**：`supabase/migrations/005_recurring_expenses.sql`（Supabase SQL Editor）。未執行前讀取規則會失敗並視為沒有規則，其他功能不受影響
- **資料表**：
  - 新增 `recurring_expenses`：品項、金額、類別、每月扣款日 1～31、`custom_data`、`is_active`、`last_triggered_month`（YYYY-MM）、RLS 限本人
  - `expenses` 新增 `recurring_id`（刪除規則時清空）與 `recurring_month`（↻ 標記依據，刪除規則後仍保留）
  - 唯一索引 `(recurring_id, recurring_month)`：同一規則同月最多一筆，多裝置同時開啟也不會重複
- **規則邏輯**（新增 `constants/recurring.ts`，純函式）：
  - `chargeDate()` 扣款日超過當月天數時對齊月底
  - `skipMonthIfPast()` 新建、恢復啟用、修改扣款日時，本月扣款日已過（不含今天）就本月不補扣
  - `dueCharges()` 只看本月；`runRecurringCharges()` 先寫紀錄、再更新 `last_triggered_month`，紀錄已存在視為已入帳並補更新
  - 只處理本月：長時間沒開 App，之前漏掉的月份不補記
- **自動入帳**（新增 `composables/useRecurringExpenses.ts`、`plugins/recurring.client.ts`）：
  - App 啟動（登入狀態還原後）與進入紀錄頁時執行，同一帳號同一天只跑一次，同時觸發只跑一次
  - 消費日期為該月扣款日上午 9 點，帶入品項、金額、類別與現存欄位的預設值
  - 紀錄頁有新入帳時重新載入並提示「已自動記錄 N 筆固定支出」
- **紀錄頁**：總金額右側新增「固定支出 (N)」按鈕，開啟 `RecurringExpensesModal.vue`（新增、編輯、刪除、啟用／暫停）；建立時扣款日就是今天會立即入帳
- **↻ 標記**：`recordSubtitle()` 新增第 4 個參數，紀錄頁與查詢結果頁的自動入帳紀錄第二行最後加「↻」
- **查帳資料來源**：`dbRowSource()` 改為 `select('*')` 再挑欄位回傳（新欄位未建立時查詢不會失敗，也不把 `user_id` 等送到前端）
- **範圍**：僅登入用戶；訪客開啟彈窗會看到「登入後即可設定固定支出」
- **測試**：新增 `scripts/eval/recurring.test.mjs` 13/13（31 號遇 2 月／4 月／閏年、同月重複執行、兩台裝置同時執行、更新失敗重試、寫入失敗不標記、新建已過扣款日不補扣、扣款日當天立即入帳、暫停、恢復、入帳內容、規則驗證、↻ 標記）；`custom-fields.test` 34/34、`query-fields.test` 19/19、`parse-entry.test` 20/20、`query-reasoning.test` 26/26、等價比對 0 不一致
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 查詢結果頁明細顯示欄位值、複合條件取交集
- **查詢結果頁**（`query-result.vue`）：原本明細第二行只印類別，也沒載入欄位定義。現在載入該帳號欄位，6 個明細版型的第二行都改用與紀錄頁共用的 `recordSubtitle()`（`constants/customFields.ts`）：類別 · 列表顯示中的單選欄位值；`.item-cat` 單行截斷，右側日期與金額不動
- **複合條件**（`queryRouter.ts` `routerToPlan()`、`queryExecutor.ts` 新增 `all` 篩選）：
  - 修正前「本月超商咖啡消費」會拆成「超商」「咖啡」兩組各自加總
  - 屬性條件（自訂欄位、場所集合）與主體條件（品項、類別）取交集：超商咖啡＝咖啡 ∩ 超商、街口全家＝街口支付 ∩ 全家
  - 多個主體條件（咖啡和餐飲各花多少）維持分組，每組各自套用屬性條件；推理模式送給 AI 的明細也只含交集內的紀錄
- **文件**：`capability-driven-schema.md` 第五章註明紀錄頁與查詢結果頁共用同一套外顯規則；`query-action-library.md`、`design-system.md` 同步
- **測試**：
  - `query-fields.test` 新增 5 項，共 19/19（超商咖啡、街口全家、分組不受影響、推理交集、共用第二行）
  - `query-router.eval` 新增 2 題（34/34）、`query-reasoning.eval` 新增 2 題端到端加總（17/17）
  - 測試帳本調整：池上便當（e13）地點改為全家，新增捷運（e03）在萊爾富，相關預期金額同步更新
  - `custom-fields.test` 34/34、`parse-entry.test` 20/20、`query-reasoning.test` 26/26、等價比對 0 不一致
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 查帳支援欄位自由值、多值聯集與「超商」集合
- **自由值**（`queryRouter.ts` `normalizeRouterOutput()` 新增 `question` 參數）：單選欄位的查詢值命中選項或簡稱時用選項原文，否則只要該詞出現在問句就保留（「全家本月我消費多少」）；問句沒有的詞丟棄
- **保險**：AI 把「全家」當成品項關鍵字時，關鍵字篩選附上現存單選欄位，欄位值相同也算命中
- **多值聯集**：同欄位條件合併為 `values`（「本月信用卡與悠遊卡消費多少」→ 刷卡、悠遊卡），加總符合任一值的消費，不拆分組；prompt 教 AI 用 `values` 陣列
- **場所集合**（新增 `applyPlaceGroups()`、`PLACE_GROUPS`）：「超商／便利商店／便利店」展開為 7-11、7-ELEVEN、統一超商、全家、萊爾富、OK、OK超商等，比對品項名稱與地點類欄位；英數成員整詞比對；「扣掉超商」可排除
- **執行器**（`queryExecutor.ts` `matchesFilter()`）：單選改為與任一值比對（忽略大小寫、接受簡稱）；新增 `set` 篩選與 `containsTerm()`
- **共用**：`isLocationField()` 移到 `constants/customFields.ts`，首頁輪播與查帳共用
- **測試**：
  - `query-fields.test` 新增 5 項，共 14/14（街口、全家兩種路由、信用卡與悠遊卡兩種寫法、超商三種路由與整詞比對、扣掉超商）；1 項舊測試改為同欄位合併的新規格
  - `query-router.eval` 新增 4 題（32/32）、`query-reasoning.eval` 新增 4 題端到端加總＋1 題集合範圍內推理（15/15），真實 GPT 各連續兩輪
  - `custom-fields.test` 34/34、`parse-entry.test` 20/20、`query-reasoning.test` 26/26、等價比對 0 不一致
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 單選欄位改為「常用選項＋自由輸入」、列表顯示問題排查
- **「咖啡45街口」編輯面板有值、列表只顯示「飲料」的排查**：
  - 列表與編輯面板讀同一筆 `custom_data`、同一份欄位定義；兩者唯一差別是列表多檢查「列表顯示」（`is_visible`）。編輯面板能高亮「街口」代表值與欄位 id 都正確，列表沒顯示只可能是該欄位的 `is_visible` 為 false
  - 找到一個會造成誤判的程式問題：欄位設定的「列表顯示」開關儲存失敗時，畫面仍停在使用者撥到的位置，看起來是開啟、資料其實是隱藏 → 失敗時撥回實際狀態
  - 編輯面板在列表隱藏的欄位名稱後加「列表隱藏」標籤，之後能一眼看出原因
  - 新增測試：「咖啡50街口全家」解析後，列表顯示為「飲料 · 街口支付 · 全家」
- **單選＝常用選項＋自由輸入**（`server/utils/customFields.ts` `extractCustomData()`）：
  - 命中選項或簡稱時存選項原文；選項外的值必須原封不動出現在原文才保留（「咖啡50街口全家」→ 消費地點「全家」）
  - 自由值護欄：是其他單選欄位的選項（「街口」不可當地點）、等於品項名稱、只是數字時丟棄
  - 記帳 prompt：單選欄位改標「常用選項」，新增「選項外原文照抄、嚴禁編造」「同一個詞只填一個欄位」
- **編輯面板**：單選欄位的選項膠囊下方新增「其他（可自由輸入）…」輸入框；欄位設定的單選說明改為「常用選項：…（可自由輸入）」
- **尚未支援**：查帳篩選仍只認選項（含簡稱），「這個月在全家花多少」這類自由值查詢是後續項目
- **測試**：
  - `custom-fields.test` 新增 2 項（自由值護欄、「咖啡50街口全家」），3 項舊測試改為新規則（原文寫了「悠遊卡」→ 保留），共 34/34
  - `parse-entry.eval` 的消費地點改為單選（選項 momo、蝦皮、菜市場），新增 3 題（咖啡45街口、咖啡50街口全家、便當 120 在菜市場），真實 GPT 32/32 連續兩輪
  - `parse-entry.test` 20/20、`query-fields` 9/9、`query-reasoning.test` 26/26、等價比對 0 不一致
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 紀錄列表只顯示單選欄位、移除筆記槽位
- **「輸入街口後列表沒顯示」的可能原因**（程式面可確認的三個，無法讀取線上資料逐筆核對）：
  - 簡稱對齊（街口→街口支付）在 `0a132c5` 才加入，之前「街口」對不到選項「街口支付」就被丟棄，舊紀錄沒有值
  - OpenAI 額度用完期間走前端本地解析，完全不萃取欄位
  - `useCustomFields` 只記「載入過」不記「替誰載入」：登入狀態還原前先載到訪客欄位（空的），之後不會重載，列表就沒有欄位定義可顯示 → 改為依帳號快取，紀錄頁在帳號變動時重新載入紀錄與欄位
- **列表規則**（`constants/customFields.ts` 新增 `listFieldValues()`，取代 `splitFieldDisplay()`／`isNoteField()`）：
  - 只顯示 `select` 且「列表顯示」開啟的欄位，依欄位順序以 ` · ` 接在類別後，單值超過 10 字截斷
  - 所有 `text` 欄位（備註、說明、備忘錄、地點…）不在列表顯示，只在編輯面板
- **`records.vue`**：移除 StickyNote 槽位、筆記氣泡與相關樣式，金額緊接編輯鈕；`tokens.json` 移除 `component.record-row.info-slot-width`／`info-slot-gap`，`main.css` 移除對應變數
- **文案**：欄位設定提示改為「關閉「列表顯示」只會在紀錄列表隱藏這個欄位…文字欄位（如備註）只在編輯面板顯示」
- **首頁輪播**：文字欄位的示範句改為「試試：午餐 150 客戶聚餐」（地點類維持「試試：咖啡 85 便利商店」）
- **文件**：`capability-driven-schema.md` 第五章、`design-system.md` 第三節第 4 點、`ai-prompt-builder.md` 決策 B 改寫
- **測試**：`custom-fields.test` 改寫列表顯示測試並新增「街口 → 飲料 · 街口支付」，共 32/32；`parse-entry.test` 20/20、`query-fields` 9/9、`query-reasoning.test` 26/26、等價比對 0 不一致；`parse-entry.eval` 29/29
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 時間詞日期解析、編輯日期、首頁輪播提示
- **相對日期**（新增 `constants/entryDate.ts`，前後端共用）：
  - 原本記帳一律存成今天；現在「今天／今日、昨天／昨日、前天／前日、大前天」有無空格都換算日期，時間詞從品項剝離（「昨日咖啡100」→ 咖啡，昨天）
  - 一句多筆時，時間詞管到下一個時間詞為止（「昨天咖啡100 今天午餐120」）；AI 不可用的降級解析與前端本地備援同樣適用
  - `parse-entry.post.ts` 回傳每筆 `date`；`promptBuilder.ts` 記帳 prompt 補「時間詞不是品項」
- **確認頁**（`record.vue`、`RecordTable.vue`）：非今天的日期顯示在資訊區（例：`2026-12-29（昨天）`），多筆日期不同時逐筆標示，點擊開啟編輯面板修改；存檔時換成該天的 `created_at`
- **編輯面板**（`EditSheet.vue`）：新增「消費日期」選擇器，預設帶入原日期、不可選未來；紀錄頁存檔後更新 `created_at`（時分秒沿用原本），列表分組與統計重新載入
- **紀錄頁**（`records.vue`）：
  - 日期分組改用本地日期：原本直接切 UTC 字串，清晨 8 點前的消費會被分到前一天
  - 月份查詢邊界改用本地月初
  - 直接記帳補記到其他日期時，提示「已記錄到 2026-12-29（昨天）」
  - 訪客編輯同樣更新日期（`updateGuestExpense` 接受 `created_at`）
- **首頁輪播提示**（`index.vue`、新增 `constants/inputHints.ts`）：
  - 紀錄 Tab：4 句固定句、每個自訂欄位 1 句示範、欄位未滿 3 個時加 1 句引導（建議使用者還沒有的欄位）
  - 查詢 Tab：2 句固定句，有單選欄位時加 1 句（帶首個選項）
  - 每 3.5 秒淡入淡出（`--duration-slow`）；聚焦、已有文字、組字中、查詢中停止；切換 Tab 或增刪欄位即時更新
- **測試**：
  - `parse-entry.test` 新增 6 項，共 20/20：時間詞剝離、日期偏移（無空格、大前天、多筆、句尾）、日期顯示與 `created_at`、「昨日咖啡100」、「前天晚餐 250」（含降級）、多筆
  - `custom-fields.test` 新增輪播提示 1 項，共 31/31；`query-fields` 9/9、`query-reasoning.test` 26/26、等價比對 0 不一致
  - `parse-entry.eval` 每筆加驗日期與時間詞殘留，新增 6 題（昨日咖啡100、前天晚餐 250、大前天 計程車 300、今日早餐60、昨天咖啡100 今天午餐120、昨天晚餐吃火鍋 680），真實 GPT 29/29 連續兩輪
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤

### 修正記憶不命中、支付簡稱連寫、IME Enter 誤送出
- **根因（「沙士 49」修正成飲料後仍是「其他」）**：
  - OpenAI 帳戶額度已用完（`429 insufficient_quota`），`parse-entry` 回 502
  - 前端 `parseTextEntryAI()` 靜默改用本地 `parseTextEntry()`：關鍵字表沒有「沙士」所以判成「其他」，品項不清洗，且修正記憶只在 server 端，完全沒被讀取
  - 本地解析的紀錄不帶 `aiCategory`，在確認頁改類別也不會記成修正
  - 次要問題：AI 正常時，「沙士街口」若沒被清成「沙士」，修正記憶的 key 就是「沙士街口」，下次輸入「沙士」比對不到
- **server（`parse-entry.post.ts`）**：
  - GPT 失敗時改走確定性降級：切分 → 修正記憶 → 歷史同名 → 關鍵字分類，回傳 `degraded: true`
  - GPT 呼叫抽成 `callGpt()`，log 只記錄錯誤類型
  - Exact Match 改以清洗後品項比對；修正與歷史記憶經 `normalizeMemoryNames()` 正規化後才比對、放進 prompt
- **單選簡稱與連寫**（`constants/customFields.ts`、`server/utils/customFields.ts`）：
  - `matchOption()`：街口↔街口支付、信用卡↔刷卡、LinePay↔Line Pay 等
  - `findOptionAtEdge()`／`fillOptionsFromName()`：「沙士街口49」「可樂街口49」→ 沙士／可樂＋街口支付
  - `stripFieldText()` 剝離時認得簡稱；`queryRouter` 也改用 `matchOption()`
- **新增 `guessCategoryByKeyword()`**（`server/utils/entryMath.ts`）：降級用的關鍵字分類，使用者自建類別名稱優先；前端 `guessCategory()` 補上沙士、可樂、汽水等飲料詞
- **前端**：
  - `useRecords` 新增 `parseDegraded`：降級解析不扣額度；確認頁與紀錄頁顯示「AI 暫時無法使用，已用基本規則解析，請確認類別（本次不扣額度）」
  - `record.vue` 修正判斷改用 `aiCategory ?? suggestedCategory`，`ai_category` 只寫 AI 判斷
  - 紀錄頁錯誤提示框改為可換行
- **IME**：
  - 新增 `utils/keyboard.ts` `isComposingEnter()`（`isComposing || keyCode === 229`）
  - 已套用：首頁、查詢結果頁、確認頁、紀錄頁輸入列，`CustomFieldEditor` 新增選項，`EditSheet` 新增類別
  - 登入頁表單送出未處理：Email／密碼不使用中文輸入
- **測試**：
  - 確定性測試 `custom-fields.test` 新增 8 項，共 30/30，涵蓋：簡稱對齊、頭尾連寫、記憶正規化、沙士記憶命中、429 降級、關鍵字分類、IME
  - 兩項舊測試原本假設「信用卡」不會對齊「刷卡」，依新規格改用「悠遊卡」當對不到的例子
  - `query-fields` 9/9、`parse-entry.test` 14/14、`query-reasoning.test` 26/26、等價比對 0 不一致
  - `mock-db.mjs` 新增 `mockOpenAI.error()`，用來模擬 API 錯誤
  - `parse-entry.eval` 新增 3 題（沙士街口、可樂街口、牛肉麵LinePay），**真實 GPT 尚未執行（OpenAI 額度用完）**。在降級模式下跑全部 23 題：13 題通過，新增的 3 題都通過；失敗的 10 題需要 AI 萃取文字欄位
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤
- **已完成（2026-12-30）**：OpenAI 加值後重跑四套真實 GPT Eval，共 72/72 通過：`parse-entry.eval` 23/23（連續兩輪，含沙士街口49、可樂街口49、牛肉麵LinePay180）、`query-router.eval` 28/28、`query-reasoning.eval` 10/10、`field-command.eval` 11/11

## 2026-12-29

### 上線前收尾
- **安全**：刪除 `server/api/analyze-receipt.post.ts` 中 3 行會把 OpenAI 金鑰前 10 碼印到 Vercel log 的程式碼。其他 server 程式已確認不會印出金鑰
- **檢查「支付方式沒有接在類別同行」**：
  - `splitFieldDisplay()` 的規則已確認：只要不是備註類（名稱含備註、筆記、說明、心得的文字欄位），且列表顯示開啟，不論名稱或類型（單選、文字）都接在類別同行
  - 能重現這個現象的唯一情況：使用者沒有建立「支付方式」欄位，AI 把「信用卡」填進備註
  - 新增回歸測試，`custom-fields.test` 共 22/22
- `npm run build` 通過；寫死值掃描違規數不變

### Phase 2 驗收修正（Kelly 手機實測 4 點）
- **1. 筆記圖示與等距對齊**（`pages/records.vue`）：
  - 圓圈 Info 圖示改成 Lucide `StickyNote`（20px，線寬與編輯圖示一致）
  - 右側三欄改包在 `.row-trail` 裡，不用 gap；筆記槽位左側留 12px（＝編輯鈕內距 (44−20)/2），圖示左右留白都是 18px
  - 沒有備註時，槽位仍保留同寬透明占位，金額照樣對齊
  - 新增 token `component.record-row.info-slot-gap`，`main.css` 新增 `--record-info-gap`
- **2. 列表顯示短屬性＋字數限制**：
  - 新增 `splitFieldDisplay()`（`constants/customFields.ts`）：單選與一般文字欄位印在類別同行，例如「3C產品 · 信用卡 · momo」
  - 每個值超過 10 字就截斷，完整內容放進筆記氣泡
  - 名稱含備註、筆記、說明、心得這類的文字欄位，只收在筆記圖示裡
  - `.row-cat` 改為不換行、超出顯示省略號
  - **欄位名稱上限由 10 字改為 6 字**（`FIELD_NAME_MAX`）；DB 約束仍是 10，不需要 migration
  - 確認頁 `RecordTable.vue` 的欄位值也一樣超過 10 字截斷
- **3. 首頁模糊意圖提問**（`pages/index.vue`）：
  - 新增 `detectFieldIntent()`：紀錄 Tab 輸入沒有數字的「新增／增加／建立＋屬性詞」（例如「增加消費地點」），會跳出提問框：「您是想新增「消費地點」自訂欄位，還是要記錄一筆消費呢？」
  - 「前往新增欄位」：直接用屬性詞產生文字欄位提案（不呼叫 AI、經過護欄），進入「新增欄位」確認頁
  - 「重新輸入消費」：把原句放回輸入框
  - 整個流程不送 AI、不扣額度；屬性詞是收入類時不跳提問框
- **4. 品項殘留字詞清洗**：
  - `stripFieldText()`（`server/utils/customFields.ts`）移除欄位值時，連同緊接在前的「在／於／去／到」一起移除
  - 有萃取到欄位值時，再清掉句首的「購買／購入／買了」；單獨的「買」要剩下 3 字以上才移除，保留「買菜」
  - 「到府清潔」這類介系詞後面不是欄位值的品項，不受影響
  - `buildParsePrompt()` 補上地點類欄位規則：「在／於／去／到＋店名」就算有提到消費地點
  - 原本 GPT 不會從「在momo購買…」抽出 momo，兩輪都失敗，補規則後通過
- **測試**：
  - `custom-fields.test` 新增 4 項（名稱上限、模糊意圖、列表分流、品項清洗），共 21/21
  - `parse-entry.eval` 新增「消費地點」欄位與 5 題：
    - 「在momo購買掃地機器人11112」
    - 3 題換句話說的地點寫法，確認不是只背 prompt 範例
    - 對照組「到府清潔」
  - 新增題目要求品項完全相等，連續兩輪 20/20
  - `field-command.eval` 11/11
  - 其他無退步：查帳欄位 9/9、記帳確定性 14/14、推理確定性 26/26
- **檢查**：
  - 寫死值掃描：各檔違規數不變
  - `npm run build` 通過
  - `nuxi typecheck` 維持既有 16 個錯誤

### Phase 2：動態自訂欄位系統（三個 commit）
- **Commit 1｜資料層與記帳解析**（`ab64e1d`）：
  - `supabase/migrations/004_custom_fields.sql`：新增 `user_custom_fields` 和 `expenses.custom_data`，Kelly 已在 Supabase 執行
  - `constants/customFields.ts`：前後端共用的型別與護欄 `checkFieldDraft()`，以及 `detectFieldCommand()`、`liveCustomData()`
  - `server/utils/customFields.ts`：欄位撈取、`custom` 值驗證、品項去欄位文字、建欄位指令解析
  - 新增 API `server/api/field-command.post.ts`
  - `buildParsePrompt()` 加入欄位注入；`parse-entry` 對每一筆輸出 `custom_data`
  - 新增 `composables/useCustomFields.ts`：登入者讀寫 DB，訪客讀寫 localStorage
- **Commit 2｜查帳與推理**（`da41d4a`）：
  - 路由新增 `field` 篩選，並驗證欄位與選項
  - AI 把選項誤當成品項時，由程式改成欄位篩選
  - 否定詞保險涵蓋單選選項
  - 推理明細附上欄位值，並做防注入清理（`cleanCell()`）
  - 查詢 Tab 新增建欄位分支
  - 收緊建欄位指令偵測，避免查詢句被誤判
- **Commit 3｜前端 UI 與收尾**：
  - **建欄位流程**：
    - `pages/index.vue` 的紀錄、查詢兩個 Tab，以及 `pages/query-result.vue` 的輸入列，都會在**額度檢查之前**偵測建欄位指令，改呼叫 `/api/field-command`
    - 收到提案時，進入 `pages/record.vue?mode=field` 的「新增欄位」確認頁：
      - 沿用「當前紀錄」卡片版型，標題為「新增欄位」
      - 卡片顯示欄位名稱、類型摘要與選項 pill；右側編輯圖示可改名稱、類型與選項
      - 底部是 ×（取消）與橘色 ✓；按 ✓ 才寫入，回首頁顯示「已新增「X」欄位」
    - 收到攔截時，首頁以提示框顯示、查詢結果頁以輸入列下方文字顯示；兩個頁面的錯誤提示框改為可換行，長訊息不會超出畫面
    - 不論提案、確認或攔截，一律不扣額度
  - **紀錄頁 `pages/records.vue`**：
    - 頂部總金額右側新增「欄位設定」按鈕
    - 每列右側固定為 `[金額] [Info 槽位 32px] [編輯]`：有「列表顯示」欄位的值才顯示 Info 圖示，否則保留透明占位
    - 點 Info 展開氣泡，顯示欄位名稱與值
    - 新增與編輯紀錄都會寫入 `custom_data`
  - **新增 `components/CustomFieldsModal.vue`**：
    - 顯示目前數量（例如 1/3）
    - 列表顯示開關（決策 B）
    - 編輯名稱與選項
    - 刪除欄位，含彈窗內的二次確認（決策 C）
    - 「+ 新增欄位」，達上限時停用
  - **新增 `components/CustomFieldEditor.vue`**：確認頁與欄位設定共用的編輯器
    - 欄位名稱輸入框為 16px
    - 類型以「文字／單選」切換
    - 單選選項可增刪，最多 8 個；選項原文保留，例如 Apple Pay
    - 儲存前跑 `checkFieldDraft()`
  - **`components/EditSheet.vue`**：
    - 動態渲染所有現存欄位，含列表隱藏的欄位：文字型為 16px 輸入框，單選型為可換行 pill，再點一次可取消選取
    - 存檔時保留已刪除欄位的舊值
    - 面板加上最大高度與捲動，欄位多時仍能完整顯示
  - **`components/RecordTable.vue`**：確認頁每列的類別後面附上 AI 萃取到的欄位值，例如「餐飲 · 刷卡」，列高不變
  - **`pages/record.vue`**：`confirmRecord()` 寫入 `custom_data`
  - **額度**：`isBillableQueryAction()` 新增不扣額度的 `create_custom_field` 與 `field_rejected`
  - **單選選項上限由 10 調整為 8**，依 Kelly 規格；DB 約束允許 10，維持不變
  - **訪客**：查詢請求補帶 localStorage 的欄位定義
  - **Token**：新增 `semantic.color.overlay`、`component.record-row.info-slot-width` 與 `component.toggle`；`main.css` 新增 `--overlay` 與 `--record-info-slot`
  - **型別**：`FieldCommandResult` 移到 `constants/customFields.ts`，前後端共用
- **測試**：
  - 新增 `scripts/eval/field-command.eval.mjs`（真實 GPT，11 題），連續兩輪 11/11，涵蓋：
    - 萃取：選項含空白的 Line Pay、Apple Pay，以及不自行補選項
    - 收入類攔截：名稱或選項任一含收入詞都攔截
    - 內建欄位、名稱重複、已達上限
  - `custom-fields.test` 新增 2 項（選項上限 8、額度規則），共 17/17
  - 以下測試無退步：
    - `query-fields.test` 9/9
    - `parse-entry.test` 14/14
    - `query-reasoning.test` 26/26
    - 等價比對 32 項，不一致 0
  - Commit 1、2 的真實 GPT Eval（記帳 15/15、路由 28/28、推理 10/10）沒有重跑：本次 server 只把型別移位，邏輯沒有變動
- **檢查**：
  - 寫死值掃描：各檔違規數與修改前完全相同，新元件沒有新增違規
  - `npm run build` 通過
  - `nuxi typecheck` 維持既有 16 個錯誤
- **已知問題（Kelly 決定延後）**：
  - 訪客的紀錄實際上以 `user_id=null` 寫進 Supabase，但查帳與分析讀的是 localStorage 的 `guest_expenses`（空的），所以訪客查不到自己的紀錄
  - 訪客編輯紀錄只會更新 localStorage，包含 `custom_data`
  - `auth.vue` 登入時，會把所有 `user_id=null` 的紀錄歸給登入者
  - 訪客的欄位定義不做登入合併
- **未納入**：紀錄頁與確認頁底部輸入列不偵測建欄位指令；建欄位指令只在首頁與查詢結果頁生效
- **待 Kelly 目視驗收**：
  - 「新增欄位」確認頁
  - 欄位設定彈窗
  - Info 槽位對齊與氣泡位置
  - 編輯面板的欄位 pill（手機尺寸）

### 記帳輸入升級：算式自動計算＋單句多筆
- **新增 `server/utils/entryMath.ts`**：安全算式解析（`+ - * /`、括號、全形、千分位；不使用 `eval`）、確定性多筆切分 `segmentEntries()`、算式原文驗證 `isGroundedExpression()`、AI 結果轉最終紀錄 `resolveEntries()`
- **`server/api/parse-entry.post.ts`**：回傳 `{ expenses: [{ item, amount, category, date }] }`，另保留第一筆 `name`／`amount`／`category`（舊版前端相容）；金額全由程式依 AI 抄出的原文算式計算，AI 心算或算錯的結果會被擋下並改用確定性切分；每一筆各自套用 Exact Match 修正記憶；改用 `temperature: 0`＋JSON mode
- **`promptBuilder.ts` `buildParsePrompt()`**：改為多筆輸出，要求原封不動抄出 `amount_expr`、不得自行計算
- **前端**：`useRecords.parseTextEntryAI()` 改回傳陣列；首頁（→ 確認頁 `pages/record.vue`）與確認頁內輸入逐筆加入「當前紀錄」，按 ✓ 一次整批寫入；紀錄頁 `pages/records.vue` 的 `saveNewRecord()` 整批寫入並對所有新紀錄觸發紅點提示。單筆刪除沿用 EditSheet 既有的刪除鈕，未新增 UI
- **額度**：整批解析只扣 1 次。**順帶修正：首頁記帳原本完全不扣額度**（確認頁與紀錄頁都會扣），現已補上
- **測試**：新增 `scripts/eval/parse-entry.test.mjs`（模擬 GPT，14 項：算式、不合法輸入、切分、擋下心算、多筆、混合、個人記憶、名稱含數字、相容欄位）與 `parse-entry.eval.mjs`（真實 OpenAI，10 題，連續三輪 10/10）
- **檢查**：寫死值掃描違規數不變；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤；查帳相關測試（路由 24/24、推理確定性 26/26、等價 0 不一致）無退步
- **已知限制**：API 失敗時的前端本地備援（`parseTextEntry`）仍只解析單筆；回傳的 `date` 固定為今天，尚未支援「昨天 午餐100」這類日期；拍照辨識（`analyze-receipt`）未納入
- **待 Kelly 目視驗收**：確認頁多筆清單顯示、紀錄頁整批寫入後的當日／當月加總與紅點

### 修復：否定詞＋真實類別被當成正向篩選（線上回報）
- **症狀**：「撇除舒壓，額外消費多少錢」回覆的是舒壓的總金額
- **根因**：路由的篩選條件沒有正反之分。AI 有判斷為推理模式，但仍把「舒壓」列成一般 filter；推理模組照 filter 只保留舒壓紀錄再分析，結果變成舒壓的金額（同類問句如「除了舒壓以外這個月花多少」也會中）
- **修正**：
  - `queryRouter.ts`：filter 新增 `negate`；`routerToPlan()` 拆成正向 `queryItems` 與反向 `excludeItems`；新增 `applyNegationGuard()` 程式保險（否定範圍到標點或「以外」為止、範圍內篩選詞強制排除、AI 漏列時以真實類別／品項補上、排除後無主觀詞改走快車道）；`normalizeRouterOutput()` 移除比對不到帳本的反向關鍵字（主觀詞不能當排除條件）
  - `queryExecutor.ts`：`QueryPlan.excludeItems`＋`withoutExcluded()`，所有計算前先移除
  - `queryReasoner.ts`：`excludeFilters` 先移除再送 AI；`reasoningUserMessage()` 去掉已處理的排除語句；`summary_text` 以「已先排除舒壓（N 筆，$X）。」開頭；`reasoning_meta.preExcluded`
  - `query-expenses.post.ts`：快車道排除查詢產生 `summary_text`（「已排除舒壓（N 筆，$X），以下為其餘消費。」）
  - `promptBuilder.ts`：路由 prompt 加入排除語意與 `negate` 規則；推理 prompt 說明已排除項目、不要因排除詞選 exclude
  - `pages/query-result.vue`：說明區塊改為只要有 `summary_text` 就顯示（推理顯示「AI 觀察」、其餘顯示「計算說明」）
- **開發中抓到的兩個連帶問題**：①否定範圍原本以字數計，「撇除舒壓，額外消費」會把「額外消費」也算進去 → 範圍改到標點為止 ②prompt 加入排除規則後，AI 把「撇除本月額外消費」的主觀詞也標成排除，導致改走快車道並顯示「已排除額外消費（0 筆）」→ 只允許排除真實存在的類別／品項；以及推理 AI 看到「撇除」誤選 exclude → 給 AI 的問題先移除已處理的排除語句
- **測試**：測試帳本新增自訂類別「舒壓」3 筆；路由 Eval 新增 4 題否定詞案例（24/24，連續兩輪）；推理 Eval 新增「撇除舒壓，額外消費多少錢」與「撇除舒壓，本月花多少」（7/7，連續三輪）；確定性測試新增 13 項（保險規則邊界、排除金額、推理訊息改寫），共 26/26；等價測試 32 項不一致 0；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤；寫死值掃描違規數不變

## 2026-12-28

### 上線前調整
- **額度扣減規則**：`composables/useQuota.ts` 新增 `isBillableQueryAction()`，`pages/index.vue` 與 `pages/query-result.vue` 改為只在 `structured_query`／`reasoning_analysis` 時扣額度；`needs_clarification`、`out_of_scope` 不扣（`out_of_scope` 原本即因 422 錯誤不會扣，改為明文規則）。記帳解析（`parse-entry`）的扣額度不受影響
- **移除開發用 Figma 腳本**：`nuxt.config.ts` 的 `app.head.script` 與 `app.vue` 的 `useHead` 都載入了 `mcp.figma.com/.../capture.js`，兩處皆移除（`app.vue` 的 `<script setup>` 僅做此事，整段刪除）。build 輸出確認已無該腳本。對應 2026-12-25 已知問題，已解決
- **驗證**：`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤
- 同步更新 `Skills/product/query-action-library.md` 第四節（額度扣減規則）
- **待 Kelly 驗收**：反問氣泡手機版畫面，確認後再 push

### AI 核心重構｜步驟 D：反問氣泡與推理總結（前端）
- **`pages/query-result.vue`**：
  - `needs_clarification`：header 改顯示追問句，下方渲染 2～3 個 pill 快捷選項（`.qr-clarify`／`.qr-chip`），點擊以 `refined_query` 重新查詢；保底的本月總額資料在反問時不顯示
  - `reasoning_analysis`：總計區下方新增「AI 觀察」區塊（`.qr-insight`）顯示 `summary_text`
  - `handleSubmit` 拆出 `runQuery(q)`，輸入列與快捷選項共用；`QueryResult` 型別補 `action`／`summary_text`／`clarification`
  - 樣式全部引用 token（`--size-label`、`--radius-pill`、`--surface`、`--border-accent`、`--accent`），背景透明、間距 24px，符合 CLAUDE.md 4.5 鎖定規則
- **`pages/index.vue`**：`QueryResult` 型別補上新欄位；回應整包存入共用狀態後導向查詢結果頁渲染（首頁不另做 UI）
- **`server/utils/queryReasoner.ts`**：`summary_text` 的 AI 觀察句與金額句之間補句號
- **檢查**：`scan-hardcoded-values.js` 違規數不變（Hex 34／RGBA 57／字級 25），僅新增 1 筆白名單（chip hover 淡色染，W2）；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤；推理確定性測試 13/13；以 dev server 實打 API 確認反問、推理、一般查詢三種回應資料正確
- **待 Kelly 目視驗收**：反問選項與「AI 觀察」區塊在手機寬度的排版

### AI 核心重構｜步驟 C：慢車道推理模式（後端）
- **新增 `server/utils/queryReasoner.ts`**：`reasoning_analysis` 時撈本期＋前一期精簡明細（`代號 | MM/DD | 品項 | 類別 | $金額`，上限 150 筆、前期最多 50），第二次呼叫 GPT-4o（`temperature: 0`、JSON mode）判斷 include／exclude 並回傳代號與理由
- **金額全部由 server 計算**：include 依 id 加總；exclude 從整個本期總額扣除。結果填入既有 `list`／`total` 版型欄位，`query-result.vue` 不需修改即可顯示
- **防護**：送給 AI 的是短代號（不含 uuid），只接受本期代號；AI 總結含數字即捨棄，金額句由 server 組出；回應結構不符視為失敗並降級為列出期間明細
- `promptBuilder.ts` 新增 `buildReasoningPrompt()`；`queryExecutor.ts` 匯出 `matchesFilter`；`routerToPlan()` 另回傳完整 `range`
- 回傳新增 `reasoning_meta`；`summary_text`、`matched`、`excluded` 開始有值
- **測試**：新增 `scripts/eval/query-reasoning.test.mjs`（模擬 GPT，13 項：金額計算、代號防護、總結數字、篩選、降級三種壞回應、訪客、150 筆分配與截斷）與 `query-reasoning.eval.mjs`（真實 OpenAI，5 題）。`mockOpenAI` 改為記錄請求內容以驗證 prompt
- **開發中修正的兩個問題**：①AI 回傳合法 JSON 但結構不對（例如只回字串）時，原本會被誤報為「沒有找到符合條件的消費」→ 加結構驗證；②使用者問題原放 system prompt、user 訊息為通用指令，被 `SYSTEM_GUARD` 判為 off_topic（真實 Eval 5/5 失敗）→ 問題改放 user 訊息
- **驗證**：推理確定性 13/13；推理 Eval 5/5 連續三輪；路由 Eval 20/20；等價測試 32 項不一致 0；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤
- 前端（`summary_text` 顯示、反問 Chips）未修改，留待步驟 D

### 帳號設定（Supabase 直接修改，無程式碼變更）
- 測試帳號 `wenhsin520@gmail.com` 設為無限額度：`user_quota.is_unlimited = true`（於 SQL Editor 執行，已以 `returning` 確認）。與 `wenhsin600@gmail.com` 在資料表層級相同；600 另有 `composables/useQuota.ts` 的程式碼白名單
- 收回方式：`update user_quota set is_unlimited = false where user_id = '<該帳號 id>'`

### 已知問題
- **訪客試用時間在登入時被合併，新帳號可能一註冊就「已過期」**：`useQuota.ts` 的 `mergeQuotaOnLogin()` 會把同一瀏覽器 localStorage 的 `demo_first_used_at` 與 DB 的 `first_used_at` 取較早者。若使用者（例如面試官）先以訪客身分試用、超過 30 天後才註冊，一登入即被 `checkQuota()` 判定 `expired`，即使實際使用次數為 0。實例：`wenhsin520@gmail.com` 帳號建立於 2026-12-28，`first_used_at` 卻為 2026-04-06（來自該瀏覽器 4 月的訪客試用）。待決定修正方向（例如：訪客試用已過期時，登入後以註冊時間重新起算）
- **🔴 額度只在前端檢查，可直接呼叫 API 繞過**：`checkQuota()`／`incrementQuota()` 只在 `pages/*.vue` 呼叫，`server/api/parse-entry`、`query-expenses`、`analyze-receipt`、`suggest-category` 皆未驗證額度，直接打 API 即可無限次使用並消耗 OpenAI 費用。開放更多測試者前需在 server 端補檢查（與 token 成本策略一併討論）
- **推理模式的限制**：①僅以「前一期」作常規基準，若某固定支出前一期剛好沒出現（或基準期資料很少），容易被判為額外消費；可考慮加入 90 天出現頻率作為第二個基準 ②AI 的判定理由可能與事實不符（實測：前期有 Uber，理由仍寫「前期未出現」），金額不受影響，但理由應視為建議 ③主觀邊界項目（如「非固定支出」是否含 Uber）在多次執行間可能不同
- **查詢日期區間以 UTC 日期為界（既有問題）**：`dbRowSource`／`guestRowSource` 以 `YYYY-MM-DD` 比較 `created_at`，等同 UTC 午夜為界；台灣時間 00:00–08:00 的紀錄會被算進前一天（例如台灣 12/01 07:30 的消費落在「上個月」）。`pages/records.vue` 月份查詢也是相同做法，需全站一起修正，否則各頁會不一致
- **橫幅文案與實際規則不一致**：`components/QuotaBanner.vue` 寫「每日使用AI次數共計10次」，但 `useQuota.ts` 實際為「自首次使用起 30 天內共 10 次」（`QUOTA_MAX = 10`、`QUOTA_DAYS = 30`），不會每日重置

### AI 核心重構｜步驟 B：意圖路由 Prompt 改寫
- **新增 `server/utils/queryRouter.ts`**：`routeQuery()`（呼叫 GPT，`temperature: 0`＋JSON mode）、`normalizeRouterOutput()`（未知值退回安全預設、類別不存在降級為關鍵字、`matchedItems` 必須來自真實帳本）、`routerToPlan()`
- **`promptBuilder.ts` 新增 `buildQueryRouterPrompt()`**：廢除 12 類例句表與「禁止語意推斷」規則，改為先選 4 個 Action、再描述使用者想看的結果選版型；帶入真實類別＋90 天 Top 50 品項。新增 `getGuestFrequentItems()` 供訪客使用
- **日期改由 server 換算**（CLAUDE.md 4.4）：AI 只輸出時間代號，`queryDates.ts` 新增 `resolveTimeRange()` 計算本期與前一期；移除舊的日期對照表
- **反問門檻拉高**：單一關鍵字直接查本月；僅指代不明才回傳 `needs_clarification`
- **回傳新增欄位**（新增不取代）：`action`、`summary_text`、`matched`、`excluded`、`clarification`；舊欄位全部保留
- 過渡行為：`needs_clarification` 先回傳本月總額＋`clarification`；`reasoning_analysis` 先列出相關明細（步驟 C／D 完成後替換）
- **新增 `scripts/eval/query-router.eval.mjs`**：20 題路由 Eval（呼叫 OpenAI，金鑰僅從 `.env` 載入、不輸出）
- **驗證**：路由 Eval 20/20，連續三輪；等價測試補上新版路由輸出後仍 32 項不一致 0（同一意圖經新日期換算與篩選，結果與舊版相同）；`npm run build` 通過；`nuxi typecheck` 維持既有 16 個錯誤
- **修正**：步驟 A 的 `scripts/eval/harness/register.mjs` 以 `globalThis.x =` 掛全域函式，導致 `nuxi typecheck` 把它推斷為全域型別、`server/api/*` 多出 7 個型別錯誤（build 不受影響），改為 `Object.assign(globalThis, …)`
- Skills 同步：`query-action-library.md`（兩項決策＋時間代號、品項比對規則）、`ai-prompt-builder.md`

### AI 核心重構｜步驟 A：query-expenses 模組拆分（行為不變）
- `server/api/query-expenses.post.ts` 897 → 約 300 行，只負責串流程；GPT 解析段落原樣保留
- 新增 `server/utils/queryDates.ts`：台灣時區日曆與相對日期對照表
- 新增 `server/utils/queryExecutor.ts`：12 種版型的計算引擎。**訪客與登入者合併為同一套 JS 計算**（原本兩套重複邏輯，約 450 行），差別只在資料來源 `guestRowSource`／`dbRowSource`
- `dbRowSource` 分頁取資料，避免長區間（如「今年」）被 Supabase 單次 1000 筆上限截斷
- 新增 `scripts/eval/`：新舊等價測試（`query-equivalence.mjs`，以 git 版本為 baseline、模擬 GPT 與 DB，不呼叫 OpenAI）＋測試帳本與案例
- **驗證**：等價測試 32 項（16 案例 × 登入／訪客）不一致 0；登入者 16 項逐欄完全一致；訪客 7 項僅排序不同（見下）；分頁測試 2500 筆全數取回；`npm run build` 通過
- **唯一行為差異**：訪客的 top_n／分析類 `items` 與同額類別排序，改為與登入者相同（原本沿用 localStorage 寫入順序），數值不變

## 2026-12-26

### AI 核心重構｜第一階段：共用上下文組裝器＋類別修正記憶閉環
- **資料庫**：`expenses` 新增 `ai_category`、`is_user_corrected`、`corrected_at` 與兩個索引（Kelly 已於 Supabase SQL Editor 執行；留存為 `supabase/migrations/003_expense_correction_memory.sql`，內含 rollback）
- **新增 `server/utils/promptBuilder.ts`**：`getUserContext`／`getAvailableCategories`（預設＋DB 自訂類別）／`getCorrectionExamples`（Top 30 修正、同品項取最新、濾除已刪類別、不足 10 筆以近期歷史補位）／`findExactCorrection`／`getFrequentItems`（90 天 Top 50，供第二階段查帳使用）／`buildParsePrompt`
- **`server/api/parse-entry.post.ts` 接入 promptBuilder**：角色與規則移至 system prompt；**Exact Match 優先**（品項與修正紀錄完全相同時直接套用修正類別）；AI 回傳不存在的類別改填「其他」；回傳 JSON 格式不變
- **修正記憶寫入**：`pages/record.vue` 存檔前改掉 AI 建議類別即標記修正；`pages/records.vue` 存檔後改類別即標記修正、直接新增時寫入 `ai_category`
- **前端**：`types/index.ts` 的 `BudgetRecord` 新增選填 `aiCategory`；`composables/useRecords.ts` 回傳時附 `aiCategory`，訪客另帶 localStorage 近期 20 筆
- **驗證**：`npm run build` 通過；`nuxi typecheck` 本次修改的檔案 0 錯誤（專案既有 16 個錯誤位於 `useQuota.ts`、`useVoiceInput.ts`，未處理）；以 mock DB 測試 promptBuilder 12 項斷言全數通過（含「貓咪看診」修正為寵物後 Exact Match 命中、他人資料隔離、訪客降級）

### 已知限制
- 訪客暫無修正記憶（僅補位參考）；`camera.vue` 拍照辨識路徑未帶 `aiCategory`，不記錄修正
- 舊資料 `is_user_corrected` 皆為 `false`，上線初期以近期歷史補位，需實際修正一次後記憶才生效
- **待 Kelly 實機驗收**：登入狀態下輸入「貓咪看診 800」→ 確認頁改為「寵物」存檔 → 再次輸入「貓咪看診」應直接帶出「寵物」

## 2026-12-25

### 專案結構
- 依新版 `CLAUDE.md` 第 2 節建立 `Skills/dev/`、`Skills/product/`；`DECISIONS.md` 移至 `docs/`；舊版盤點檔 `tokens-draft.json` 封存至 `docs/archive/`
- 新增 `Skills/dev/design-system.md`（自舊版 `CLAUDE.md` 抽離視覺規範）

### 工具
- 改造 `Skills/dev/scan-hardcoded-values.js`：移除沿用自舊專案的深色系對照表，改為動態讀取 `tokens.json` 比對；掃描範圍改為 `components/`、`pages/`（含子資料夾）；內建 `design-system.md` 第四節白名單（W1–W4）；新增 SVG 無單位 `font-size` 偵測；改寫為 ESM（`package.json` 為 `"type": "module"`，舊版 CommonJS 無法執行）；新增 `--verbose` 參數，有違規時 exit code 為 1

### 視覺清理
- 新增字級 CSS 變數（`assets/css/main.css`：`--size-chart-label`／`--size-label`／`--size-body`／`--size-input`／`--size-title`／`--size-amount-hero`／`--size-display`）
- 120 筆寫死字級改為引用變數（12px → `--size-label`、14px → `--size-body`、16px 依用途 → `--size-input`（輸入框 7 筆）／`--size-title`（12 筆）），實際像素不變
- 移除 `pages/records.vue`、`pages/analysis.vue`、`pages/account.vue` 各自重複的暖橙漸層背景、不透明底色 `#fffaf0` 與光球 DOM/CSS（`@property`、`@keyframes`），改為透出 `layouts/default.vue` 共用背景
- 掃描違規：264 → 116 筆（Hex 49→34、RGBA 70→57、字級 145→25）；頁面自帶光球 39→3（剩 `pages/auth.vue`）

### 規格修正
- 查詢結果頁字級規格（`CLAUDE.md` 4.5、`design-system.md` 第三節）由「全頁字級統一 12px」更正為「明細列表與說明文字統一 12px（大金額標題與 SVG 圖表軸線字級維持現有視覺層級）」

### 修復
- `nuxt.config.ts` 第 15 行 `supabase: {...}` 結尾補上缺漏的逗號。此錯誤自 2026-06-26 commit `3c51b25`（三十天未用自動登出）起導致建置 ParseError，修復後 `npm run build` 通過（Total 4.12 MB / 963 kB gzip）

### 已知問題
- `nuxt.config.ts` 的 `app.head.script` 在正式環境載入 Figma `html-to-design/capture.js`，疑為開發期殘留，上線前應移除（待確認）
- 待 Kelly 目視驗收：三頁移除背景後與 layout 共用背景的視覺是否一致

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