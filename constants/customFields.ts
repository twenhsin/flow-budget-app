/**
 * 動態欄位系統：前後端共用的定義與領域邊界護欄（確定性，不經過 AI）
 * 規格：Skills/product/ai-prompt-builder.md 第二節第 5 點
 * - 自訂欄位只能記錄「消費附加屬性」（支付方式、消費地點、備註…），不可改變交易性質
 * - 每人最多 3 個；custom_data 的 key 一律是欄位 id（決策 A）
 */

export type CustomFieldType = 'text' | 'select'

export interface CustomField {
  id: string
  name: string
  field_type: CustomFieldType
  options: string[]
  /** 僅控制紀錄列表是否顯示 Info 圖示；隱藏的欄位 AI 照常萃取、表單與查帳照常使用（決策 B） */
  is_visible: boolean
  sort_order: number
}

/** 建立前的欄位提案（尚無 id） */
export type CustomFieldDraft = Pick<CustomField, 'name' | 'field_type' | 'options'>

export const MAX_CUSTOM_FIELDS = 3
/** 欄位名稱上限 6 字：紀錄列表與 Info 氣泡在 375px 窄螢幕不換行 */
export const FIELD_NAME_MAX = 6
export const FIELD_OPTION_MAX = 10
export const FIELD_OPTIONS_LIMIT = 8
export const FIELD_VALUE_MAX = 50
/** 紀錄列表類別同行顯示的欄位值上限（超過截斷加「…」，完整內容收在筆記圖示氣泡） */
export const FIELD_INLINE_MAX = 10

// 會改變交易性質（收入、資產）的詞：一律攔截
const INCOME_RE = /收入|進帳|入帳|薪水|薪資|月薪|年薪|工資|獎金|存款|儲蓄|存錢|餘額|資產|淨值|負債|收款|股息|利息|分紅|退款/
// Filo 內建欄位（金額、品項、類別、日期）的常見說法
const BUILTIN_NAMES = ['金額', '價格', '價錢', '花費', '費用', '品項', '項目', '名稱', '品名', '消費名稱', '類別', '分類', '種類', '日期', '時間', '消費日期']

export const FIELD_REJECT_INCOME = 'Filo 專注於消費支出追蹤，暫不支援收入或資產類欄位；建議可新增「支付方式」、「消費地點」或「備註」等消費屬性欄位。'

export type FieldRejectReason = 'income' | 'builtin' | 'limit' | 'duplicate' | 'invalid'

/** 建欄位指令的解析結果（/api/field-command 與查詢 Tab 的 field_command 共用） */
export type FieldCommandResult =
  | { status: 'proposal'; field: CustomFieldDraft }
  | { status: 'rejected'; reason: FieldRejectReason; message: string }

export type FieldCheckResult =
  | { ok: true; field: CustomFieldDraft }
  | { ok: false; reason: FieldRejectReason; message: string }

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase()

/** 欄位名稱清理：去引號、去尾端「欄位」與「的」 */
export function cleanFieldName(raw: string): string {
  return String(raw ?? '')
    .replace(/[「」『』"'“”‘’]/g, '')
    .replace(/(的)?(欄位|欄)$/, '')
    .trim()
}

/** 選項清理：去空白與重複，每個最多 10 字，最多 8 個 */
export function cleanFieldOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const o of raw) {
    const v = typeof o === 'string' ? o.replace(/[「」"']/g, '').trim() : ''
    if (!v || v.length > FIELD_OPTION_MAX || out.some(x => norm(x) === norm(v))) continue
    out.push(v)
    if (out.length >= FIELD_OPTIONS_LIMIT) break
  }
  return out
}

/** 是否含收入／資產類詞彙（欄位名稱或任一選項） */
export const isIncomeLike = (text: string) => INCOME_RE.test(text)

/**
 * 首頁輸入是否為「建立欄位」指令：須同時有「欄位」與新增類動詞，且不是刪除／關閉。
 * 一般記帳（「午餐 150 刷卡」）不含「欄位」，不會被誤判；查詢句（含多少、哪些、查、看…）也不算。
 */
export function detectFieldCommand(text: string): boolean {
  const t = String(text ?? '')
  // 新增類動詞須在「欄位」前 12 字內（中間不跨標點）；含查詢語氣的句子（「備註欄位寫請同事的花多少」）不算
  return /(新增|增加|加入|加上|加|建立|建|開|設定|設|想要|要)[^，,。？?！!]{0,12}欄位/.test(t)
    && !/(刪除|刪掉|移除|關閉|隱藏|改名)/.test(t)
    && !/(多少|哪些|哪幾|哪一|查|列出|看|花了|總共)/.test(t)
}

/**
 * 欄位提案的確定性檢查（建立前、確認卡片編輯後、server 回傳前都會跑）
 * 收入類 → 攔截；內建欄位 → 提示已內建；超過 3 個、名稱重複 → 提示
 */
export function checkFieldDraft(draft: { name?: unknown; field_type?: unknown; options?: unknown }, existing: Pick<CustomField, 'name'>[]): FieldCheckResult {
  const name = cleanFieldName(typeof draft.name === 'string' ? draft.name : '')
  const options = cleanFieldOptions(draft.options)

  if (isIncomeLike(name) || options.some(isIncomeLike)) return { ok: false, reason: 'income', message: FIELD_REJECT_INCOME }
  if (!name || name.length > FIELD_NAME_MAX) {
    return { ok: false, reason: 'invalid', message: `欄位名稱需為 1～${FIELD_NAME_MAX} 個字，例如「新增備註欄位」。` }
  }
  if (BUILTIN_NAMES.some(b => norm(b) === norm(name))) {
    return { ok: false, reason: 'builtin', message: `金額、品項、類別、日期是 Filo 內建欄位，不需要另外新增；可以新增「支付方式」、「消費地點」或「備註」等消費屬性欄位。` }
  }
  if (existing.some(f => norm(f.name) === norm(name))) return { ok: false, reason: 'duplicate', message: `已經有「${name}」欄位了。` }
  if (existing.length >= MAX_CUSTOM_FIELDS) {
    return { ok: false, reason: 'limit', message: `自訂欄位最多 ${MAX_CUSTOM_FIELDS} 個，已達上限；可以到紀錄頁的欄位設定刪除不需要的欄位。` }
  }

  // 單選卻沒有任何選項時，改為文字欄位（之後可在確認卡片或欄位設定補選項）
  const field_type = draft.field_type === 'select' && options.length ? 'select' : 'text'
  return { ok: true, field: { name, field_type, options: field_type === 'select' ? options : [] } }
}

/**
 * 首頁「紀錄」輸入的模糊意圖：沒有金額、但像是「新增／增加／建立＋屬性詞」（「增加消費地點」）
 * 回傳屬性詞（可能的欄位名稱），不是則回傳 null。含「欄位」的明確指令由 detectFieldCommand() 處理。
 */
export function detectFieldIntent(text: string): string | null {
  const t = String(text ?? '').trim()
  if (!t || /[0-9０-９]/.test(t) || /欄位/.test(t)) return null
  const m = t.match(/^(?:請|幫我|我想|我要|想)?(?:新增|增加|建立|加入|設定)(?:一個|一組|個)?\s*[「『"]?([^\s，,。！!？?「」『』"]{2,6})[」』"]?$/)
  return m ? m[1] : null
}

/** 備註類欄位（或其他長文字）：不印在紀錄列表的類別同行，收在右側筆記圖示 */
const NOTE_NAME_RE = /備註|筆記|註記|說明|心得|memo|note/i
export const isNoteField = (f: Pick<CustomField, 'name' | 'field_type'>) => f.field_type === 'text' && NOTE_NAME_RE.test(f.name)

export interface FieldDisplay {
  /** 類別同行顯示的短屬性值（已截斷） */
  inline: string[]
  /** 筆記圖示氣泡的內容：備註類欄位＋被截斷的短屬性（完整值） */
  notes: { name: string; value: string }[]
}

/**
 * 紀錄列表的自訂欄位分流（只看「列表顯示」開啟的現存欄位，決策 B／C）
 * 單選與一般文字欄位 → 類別同行（超過 FIELD_INLINE_MAX 字截斷）；備註類 → 筆記圖示
 */
export function splitFieldDisplay(data: unknown, fields: CustomField[]): FieldDisplay {
  const live = liveCustomData(data, fields)
  const out: FieldDisplay = { inline: [], notes: [] }
  for (const f of fields) {
    const v = live[f.id]?.trim()
    if (!f.is_visible || !v) continue
    if (isNoteField(f)) {
      out.notes.push({ name: f.name, value: v })
      continue
    }
    const chars = [...v]
    if (chars.length > FIELD_INLINE_MAX) {
      out.inline.push(`${chars.slice(0, FIELD_INLINE_MAX).join('')}…`)
      out.notes.push({ name: f.name, value: v })
    }
    else out.inline.push(v)
  }
  return out
}

// ─── 單選選項的常用簡稱 ────────────────────────────────────────────────────────

// 同義說法群組（比對時忽略大小寫與空白）：命中群組內任一說法，就對齊到使用者設定的選項
const OPTION_ALIAS_GROUPS = [
  ['信用卡', '刷卡', '刷信用卡'],
  ['現金', '付現'],
  ['街口', '街口支付'],
  ['linepay', 'line pay'],
  ['applepay', 'apple pay'],
  ['台灣pay', 'taiwanpay'],
  ['悠遊付', '悠遊卡'],
]
const keyOf = (s: string) => String(s ?? '').replace(/\s+/g, '').toLowerCase()

/** 選項的所有比對鍵：原文、去掉「支付／付款」字尾（剩 2 字以上）、所屬同義群組的其他說法 */
export function optionKeys(option: string): string[] {
  const base = keyOf(option)
  const keys = new Set([base])
  const short = base.replace(/(支付|付款)$/, '')
  if (short !== base && [...short].length >= 2) keys.add(short)
  for (const group of OPTION_ALIAS_GROUPS) {
    const g = group.map(keyOf)
    if (g.some(k => keys.has(k))) g.forEach(k => keys.add(k))
  }
  return [...keys]
}

/** 值（或其常用簡稱）對齊到選項原文：「街口」→「街口支付」、「信用卡」→「刷卡」、「LinePay」→「Line Pay」；對不到回傳 null */
export function matchOption(value: string, options: string[]): string | null {
  const k = keyOf(value)
  if (!k) return null
  return options.find(o => keyOf(o) === k) ?? options.find(o => optionKeys(o).includes(k)) ?? null
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 比對鍵 → 允許字間有空白、不分大小寫的 regex 片段（「linepay」可命中「Line Pay」） */
export const optionKeyPattern = (key: string) => [...key].map(escapeRe).join('\\s*')

/**
 * 品項頭尾連寫的單選選項（「沙士街口」「街口沙士」）：回傳 { option, rest }，rest 為剝離後的品項；
 * 只看頭尾、剝離後至少留 2 字（「現金卡」不拆成「卡」），避免誤拆品項中間的字
 */
export function findOptionAtEdge(name: string, options: string[]): { option: string; rest: string } | null {
  const candidates = options.flatMap(o => optionKeys(o).map(k => ({ o, k }))).sort((a, b) => b.k.length - a.k.length)
  for (const { o, k } of candidates) {
    const p = optionKeyPattern(k)
    for (const re of [new RegExp(`^\\s*${p}[\\s:：,，、]*`, 'i'), new RegExp(`[\\s:：,，、]*${p}\\s*$`, 'i')]) {
      const rest = name.replace(re, '').trim()
      if ([...rest].length >= 2 && rest !== name.trim()) return { option: o, rest }
    }
  }
  return null
}

/** 只保留現存欄位的值（決策 C：刪除欄位後舊值留在資料庫，但畫面與 AI 一律忽略） */
export function liveCustomData(data: unknown, fields: Pick<CustomField, 'id'>[]): Record<string, string> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  const out: Record<string, string> = {}
  for (const f of fields) {
    const v = (data as Record<string, unknown>)[f.id]
    if (typeof v === 'string' && v.trim()) out[f.id] = v
  }
  return out
}
