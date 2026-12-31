/**
 * 固定支出（週期性自動記帳）的規則邏輯：純函式，前端入帳引擎與測試共用
 * 資料表：supabase/migrations/005_recurring_expenses.sql
 *
 * 入帳條件：啟用中、本月還沒處理過（last_triggered_month !== 本月），且今天 >= 本月扣款日
 * - 扣款日超過當月天數時對齊月底（每月 31 號 → 2 月 28／29 號）
 * - 新建或恢復啟用時，本月扣款日已過 → 本月不補扣（last_triggered_month 設為本月），從下月開始
 * - 只處理「本月」：長時間沒開 App 時，之前漏掉的月份不補記
 */

export interface RecurringRule {
  id: string
  user_id?: string
  item: string
  amount: number
  category: string
  day_of_month: number
  custom_data: Record<string, string>
  is_active: boolean
  last_triggered_month: string | null
  created_at?: string
}

export type RecurringDraft = Pick<RecurringRule, 'item' | 'amount' | 'category' | 'day_of_month' | 'custom_data'>

export const RECURRING_ITEM_MAX = 30
export const RECURRING_AMOUNT_MAX = 10_000_000

const pad = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD' → 'YYYY-MM' */
export const monthOf = (date: string) => date.slice(0, 7)

/** 該月實際扣款日（YYYY-MM-DD）：扣款日超過當月天數時對齊月底 */
export function chargeDate(month: string, dayOfMonth: number): string {
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${month}-${pad(Math.min(Math.max(1, dayOfMonth), lastDay))}`
}

/**
 * 建立規則、恢復啟用或修改扣款日時，本月要不要略過
 * 本月扣款日已經過去（不含今天）→ 回傳本月（寫入 last_triggered_month，本月不補扣）；否則回傳 null（到日正常入帳）
 */
export function skipMonthIfPast(dayOfMonth: number, today: string): string | null {
  const month = monthOf(today)
  return today > chargeDate(month, dayOfMonth) ? month : null
}

export interface DueCharge {
  rule: RecurringRule
  /** 入帳月份 YYYY-MM */
  month: string
  /** 消費日期（該月扣款日）YYYY-MM-DD */
  date: string
}

/** 今天該入帳的規則（每條規則最多一筆、只看本月） */
export function dueCharges(rules: RecurringRule[], today: string): DueCharge[] {
  const month = monthOf(today)
  return rules
    .filter(r => r.is_active && r.last_triggered_month !== month)
    .map(rule => ({ rule, month, date: chargeDate(month, rule.day_of_month) }))
    .filter(c => today >= c.date)
}

/** 列表摘要：Netflix · $390 · 每月 5 號 */
export const recurringSummary = (r: Pick<RecurringRule, 'item' | 'amount' | 'day_of_month'>) =>
  `${r.item} · $${r.amount.toLocaleString('en-US')} · 每月 ${r.day_of_month} 號`

export type RecurringCheck = { ok: true; draft: RecurringDraft } | { ok: false; message: string }

/** 規則驗證（建立與編輯共用） */
export function checkRecurringDraft(d: Partial<RecurringDraft>, categories: string[]): RecurringCheck {
  const item = String(d.item ?? '').trim()
  if (!item) return { ok: false, message: '請輸入品項名稱。' }
  if ([...item].length > RECURRING_ITEM_MAX) return { ok: false, message: `品項名稱最多 ${RECURRING_ITEM_MAX} 字。` }
  const amount = Number(d.amount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > RECURRING_AMOUNT_MAX) return { ok: false, message: '金額請輸入正整數。' }
  const day = Number(d.day_of_month)
  if (!Number.isInteger(day) || day < 1 || day > 31) return { ok: false, message: '扣款日請選 1～31 號。' }
  const category = String(d.category ?? '')
  if (!categories.includes(category)) return { ok: false, message: '請選擇類別。' }
  const custom_data: Record<string, string> = {}
  for (const [k, v] of Object.entries(d.custom_data ?? {})) if (typeof v === 'string' && v.trim()) custom_data[k] = v.trim()
  return { ok: true, draft: { item, amount, category, day_of_month: day, custom_data } }
}

// ─── 入帳引擎 ────────────────────────────────────────────────────────────────

export interface RecurringExpenseRow {
  name: string
  amount: number
  category: string
  user_id: string
  custom_data: Record<string, string>
  recurring_id: string
  recurring_month: string
  /** 消費日期：該月扣款日（created_at 由呼叫端依時區換算） */
  date: string
}

/** 資料存取介面：正式環境為 Supabase，測試為記憶體 */
export interface RecurringStore {
  /** 寫入消費紀錄；同一規則同一月份已存在（資料庫唯一索引）回傳 'duplicate' */
  insertExpense(row: RecurringExpenseRow): Promise<'ok' | 'duplicate' | 'error'>
  /** 更新規則的 last_triggered_month */
  markTriggered(ruleId: string, month: string): Promise<boolean>
}

/**
 * 執行今天該入帳的規則（可重複呼叫、多裝置同時執行也安全）：
 * 1. 先寫消費紀錄：資料庫唯一索引（recurring_id＋recurring_month）保證同月只有一筆，已存在視為已入帳
 * 2. 再更新 last_triggered_month：失敗也沒關係，下次執行時步驟 1 回 duplicate，再補更新
 * liveFieldIds：現存欄位，規則裡已刪除欄位的預設值不寫入（決策 C）
 */
export async function runRecurringCharges(opts: {
  rules: RecurringRule[]
  today: string
  userId: string
  store: RecurringStore
  liveFieldIds?: string[]
}): Promise<{ charged: DueCharge[]; failed: DueCharge[] }> {
  const { rules, today, userId, store, liveFieldIds } = opts
  const charged: DueCharge[] = []
  const failed: DueCharge[] = []
  for (const c of dueCharges(rules, today)) {
    const custom_data = Object.fromEntries(Object.entries(c.rule.custom_data ?? {})
      .filter(([k, v]) => typeof v === 'string' && v && (!liveFieldIds || liveFieldIds.includes(k))))
    const result = await store.insertExpense({
      name: c.rule.item,
      amount: c.rule.amount,
      category: c.rule.category,
      user_id: userId,
      custom_data,
      recurring_id: c.rule.id,
      recurring_month: c.month,
      date: c.date,
    })
    if (result === 'error') {
      failed.push(c)
      continue
    }
    await store.markTriggered(c.rule.id, c.month)
    c.rule.last_triggered_month = c.month
    if (result === 'ok') charged.push(c)
  }
  return { charged, failed }
}

// ─── 對話建立固定支出（Phase 2） ──────────────────────────────────────────────

/** 目前只支援每月；每年、每週等週期一律攔截（不可硬塞成每月） */
export const RECURRING_UNSUPPORTED_MESSAGE = '目前固定支出只支援「每月」週期，每年、每週等週期還不支援。可以先用一般記帳記下這筆，或改設為每月固定支出。'

// 每月：每月、每個月、每一個月、月繳、月扣（「每月固定」也算）
const MONTHLY_RE = /每一?個?月(?:固定)?(?:扣款|扣|繳)?|月繳|月扣/g
// 尚未支援的週期（「每日C」是果汁品牌，不算）
const UNSUPPORTED_RE = /每一?(?:年|週|周|星期|禮拜|天|季)|每日(?![Cc])|每(?:兩|二|三|半)個?(?:月|年)|隔月|年繳|年費|季繳|週繳/
const CN_DIGITS: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const DAY_RE = /([0-9０-９]{1,2}|[一二三四五六七八九十廿]{1,3})\s*(?:號|日)/

/** 中文數字 1～31（十五、二十、廿五、三十一） */
function cnNumber(s: string): number | null {
  if (/^[0-9０-９]+$/.test(s)) return Number(s.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)))
  const t = s.replace('廿', '二十')
  const m = t.match(/^([一二三]?)(十?)([一二三四五六七八九]?)$/)
  if (!m || (!m[2] && (m[1] || !m[3]))) return null
  return (m[2] ? (m[1] ? CN_DIGITS[m[1]] : 1) * 10 : 0) + (m[3] ? CN_DIGITS[m[3]] : 0)
}

export type RecurringIntent =
  | { kind: 'none' }
  | { kind: 'unsupported' }
  /** day 為 null：只說「每月」沒說幾號，確認卡片要請使用者確認扣款日 */
  | { kind: 'monthly'; day: number | null; rest: string }

/**
 * 偵測固定支出語句（確定性，不經 AI）：
 * 「每月 5 號 Netflix 390」→ monthly 5，rest「Netflix 390」；「每月worldgym 1299」→ monthly null；「每年 12 月…」→ unsupported
 * rest 是去掉週期與扣款日後的句子，交給一般記帳解析取出品項、金額、類別與自訂欄位
 */
export function detectRecurringIntent(text: string): RecurringIntent {
  if (UNSUPPORTED_RE.test(text)) return { kind: 'unsupported' }
  if (!new RegExp(MONTHLY_RE.source).test(text)) return { kind: 'none' }
  let rest = text.replace(MONTHLY_RE, ' ')
  let day: number | null = null
  const m = rest.match(DAY_RE)
  if (m) {
    const n = cnNumber(m[1])
    if (n !== null && n >= 1 && n <= 31) {
      day = n
      rest = rest.replace(m[0], ' ')
    }
  }
  rest = rest.replace(/^[\s,，、:：的]+|[\s,，、:：]+$/g, '').replace(/\s+/g, ' ')
  return { kind: 'monthly', day, rest }
}
