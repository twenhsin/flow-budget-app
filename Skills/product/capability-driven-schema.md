# Skill: capability-driven-schema

> **版本**：現行版（單一最新狀態，修改直接覆蓋並於底部追加修訂紀錄）
> **用途**：實作「Capability-driven UI（使用者用對話動態擴展資料結構）」的標準施工守則，跨專案通用。
> **參考實作**：Filo Phase 2 動態欄位系統（2026-12-29～30 上線，真實 GPT Eval 72/72）
> **關聯檔案**：`supabase/migrations/004_custom_fields.sql`、`constants/customFields.ts`、`server/utils/customFields.ts`、`server/api/field-command.post.ts`、`pages/records.vue`、`components/CustomFieldsModal.vue`、`components/CustomFieldEditor.vue`
> **細節規格**：Filo 專屬的 prompt 與注入規則見 `Skills/product/ai-prompt-builder.md` 第二節第 5 點，本檔只寫可複用的架構原則。

---

## 規格摘要（Machine-readable）

```yaml
architecture: metadata-driven            # 禁止 LLM 產生 DDL 或前端原始碼
definition_table: user_custom_fields     # id uuid（不可變）, user_id, name, field_type, options jsonb, is_visible, sort_order
record_extension: expenses.custom_data   # jsonb，key = 欄位 id，value = string
field_types: [text, select]
limits:
  fields_per_user: 3                     # 前端、API、DB trigger 三層擋
  name_max_chars: 6                      # DB check 放寬到 10 作保險
  select_options_max: 8
  option_max_chars: 10
  value_max_chars: 50
  inline_display_max_chars: 10
domain_guardrail:
  allowed: 核心實體的附加屬性（支付方式、消費地點、備註、同行者、心情）
  blocked_by_code: 收入|薪水|存款|資產|負債|利息|退款…   # 正則攔截，不交給 AI 判斷
  blocked_builtin: 金額|品項|類別|日期…                  # 不可重複內建欄位
lifecycle:
  A: custom_data key 綁欄位 id，不綁名稱
  B: is_visible=false 只影響列表顯示
  C: 刪除欄位保留舊值，讀取時依現存欄位過濾
  D: 建欄位指令兩個入口都認得，且不扣 AI 額度
```

---

## 一、核心架構模式：受控動態 Schema

1. **LLM 只產生「結構定義草稿」，不產生 Schema 或程式碼**
   - 嚴禁讓 LLM 輸出 `ALTER TABLE`、migration 或前端元件原始碼。
   - LLM 的職責只到輸出 `{ name, field_type, options }` JSON，由程式驗證後寫入定義表。
2. **兩張表的 Metadata-driven 架構**
   - **個人化欄位定義表**：每筆欄位有不可變的 `id`（uuid），名稱、選項、顯示開關都是可修改的屬性。
   - **紀錄擴充欄位**：主紀錄表加一個 JSONB 欄位，key 一律存欄位 `id`，不存名稱。改名不需搬資料，也不會跟同名新欄位混淆。
3. **UI 依定義表渲染**：編輯面板、確認頁、列表一律讀定義表動態產生，不為個別欄位寫死元件。
4. **硬限制寫三層**：前端提示、API 驗證、DB constraint 或 trigger 保險（例如每人上限用 advisory lock 防併發超量）。DB 限制可以比 App 寬鬆，App 層才是規格。
5. **RLS**：定義表與紀錄都只能存取自己的資料；訪客版欄位存在 localStorage，結構與登入版相同。

## 二、產品領域邊界護欄（Domain Guardrail）

1. **只允許「核心實體的附加屬性」**
   - Filo 的核心實體是「一筆消費」，自訂欄位只能描述這筆消費，例如支付方式、消費地點、備註。
   - 不允許改變交易本質的欄位：收入、薪水、存款、資產等會讓產品從「支出追蹤」變成「記帳總帳」。
2. **越界詞彙由程式攔截，不交給 AI 判斷**
   - 用固定正則檢查欄位名稱與選項，命中就直接回傳固定的婉拒訊息，並引導改建合法欄位。
   - 攔截發生在呼叫 AI 之前，所以不消耗 token，結果也穩定。
3. **固定上限**

   | 項目 | 上限 | 理由 |
   |---|---|---|
   | 每人欄位數 | 3 | 控制 prompt 長度與列表複雜度 |
   | 欄位名稱 | 6 字 | 能與類別同行顯示 |
   | 單選選項 | 8 個 | 編輯面板一屏可選完 |

4. **其他攔截**：不可與內建欄位同名（金額、品項、類別、日期）；同名比對時忽略空白與大小寫。
5. **固定攔截原因代碼**：`income | builtin | limit | duplicate | invalid`，前端依代碼顯示訊息，Eval 依代碼斷言。

## 三、雙軌狀態與資料生命週期（決策 A～D）

| 決策 | 規則 | 實作要點 |
|---|---|---|
| **A** | 紀錄值綁欄位 `id` | `custom_data = { "<uuid>": "刷卡" }` |
| **B** | `is_visible = false` 只做列表視覺降噪 | 只隱藏列表右側槽位與同行屬性；AI 萃取、編輯面板、查帳路由與推理照常使用該欄位 |
| **C** | 刪除欄位保留歷史值 | JSONB 舊值不清除；所有讀取點（畫面、AI 注入、查帳篩選）先依現存欄位過濾。重建同名欄位會拿到新 `id`，舊值不會復活 |
| **D** | 建欄位指令在記帳與查帳兩個入口都認得 | 先用確定性規則判斷是不是建欄位指令，判定是就不進記帳或查帳流程，也不扣 AI 額度 |

- **單一過濾函式**：「只取現存欄位的值」必須集中在一個函式（Filo：`liveCustomData()`），所有讀取點共用，避免某處漏過濾讓已刪欄位又出現。
- **模糊意圖要追問**：使用者只說「增加消費地點」，沒提到「欄位」時，不要直接建立，先問是要建欄位還是記一筆消費。

## 四、全鏈路防幻覺與斷詞清洗規則

1. **AI 萃取值一律驗證後才寫入**
   - **單選**：必須能對應到選項白名單，比對時接受常見簡稱與寫法差異（街口 ↔ 街口支付、信用卡 ↔ 刷卡、LinePay ↔ Line Pay），寫入時一律存選項原文。對不上就丟棄。
   - **文字**：必須出現在使用者原文中（忽略空白比對），否則丟棄，防止 AI 編造備註。
   - 長度超過上限一律截斷或丟棄。
2. **品項清洗**：欄位值被萃取後，從品項名稱移除。
   - 連同緊鄰的前綴介系詞一起移除（在／於／去／到）。只在緊鄰被移除的值時才剝，避免誤傷「到府清潔」這類品項。
   - 欄位值抽出後，句首的購買動詞一併移除（購買、買了）。
   - **無空格連寫的選項**：如「沙士街口49」，AI 沒抓到支付方式時，由程式從品項頭尾比對選項與簡稱補上。剩餘字數至少 2 字才拆，避免「現金卡」被拆壞。
3. **記憶比對必須用清洗後的名稱**：查詢與寫入修正記憶時都先清洗。既有記憶的名稱也要先正規化，否則「沙士街口 → 飲料」永遠比對不到「沙士」。
4. **AI 失敗時由伺服器降級，不能讓前端靜默改走本地規則**
   - 伺服器改用確定性解析，類別順序：使用者修正記憶 → 歷史同名品項 → 關鍵字表。
   - 回應標記 `degraded: true`，前端顯示提示、不扣額度；確認頁的類別修正照樣寫入記憶。
   - 教訓：Filo 曾因 OpenAI 額度用完，前端靜默改用本地規則，導致修正記憶完全失效且使用者看不出原因。
5. **Eval 必備題型**：每種欄位型別至少一題正向、一題簡稱或連寫、一題應丟棄的值，以及越界攔截、重複、上限三種護欄。

## 五、防破版列表排版規範

1. **固定右側槽位**：長文字欄位（備註類：名稱含備註、筆記、說明、memo、note 的文字欄位）不展開在列表上，收進右側固定寬度的透明槽位，以 StickyNote 圖示表示，點擊顯示內容。
   - 槽位寬度固定，左右留白相等；沒有備註的列也保留空槽位，讓所有列的金額垂直對齊。
   - 尺寸走 token（Filo：`component.record-row.info-slot-width` 32px、`info-slot-gap` 12px），不寫死。
2. **短屬性同行顯示**：支付方式、地點等短屬性接在類別後面同行顯示。
   - 單一值超過 10 字截斷，完整值改放進右側槽位的氣泡；整行 `nowrap` 加省略號，不換行、不撐高列。
3. **分流判斷集中在一個函式**：「哪些欄位同行、哪些收進槽位」由單一函式（Filo：`splitFieldDisplay()`）決定，並有回歸測試。
4. **顯示開關只影響這一節**：`is_visible = false` 的欄位，同行屬性與槽位都不顯示（決策 B）。

---

## 修訂紀錄
- **2026-12-30**：建立。依 Filo Phase 2 最終實作與決策 A～D 整理為跨專案的 Capability-driven UI 施工守則。
