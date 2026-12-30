import {
  checkFieldDraft,
  cleanFieldOptions,
  FIELD_NAME_MAX,
  FIELD_REJECT_INCOME,
  FIELD_VALUE_MAX,
  findOptionAtEdge,
  isIncomeLike,
  matchOption,
  optionKeyPattern,
  optionKeys,
  MAX_CUSTOM_FIELDS,
  type CustomField,
  type CustomFieldDraft,
  type FieldCommandResult,
} from '../../constants/customFields'
import { normalizeEntry } from './entryMath'
import { SYSTEM_GUARD, type UserContext } from './promptBuilder'

/**
 * 動態欄位系統（Skills/product/ai-prompt-builder.md 第二節第 5 點）
 * - 撈取使用者已建欄位，注入記帳解析與查帳 Prompt
 * - 首頁「建立欄位」指令的解析（GPT 萃取 → 確定性護欄）
 * - AI 萃取的欄位值驗證（單選須為選項之一、文字須出現在原文）
 */

// ─── 撈取已建欄位 ─────────────────────────────────────────────────────────────

/** 前端傳入的欄位定義（訪客 localStorage）只接受格式正確的前 3 個 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function sanitizeFields(raw: any): CustomField[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(f => typeof f?.id === 'string' && f.id && typeof f?.name === 'string' && f.name.trim())
    .slice(0, MAX_CUSTOM_FIELDS)
    .map((f, i) => {
      const options = cleanFieldOptions(f.options)
      const field_type = f.field_type === 'select' && options.length ? 'select' as const : 'text' as const
      return {
        id: f.id.slice(0, 64),
        name: f.name.trim().slice(0, FIELD_NAME_MAX),
        field_type,
        options: field_type === 'select' ? options : [],
        is_visible: f.is_visible !== false,
        sort_order: typeof f.sort_order === 'number' ? f.sort_order : i,
      }
    })
}

/** 登入者從 user_custom_fields 撈；訪客（或撈取失敗）改用前端傳入的 localStorage 欄位 */
export async function getCustomFields(ctx: UserContext, clientFields: unknown = []): Promise<CustomField[]> {
  if (ctx.client && ctx.userId) {
    const { data, error } = await ctx.client
      .from('user_custom_fields')
      .select('id, name, field_type, options, is_visible, sort_order')
      .eq('user_id', ctx.userId)
      .order('sort_order', { ascending: true })
    if (!error && Array.isArray(data)) return sanitizeFields(data)
    if (error) console.error('[customFields] 撈取欄位失敗:', error)
  }
  return sanitizeFields(clientFields)
}

// ─── 記帳解析：欄位值驗證 ──────────────────────────────────────────────────────

const compact = (s: string) => normalizeEntry(s).replace(/\s+/g, '').toLowerCase()

/**
 * AI 輸出的 custom（key 為欄位名稱）→ custom_data（key 為欄位 id）
 * - 單選（常用選項＋自由輸入）：命中選項或其常用簡稱時存選項原文（「街口」→「街口支付」）；
 *   不在選項中、但原文確實寫了這個詞（「咖啡50街口全家」的「全家」）時保留原文；
 *   是其他單選欄位的選項、等於品項名稱、或只是數字時丟棄（防止 AI 把支付方式或品項塞進地點）
 * - 文字：必須出現在使用者原文中，否則丟棄（防止 AI 編造備註）
 */
export function extractCustomData(aiCustom: unknown, input: string, fields: CustomField[], itemName = ''): Record<string, string> {
  if (!aiCustom || typeof aiCustom !== 'object' || Array.isArray(aiCustom)) return {}
  const src = aiCustom as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const f of fields) {
    const raw = src[f.name] ?? src[f.id]
    if (typeof raw !== 'string' || !raw.trim()) continue
    // AI 偶爾把欄位名稱一起抄進值（「備註請同事」「備註：請同事」）
    const value = raw.trim().replace(new RegExp(`^${f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:：]?\\s*`), '').trim().slice(0, FIELD_VALUE_MAX)
    if (!value) continue
    if (f.field_type === 'select') {
      const hit = matchOption(value, f.options)
      if (hit) out[f.id] = hit
      else if (isGroundedFreeValue(value, input, itemName, fields.filter(o => o.id !== f.id))) out[f.id] = value
    }
    else if (compact(input).includes(compact(value))) {
      out[f.id] = value
    }
  }
  return out
}

/** 單選欄位的自由值：原文有寫、不是數字、不是品項本身、也不是其他單選欄位的選項 */
function isGroundedFreeValue(value: string, input: string, itemName: string, others: CustomField[]): boolean {
  const v = compact(value)
  if (!v || /^[\d.+\-*/]+$/.test(v) || !compact(input).includes(v)) return false
  if (itemName && compact(itemName) === v) return false
  return !others.some(o => o.field_type === 'select' && matchOption(value, o.options))
}

// 介系詞只在緊接著被移除的欄位值時一起移除（「在momo」整段拿掉，「到府清潔」不受影響）
const PREP = '(?:在|於|去|到)?\\s*'
// 句首購買動詞（「購買掃地機器人」→「掃地機器人」）；單獨的「買」只在剩餘 3 字以上時移除，保留「買菜」
const LEAD_BUY_RE = /^(?:購買|購入|買了)\s*/
const LEAD_BUY_SHORT_RE = /^買\s*(?=\S{3,})/
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * AI 沒填、但品項頭尾連寫了單選選項（「沙士街口」「可樂街口」，選項為「街口支付」）：
 * 由程式補上欄位值並剝離，還原乾淨品項（剝離後至少留 2 字）
 */
export function fillOptionsFromName(name: string, customData: Record<string, string>, fields: CustomField[]): { name: string; custom_data: Record<string, string> } {
  let out = name
  const custom_data = { ...customData }
  for (const f of fields) {
    if (f.field_type !== 'select' || custom_data[f.id]) continue
    const hit = findOptionAtEdge(out, f.options)
    if (hit) {
      custom_data[f.id] = hit.option
      out = hit.rest
    }
  }
  return { name: out, custom_data }
}

/**
 * 品項名稱不應夾帶欄位內容（「午餐刷卡」→「午餐」、「拿鐵備註請同事」→「拿鐵」、「在momo購買掃地機器人」→「掃地機器人」、
 * 「沙士街口」（選項「街口支付」）→「沙士」）
 * 只移除本筆實際萃取到的值（單選含常用簡稱）與欄位名稱，連同前面的介系詞；本筆有萃取到欄位值時才清句首購買動詞；
 * 移除後若變成空字串則保留原名
 */
export function stripFieldText(name: string, customData: Record<string, string>, fields: CustomField[]): string {
  const hit = fields.filter(f => customData[f.id])
  if (!hit.length) return name
  let out = name
  const patterns = hit.flatMap(f => [
    ...(f.field_type === 'select' ? optionKeys(customData[f.id]).map(optionKeyPattern) : [escapeRe(customData[f.id])]),
    escapeRe(f.name),
  ]).sort((a, b) => b.length - a.length)
  for (const p of patterns) {
    const next = out.replace(new RegExp(PREP + p, 'gi'), ' ').replace(/[\s:：,，、]+/g, ' ').trim()
    if (next) out = next
  }
  out = out.replace(/\s+/g, ' ').trim().replace(LEAD_BUY_RE, '').replace(LEAD_BUY_SHORT_RE, '').trim()
  return out || name
}

/**
 * 修正記憶的品項名稱也剝掉頭尾連寫的單選選項：舊紀錄「沙士街口 → 飲料」可命中這次的「沙士」
 * （欄位上線前或清洗不完整時存下的名稱）
 */
export function normalizeMemoryNames<T extends { name: string }>(rows: T[], fields: CustomField[]): T[] {
  const selects = fields.filter(f => f.field_type === 'select')
  if (!selects.length) return rows
  return rows.map((r) => {
    let name = r.name
    for (const f of selects) name = findOptionAtEdge(name, f.options)?.rest ?? name
    return name === r.name ? r : { ...r, name }
  })
}

// ─── 建立欄位指令 ─────────────────────────────────────────────────────────────

export type { FieldCommandResult }

const VERB = '(?:幫我|請|我想|我要|想)?(?:新增|增加|加入|加上|加|建立|建|開|設定|設|想要|要)'

/** 確定性萃取（GPT 失敗時的備援）：「新增支付方式欄位，選項有現金、刷卡」 */
export function extractFieldDraft(text: string): CustomFieldDraft | null {
  const t = String(text ?? '')
  const m = t.match(new RegExp(`${VERB}(?:一個|一組|個|一)?\\s*[「『"]?([^，,。「」『』"]{1,12}?)[」』"]?\\s*(?:的)?欄位`))
  if (!m) return null
  const name = m[1].replace(/^(一個|一組|個|一)/, '').trim()
  const optMatch = t.match(/選項(?:有|是|為|包括|包含)?\s*[:：]?\s*(.+)$/)
  const options = optMatch
    ? cleanFieldOptions(optMatch[1].replace(/[。.！!]$/, '').split(/[、,，/／;；]|和|跟|或/))
    : []
  return { name, field_type: options.length ? 'select' : 'text', options }
}

export function buildFieldCommandPrompt(existing: CustomField[]): string {
  return `${SYSTEM_GUARD}
（本次任務為「建立記帳自訂欄位」，屬於記帳相關任務。）

[任務]
使用者想在記帳紀錄上新增一個自訂欄位。請從使用者訊息中萃取欄位設定。
- name：欄位名稱（${FIELD_NAME_MAX} 字內，不含「欄位」二字，例如「支付方式」「消費地點」「備註」）
- field_type：使用者有列出可選的固定選項時為 "select"，否則為 "text"
- options：select 時列出使用者提到的選項（原文寫法），text 時給 []
- 不要自行補充使用者沒提到的選項
使用者目前已有欄位：${existing.length ? existing.map(f => f.name).join('、') : '（無）'}

[輸出格式]
只回傳 JSON：{"name":"欄位名稱","field_type":"text 或 select","options":[]}`
}

/**
 * 首頁建立欄位指令 → 欄位提案或攔截訊息（不建立、不扣額度；建立由前端在使用者按 ✓ 後執行）
 * 1. 原文含收入／資產類詞彙 → 直接攔截，不呼叫 AI
 * 2. GPT 萃取欄位設定（失敗時改用確定性萃取）
 * 3. 確定性護欄：收入類、內建欄位、上限 3 個、名稱重複
 */
export async function parseFieldCommand(opts: { text: string; apiKey: string; existing: CustomField[] }): Promise<FieldCommandResult> {
  const { text, apiKey, existing } = opts
  if (isIncomeLike(text)) return { status: 'rejected', reason: 'income', message: FIELD_REJECT_INCOME }

  let draft: CustomFieldDraft | null = null
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o',
        temperature: 0,
        response_format: { type: 'json_object' },
        max_tokens: 200,
        messages: [
          { role: 'system', content: buildFieldCommandPrompt(existing) },
          { role: 'user', content: `使用者訊息：${text}` },
        ],
      }),
    })
    if (res.ok) {
      const content: string = JSON.parse(await res.text()).choices?.[0]?.message?.content ?? ''
      const p = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] ?? content)
      if (typeof p?.name === 'string' && p.name.trim()) draft = { name: p.name, field_type: p.field_type === 'select' ? 'select' : 'text', options: cleanFieldOptions(p.options) }
    }
  }
  catch (err) {
    console.error('[customFields] 欄位指令 GPT 失敗，改用確定性萃取:', err)
  }
  draft ??= extractFieldDraft(text)
  if (!draft) return { status: 'rejected', reason: 'invalid', message: '沒有看懂要新增的欄位名稱，可以試試「新增備註欄位」或「新增支付方式欄位，選項有現金、刷卡」。' }

  const check = checkFieldDraft(draft, existing)
  return check.ok ? { status: 'proposal', field: check.field } : { status: 'rejected', reason: check.reason, message: check.message }
}
