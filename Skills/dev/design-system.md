# Skill: design-system

> **版本**：現行版（單一最新狀態，修改直接覆蓋並於底部追加修訂紀錄）
> **用途**：定義 Filo 的視覺設計系統規範、Token 引用標準、防飄移校準 SOP 與自動化檢查規則。
> **關聯檔案**：`tokens.json`（唯一數值事實來源）、`Skills/dev/scan-hardcoded-values.js`

---

## 一、設計語言與視覺基調
- **視覺風格**：暖橙漸層玻璃擬態（Warm Orange Glassmorphism）、圓角 pill、輕暖色陰影、半透明 surface。
- **動態背景**：暖橙漸層搭配三個動態色球（黃暖光、橘光、桃光），統一由 `layouts/default.vue` 渲染。
- **類別圖示與色票**：
  - 類別 Icon：`Lucide Vue Next`（165 個 icon，15 個語意群組，定義於 `constants/lucide-icons.ts`）。
  - 類別色票：莫蘭迪色票（66 個中淺色，L 45–88%，定義於 `constants/morandi-colors.json`）。

---

## 二、Design Token 架構與核心對照表
專案採用三層 Token 架構（`primitive` → `semantic` → `component`），所有數值以根目錄的 **`tokens.json`** 為唯一事實來源（SSOT）。

### 1. 核心語意色彩（Semantic Colors）

| Semantic Token | CSS 變數 / 色值 | 用途說明 |
| :--- | :--- | :--- |
| `semantic.color.accent` | `var(--accent)` / `#E07A4F` | 主品牌色：主要按鈕、啟用狀態、互動元件 |
| `semantic.color.accent-dark` | `var(--accent-dark)` / `#C4622D` | 深強調色：趨勢折線圖、數據強調 |
| `semantic.color.destructive` | `#D04A20` | 警示色：登出、驗證錯誤提示 |
| `semantic.color.text-primary` | `var(--text)` / `#8B5E3C` | 主要內文、金額數字 |
| `semantic.color.text-secondary` | `var(--text-soft)` / `#B18272` | 輔助說明、次要標籤、圖表軸標籤 |
| `semantic.color.text-strong` | `#3D2314` | 高對比文字：登入輸入框、帳號 Email |
| `semantic.color.surface` | `rgba(255, 255, 255, 0.80)` | 卡片、輸入列預設半透明玻璃底色 |
| `semantic.color.surface-solid` | `var(--surface-solid)` / `#FFF8F2` | 彈窗、底部抽屜等不透明表面 |
| `semantic.color.border` | `rgba(196, 168, 130, 0.25)` | 卡片邊框、列表分隔線 |
| `semantic.color.border-accent` | `rgba(224, 122, 79, 0.25)` | 表單輸入框邊框 |
| `semantic.color.overlay` | `var(--overlay)` / `rgba(139, 94, 60, 0.3)` | 底部抽屜與彈窗的遮罩（新元件一律引用，不再寫死） |

### 2. 字型與字級規範（Typography）
- **UI 字型**：`'Noto Sans TC', sans-serif`（`primitive.font-family.sans`），預設字重 `300`（`weight-default`），啟用狀態 `500`（`weight-active`），金額 `600`～`700`。
- **數字 / 標題字型**：`'Chivo Mono', monospace`（`primitive.font-family.mono`）。

| Semantic Token | 數值 | 強制適用場景 |
| :--- | :--- | :--- |
| `size-display` | `42px` | 首頁大標題（Chivo Mono）、分析結果頁主數字 |
| `size-amount-hero` | `28px` | 登入頁標題、月度總支出顯目金額 |
| `size-title` | `16px` | 首頁說明文、登入頁副標、日期群組標題 |
| `size-input` | `16px` | **所有 `<input>` 輸入框（強制 16px 防止 iOS 自動縮放）** |
| `size-body` | `14px` | 分頁 Tab、按鈕文字、消費項目名稱、列表金額 |
| `size-label` | `12px` | 底部導航標籤、類別小字、數據說明、查詢結果頁全頁文字 |
| `size-chart-label` | `10px` | 圖表軸線刻度文字 |

- **CSS 變數引用**：上表每個 token 在 `assets/css/main.css` 皆有同名變數（`var(--size-label)`、`var(--size-body)`、`var(--size-input)`、`var(--size-title)` 等），`.vue` 內字級一律以 `font-size: var(--size-*)` 引用。16px 依用途二選一：輸入框用 `--size-input`，其餘用 `--size-title`。

### 3. 圓角與陰影（Radius & Elevation）
- **互動元件（`radius.interactive`）**：`16px` — 按鈕、模式切換 Tab。
- **卡片與彈窗（`radius.card`）**：`24px` — 資訊卡片、Modal、Toast 提示。
- **膠囊與頭像（`radius.pill` / `avatar`）**：`100px` / `50%` — 首頁輸入列、圓形 Icon 按鈕。
- **卡片陰影（`shadow.card`）**：`0 2px 16px rgba(196, 98, 45, 0.08)`（統一使用品牌暖棕陰影，禁止純黑高對比陰影）。

---

## 三、元件組裝與佈局鐵律
1. **背景透明原則**：任何頁面（`pages/*.vue`）與卡片容器嚴禁設定不透明背景色，必須透出 `layouts/default.vue` 的動態暖橙漸層。
2. **容器寬度**：全站主容器最大寬度 `430px`，水平置中（`margin: 0 auto`）。
3. **查詢結果頁（`pages/query-result.vue`）鎖定規格**：
   - Header 區與總結區背景永遠透明，禁止添加 `background`、`bg-*`、`backdrop-*`。
   - 數據條固定為三層疊層（底色 `#e0ccba` → 類別色 → 橘色）。
   - 區塊內距 `padding: 24px`、區塊間距 `24px`，明細列表與說明文字統一 `12px`（大金額標題與 SVG 圖表軸線字級維持現有視覺層級；明細日期格式 `M/D`）。
   - 趨勢折線圖線條顏色必須動態呼叫 `catColor(類別名稱)`，不可寫死單一顏色。
   - **明細第二行（`.item-cat`）**：與紀錄頁同一套規則（`recordSubtitle()`：類別 · 列表顯示中的單選欄位值），`nowrap`＋`ellipsis`，右側日期與金額不受影響。
   - **推理總結（`.qr-insight`）**：位於總計區與內容區之間，背景透明、`padding: 0 24px 24px`；標籤「AI 觀察」與內文皆為 `var(--size-label)`（12px），標籤用 `var(--accent)`、內文用 `var(--text)`。僅在 `action === 'reasoning_analysis'` 且有 `summary_text` 時顯示。
   - **反問快捷選項（`.qr-clarify` / `.qr-chip`）**：追問句放在 header 的 `.qr-title`，選項列背景透明、`padding: 24px`、間距 `8px`；按鈕為 pill（`var(--radius-pill)`）、`var(--surface)` 底、`1px solid var(--border-accent)` 框、`var(--accent)` 字色、`var(--size-label)` 字級，hover／active 使用第四節第 2 點的淡色染 `rgba(224, 122, 79, 0.1)`。

4. **紀錄列表的欄位顯示與右側排版（`pages/records.vue`）**：
   - 每列右側 `.row-trail` 為 `[金額] [編輯]`，兩者緊接、不留占位槽位；編輯鈕 44px、圖示 20px，內距即為與金額的間距。
   - **類別行**（`listFieldValues()`）：只顯示 `field_type = 'select'` 且「列表顯示」開啟的欄位，有值時依欄位順序以 ` · ` 接在類別後（例：`飲料 · 街口支付 · 全家`），每個值超過 10 字截斷加「…」。`.row-cat` 為 `nowrap`＋`ellipsis`，375px 寬度不換行。欄位名稱上限 6 字。
   - **文字欄位**（備註、說明、備忘錄等所有 `text` 欄位）一律不在列表顯示，只在 `EditSheet.vue` 查看與修改；編輯面板顯示所有現存欄位，含列表隱藏的欄位。
   - 頂部總金額右側的「欄位設定」按鈕：36px 圓形透明按鈕、Lucide `SlidersHorizontal` 18px、`var(--text-soft)`，開啟 `CustomFieldsModal.vue`。
5. **自訂欄位元件**：
   - `CustomFieldsModal.vue`（欄位設定）與 `CustomFieldEditor.vue`（新增／編輯欄位）：遮罩 `var(--overlay)`＋`blur(4px)`、卡片 `var(--surface-solid)`＋`var(--radius-lg)`＋`var(--shadow-modal)`、最大寬度 382px。
   - 列表顯示開關：40×24px（`component.toggle`），開 `var(--accent)`、關 `var(--disabled)`。
   - 單選選項一律為可換行 pill（`flex-wrap`、間距 8px、`var(--radius-pill)`、`1px solid var(--border-accent)`、`var(--size-label)`），選中為 `var(--accent)` 底白字；文字欄位用 16px 輸入框（`var(--size-input)`）。
   - 編輯面板的單選欄位在 pill 下方加一個自由輸入框（`.field-free-input`）：沿用 16px 輸入框樣式，`margin-top: 8px`、`padding: 8px 14px`、虛線框，placeholder「其他（可自由輸入）…」；值是選項時輸入框為空，輸入文字時 pill 取消選取。
   - 列表隱藏的欄位在編輯面板標籤後加「列表隱藏」小標籤（pill、`var(--border)` 底、`var(--text-soft)` 字）。
   - 「新增欄位」確認頁沿用 `pages/record.vue` 的「當前紀錄」版型（同一張卡片樣式、底部 × 與橘色 ✓），卡片右側的編輯圖示與紀錄列一致（44px、`var(--accent)`）。
   - 刪除欄位的二次確認在彈窗內展開（不用 `window.confirm`），刪除鈕 `var(--destructive)`。
   - 首頁模糊意圖提問（`pages/index.vue` `.intent-card`）：遮罩 `var(--overlay)`、卡片 `var(--surface-solid)`＋`var(--radius-lg)`、問句 `var(--size-body)`；左鈕「重新輸入消費」為 accent 外框 pill，右鈕「前往新增欄位」為 accent 實心 pill。

6. **輸入提示與日期**：
   - 輪播邏輯在 `composables/useHintRotation.ts`，首頁（`.input-hint`）與紀錄頁底部輸入框（`.bar-hint`）共用，紀錄頁使用首頁紀錄 Tab 同一份清單。
   - 首頁輪播提示（`pages/index.vue` `.input-hint`）：疊在輸入框上的文字（原生 placeholder 無法淡入淡出），`var(--size-body)`、`var(--text-soft)`、字重 300、行高 1.3，最多兩行（375px 一行約 13 字）。每 3.5 秒切換，`opacity var(--duration-slow)` 淡出再淡入；聚焦、已有文字、輸入法組字中或查詢中停止輪播；`prefers-reduced-motion` 時不做過渡。句子由 `constants/inputHints.ts` 依 Tab 與現存自訂欄位組裝。
   - 確認頁（`components/RecordTable.vue`）：整批都不是今天時，資訊區日期改為 `2026-12-29（昨天）`，`var(--accent)`、字重 500；多筆日期不同時，非今天的那幾筆在類別下方加一行 `var(--size-label)` accent 日期，點擊開啟編輯面板。
   - 編輯面板（`EditSheet.vue`）「消費日期」：原生 `<input type="date">`，沿用 `.edit-field input` 樣式（16px），最小高度 44px、文字靠左，不可選未來日期。

7. **固定支出（Phase 1）**：
   - 紀錄頁頂部入口（`pages/records.vue` `.recurring-btn`）：放在總金額右側、欄位設定按鈕左邊；28px 高 pill、`1px solid var(--border-accent)`、透明底、`var(--size-label)`，Lucide `Repeat` 14px＋「固定支出」，有啟用中規則時加數量「固定支出 (2)」並改為 `var(--accent)` 字色。
   - 管理彈窗（`components/RecurringExpensesModal.vue`）：沿用自訂欄位彈窗規格（遮罩 `var(--overlay)`＋`blur(4px)`、`var(--surface-solid)`、`var(--radius-lg)`、`var(--shadow-modal)`、最大寬度 382px）。每列為摘要「Netflix · $390 · 每月 5 號」＋第二行類別與欄位值、啟用開關（`component.toggle`）、編輯與刪除圖示；暫停的規則摘要改為 `var(--text-soft)`、第二行顯示「已暫停」。刪除二次確認在列內展開。
   - 新增／編輯表單疊在管理彈窗上（z-index 400）：品項、金額與每月扣款日（同一列）、類別（原生 `select`），自訂欄位比照編輯面板（單選 pill＋自由輸入框、文字欄位輸入框），輸入框一律 16px、最小高度 44px。
   - 對話建立的確認卡片（`pages/record.vue?mode=recurring`）：沿用「新增欄位」確認卡片版型，每列為「品項 · $金額」、第二行類別與欄位值、第三行「每月 [N 號 ▾] 扣款」（原生 `select`，16px）；缺扣款日時後方加 `var(--accent)` 字重 500 的「請確認扣款日」，調整後消失。卡片右側編輯圖示開啟 `RecurringEditor.vue`（與管理彈窗共用的表單）。
   - 自動入帳的消費在紀錄頁與查詢結果頁第二行最後加 ` · ↻`（`recordSubtitle()` 第 4 個參數），沿用第二行的 `var(--text-soft)`，不影響右側金額。

8. **錯誤提示框（`fixed` 定位）**：`.query-error-toast`（首頁）、`.save-error-toast`（確認頁）、`.parse-error-toast`（紀錄頁）的寬度上限一律 `min(calc(100vw - 48px), 382px)`，等於主容器 430px 左右各留 24px；`white-space: normal`＋`overflow-wrap: anywhere` 讓長句換行。fixed 定位以視窗為準，只寫 `calc(100% - 48px)` 在桌機會超出主畫面。

---

## 四、允許保留的 Hardcoded 例外清單
以下特定情境因技術或動畫限制，允許不透過 `tokens.json` 變數引用（其餘一律視為違規）：
1. `layouts/default.vue` 內動態光球（Animation orb）的 `@keyframes` `rgba` 漸層色。
2. 微互動 hover 或背景淡色染（`rgba(224, 122, 79, 0.08 / 0.1 / 0.15)`）。
3. 內嵌 `<svg>` 的 `fill` 屬性色碼（`#E07A4F`、`#90C8A0`），因部分 SVG 行內樣式無法解析 CSS variables。
4. 數據條底色 `#e0ccba`（依 `docs/DECISIONS.md` 規格保留）與比例條背景 `#E8E0D8`。

---

## 五、視覺調整與防飄移 SOP（Claude Design / 截圖修改流程）
當透過截圖、口述指令或外部工具（如 Claude Design 轉 `pen.dev`）調整介面時，必須嚴格執行以下四步驟，防止設計規則飄移：

1. **比對與收斂（防飄移攔截）**：
   - 外部工具匯入的數值（如相近的橘色 `#EC844C`、圓角 `20px` 或 `22px`、字級 `11px` 或 `13px`），**在寫入程式碼前必須強制對齊 `tokens.json` 既有標準值**（例如統一收斂為 `#E07A4F`、`16px`/`24px`、`12px`/`14px`）。
2. **先改 Token，再改元件（SSOT 原則）**：
   - 若確實需要調整視覺數值或新增樣式變體，**必須先修改根目錄 `tokens.json`**，確認 `primitive` 與 `semantic` 層級定義完整後，才更新對應 `.vue` 元件引用。
3. **執行自動化防呆檢查**：
   - 每次修改樣式或元件後，執行 `node Skills/dev/scan-hardcoded-values.js`（或對應 npm script），掃描 `pages/` 與 `components/` 是否出現未列入第四節例外清單的寫死色碼與字級。
   - 腳本每次執行時動態讀取 `tokens.json` 比對，報告分三區：❌ 違規（附建議 token）、⚠️ 需決策（頁面自帶光球色）、ℹ️ 提示（圓角不在 token 內，不計違規）。有違規時結束代碼為 `1`，可接 pre-commit / CI。
   - 加上 `--verbose`（`node Skills/dev/scan-hardcoded-values.js --verbose`）可額外列出被第四節白名單排除的每一筆（標註命中 W1–W4 哪一條），用於確認白名單沒有誤放真正的違規。
4. **同步更新修訂紀錄**：
   - 若本次調整涉及新增 Token 或修改設計規範，任務結束前必須在下方「修訂紀錄」追加一行說明。

---

## 修訂紀錄（Revision Log）
- **2026-12-31**：第三節第 6、7 點補輪播共用與固定支出確認卡片；新增第 8 點錯誤提示框寬度上限（修正在桌機超出主畫面）。
- **2026-12-30**：第三節新增第 7 點「固定支出」：紀錄頁入口按鈕、管理彈窗與編輯表單、自動入帳紀錄的 ↻ 標記。
- **2026-12-30**：第三節查詢結果頁規格新增明細第二行（`.item-cat`）與紀錄頁共用欄位外顯規則、單行截斷。
- **2026-12-30**：第三節第 5 點新增編輯面板單選欄位的自由輸入框與「列表隱藏」標籤。
- **2026-12-30**：第三節第 4 點改寫：紀錄列表只在類別行顯示「列表顯示」開啟的單選欄位，文字欄位只在編輯面板；移除右側筆記槽位、氣泡與 token `component.record-row.info-slot-width`／`info-slot-gap`（`main.css` 的 `--record-info-slot`／`--record-info-gap` 一併移除）。
- **2026-12-30**：第三節新增第 6 點（首頁輪播提示、確認頁與編輯面板的日期）；`main.css` 新增 `--duration-slow`（對應既有 `primitive.duration.slow` 0.5s）。
- **2026-12-25**：從舊版 `CLAUDE.md` 抽離視覺規範並建立初版 `Skills/dev/design-system.md`，確立 `tokens.json` 單一事實來源、查詢結果頁鎖定規格及外部設計防飄移收斂 SOP。
- **2026-12-25**：`scan-hardcoded-values.js` 改為動態讀取 `tokens.json` 並內建第四節白名單，第五節補 `--verbose` 用法；新增字級 CSS 變數（`--size-*`）並於第二節明訂引用方式；第三節查詢結果頁字級規格由「全頁統一 12px」更正為「明細列表與說明文字統一 12px」，與實際畫面一致。
- **2026-12-29**：Phase 2 驗收修正：紀錄列表 Info 圖示改為 `StickyNote`，右側三欄改以 `.row-trail`＋`--record-info-gap`（新增 token `component.record-row.info-slot-gap`）讓圖示左右留白等寬；新增欄位分流規格（短屬性同行、備註類收進筆記圖示）與首頁模糊意圖提問樣式。
- **2026-12-29**：Phase 2 動態欄位 UI：`tokens.json` 新增 `semantic.color.overlay`、`component.record-row.info-slot-width`、`component.toggle`（`main.css` 對應 `--overlay`、`--record-info-slot`）；第三節新增第 4 點「紀錄列表右側固定槽位」與第 5 點「自訂欄位元件」規格。
- **2026-12-28**：第三節查詢結果頁鎖定規格新增「推理總結 `.qr-insight`」與「反問快捷選項 `.qr-clarify`／`.qr-chip`」的樣式規範（步驟 D）。
