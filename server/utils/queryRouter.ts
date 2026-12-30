import { isLocationField, matchOption, type CustomField } from '../../constants/customFields'
import { buildQueryRouterPrompt, type ItemCategory } from './promptBuilder'
import { resolveTimeRange, TIME_PRESETS, type TimePreset, type TwCalendar } from './queryDates'
import type { QueryFilter, QueryPlan } from './queryExecutor'

/**
 * 查帳意圖路由（Skills/product/query-action-library.md）
 * GPT 只負責理解意圖並輸出查詢計畫；日期換算、品項驗證、金額計算都在 server 端。
 */

export const ACTIONS = ['structured_query', 'reasoning_analysis', 'needs_clarification', 'out_of_scope'] as const
export type QueryAction = typeof ACTIONS[number]

export const VIEWS = [
  'total', 'list', 'grouped', 'ranking', 'monthly', 'top_n',
  'analysis_trend', 'analysis_compare', 'analysis_peak', 'analysis_category_change', 'analysis_ratio', 'analysis_full',
] as const

export interface Clarification {
  question: string
  options: { label: string; refined_query: string }[]
}

export interface RouterFilter {
  type: 'category' | 'keyword' | 'field' | 'set'
  /** 顯示用；同欄位多值時為「刷卡、悠遊卡」 */
  value: string
  matchedItems: string[]
  negate: boolean
  /** type=field：欄位 id 與類型（單選精準比對、文字包含比對） */
  fieldId?: string
  fieldType?: 'text' | 'select'
  /** type=field：同欄位多值聯集（IN） */
  values?: string[]
  /** type=set：集合成員（「超商」展開） */
  terms?: string[]
  /** type=set：一起比對的地點類欄位；type=keyword：現存單選欄位（值與關鍵字相同也命中） */
  fieldIds?: string[]
}

/**
 * 場所集合上位詞：問句出現任一上位詞時，由程式展開成員，比對品項名稱與地點類欄位
 * （AI 不需要知道清單；成員大小寫不拘，英數詞整詞比對）
 */
export const PLACE_GROUPS: { words: string[]; members: string[] }[] = [
  { words: ['便利商店', '便利店', '超商'], members: ['7-11', '7-ELEVEN', '統一超商', '全家', '萊爾富', 'OK', 'OK超商', '超商', '便利商店'] },
]

export interface RouterOutput {
  action: QueryAction
  time: TimePreset
  dateFrom?: string
  dateTo?: string
  filters: RouterFilter[]
  view: string
  n: number | null
  title: string
  reason: string
  clarification: Clarification | null
}

// 需要前一期資料的版型
const COMPARE_VIEWS = new Set(['analysis_compare', 'analysis_category_change', 'analysis_full'])

/** 呼叫 GPT 取得路由結果（含格式驗證與正規化） */
export async function routeQuery(opts: {
  question: string
  apiKey: string
  cal: TwCalendar
  availableCategories: string[]
  frequentItems: ItemCategory[]
  /** 使用者自訂欄位（含列表隱藏的欄位，決策 B） */
  customFields?: CustomField[]
}): Promise<RouterOutput> {
  const { question, apiKey, cal, availableCategories, frequentItems, customFields = [] } = opts

  let res: Response
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o',
        temperature: 0,
        response_format: { type: 'json_object' },
        max_tokens: 600,
        messages: [
          { role: 'system', content: buildQueryRouterPrompt({ today: cal.today, availableCategories, frequentItems, customFields }) },
          { role: 'user', content: `使用者問題：${question}` },
        ],
      }),
    })
  }
  catch (err) {
    console.error('[queryRouter] GPT fetch 失敗:', err)
    throw createError({ statusCode: 502, message: 'GPT 請求失敗' })
  }

  const raw = await res.text()
  if (!res.ok) {
    console.error('[queryRouter] GPT 錯誤:', res.status, raw)
    throw createError({ statusCode: 502, message: `GPT ${res.status}` })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any
  try {
    const content: string = JSON.parse(raw).choices?.[0]?.message?.content ?? ''
    const stripped = content.replace(/^```(?:json)?\s*/im, '').replace(/\s*```\s*$/im, '').trim()
    parsed = JSON.parse(stripped.match(/\{[\s\S]*\}/)?.[0] ?? stripped)
  }
  catch {
    throw createError({ statusCode: 502, message: '無法解析 GPT 回應' })
  }

  const normalized = normalizeRouterOutput(parsed, availableCategories, frequentItems, customFields, question)
  return applyNegationGuard(applyPlaceGroups(normalized, question, customFields), question, availableCategories, frequentItems, customFields)
}


/** 單選欄位的選項比對（忽略大小寫與空白）→ 回傳該欄位與正式選項寫法 */
function findOption(value: string, customFields: CustomField[], fieldName?: string) {
  for (const f of customFields) {
    if (f.field_type !== 'select' || (fieldName && f.name !== fieldName)) continue
    // 接受常用簡稱（「信用卡」→「刷卡」、「街口」→「街口支付」），與記帳解析一致
    const option = matchOption(value, f.options)
    if (option) return { field: f, option }
  }
  return null
}

const fieldFilter = (f: CustomField, value: string, negate: boolean, values: string[] = [value]): RouterFilter =>
  ({ type: 'field', value, matchedItems: [], negate, fieldId: f.id, fieldType: f.field_type, values })

const compactKey = (s: string) => s.replace(/\s+/g, '').toLowerCase()

/**
 * 單選欄位的查詢值：命中選項或簡稱 → 選項原文；否則是使用者問句裡確實出現的詞才當自由值（「全家」）
 * 問句沒出現的詞視為 AI 編造，丟棄
 */
function selectValue(def: CustomField, value: string, question: string): string | null {
  const option = matchOption(value, def.options)
  if (option) return option
  const v = value.trim().slice(0, 30)
  return v && compactKey(question).includes(compactKey(v)) ? v : null
}

/** 同一欄位、同為包含或排除的多個篩選合併成一個多值篩選（「信用卡與悠遊卡」→ IN [刷卡, 悠遊卡]） */
function mergeFieldFilters(filters: RouterFilter[]): RouterFilter[] {
  const out: RouterFilter[] = []
  for (const f of filters) {
    const same = f.type === 'field' ? out.find(o => o.type === 'field' && o.fieldId === f.fieldId && o.negate === f.negate) : undefined
    if (!same) {
      out.push(f)
      continue
    }
    const values = [...new Set([...(same.values ?? [same.value]), ...(f.values ?? [f.value])])]
    Object.assign(same, { values, value: values.join('、') })
  }
  return out
}

/**
 * 驗證 GPT 輸出：未知值退回安全預設、類別必須存在、matchedItems 必須來自真實帳本、欄位必須存在；
 * 單選值須為選項（含簡稱）或問句中出現的自由值（question 未提供時只接受選項）
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeRouterOutput(p: any, availableCategories: string[], frequentItems: ItemCategory[], customFields: CustomField[] = [], question = ''): RouterOutput {
  if (p?.error === 'off_topic') p = { action: 'out_of_scope' }
  const action: QueryAction = ACTIONS.includes(p?.action) ? p.action : 'structured_query'
  const knownNames = frequentItems.map(i => i.name)
  const cats = new Set(availableCategories)

  const selectIds = customFields.filter(c => c.field_type === 'select').map(c => c.id)
  const filters: RouterFilter[] = mergeFieldFilters((Array.isArray(p?.filters) ? p.filters : [])
    // 同欄位多值可用 values 陣列；value 只是第一個值的別名
    .map((f: { value?: unknown; values?: unknown }) => {
      const values = [f?.value, ...(Array.isArray(f?.values) ? f.values : [])].filter((v): v is string => typeof v === 'string' && !!v.trim())
      return values.length ? { ...f, value: values[0], values: [...new Set(values)] } : null
    })
    .filter(Boolean)
    .map((f: { type?: string; field?: unknown; value: string; values: string[]; matchedItems?: unknown; negate?: unknown }): RouterFilter | null => {
      const negate = f.negate === true
      // 自訂欄位：欄位須存在（已刪除的欄位不算）；單選值為選項或問句中的自由值，文字值為要包含的字
      if (f.type === 'field') {
        const def = customFields.find(c => c.name === f.field || c.id === f.field)
        if (!def) return null
        const values = [...new Set(def.field_type === 'text'
          ? f.values.map(v => v.trim().slice(0, 30))
          : f.values.map(v => selectValue(def, v, question)).filter((v): v is string => !!v))]
        return values.length ? fieldFilter(def, values.join('、'), negate, values) : null
      }
      // AI 把單選選項（「刷卡」）當成品項或類別時，改為欄位篩選（同名類別或帳本品項優先）
      const asOption = !cats.has(f.value) && !knownNames.some(n => n.toLowerCase().includes(f.value.toLowerCase())) ? findOption(f.value, customFields) : null
      if (asOption) return fieldFilter(asOption.field, asOption.option, negate)
      // 類別不存在時降級為品項關鍵字，避免查無資料
      if (f.type === 'category' && cats.has(f.value)) return { type: 'category' as const, value: f.value, matchedItems: [], negate }
      const matched = (Array.isArray(f.matchedItems) ? f.matchedItems : [])
        .filter((m): m is string => typeof m === 'string' && knownNames.some(n => n.toLowerCase().includes(m.toLowerCase())))
      // 現存單選欄位的值與關鍵字相同也算命中（AI 把自由值「全家」當成品項時仍查得到）
      return { type: 'keyword' as const, value: f.value, matchedItems: [...new Set(matched)], negate, ...(selectIds.length && { fieldIds: selectIds }) }
    })
    .filter((f: RouterFilter | null): f is RouterFilter => f !== null))
    // 排除條件必須是真實存在的東西（類別、或帳本裡有的品項）；
    // 「額外消費」「非固定支出」這類主觀詞比對不到任何品項，不能當排除條件，交給推理模式判斷
    .filter((f: RouterFilter) => !f.negate || f.type === 'category' || f.type === 'field' || f.type === 'set' || f.matchedItems.length > 0
      || knownNames.some(n => n.toLowerCase().includes(f.value.toLowerCase())))

  const clar = p?.clarification
  const clarification: Clarification | null = clar && typeof clar.question === 'string' && Array.isArray(clar.options)
    ? {
        question: clar.question,
        options: clar.options
          .filter((o: { label?: unknown; refined_query?: unknown }) => typeof o?.label === 'string' && typeof o?.refined_query === 'string')
          .slice(0, 3),
      }
    : null

  return {
    action,
    time: TIME_PRESETS.includes(p?.time) ? p.time : 'this_month',
    dateFrom: typeof p?.dateFrom === 'string' ? p.dateFrom : undefined,
    dateTo: typeof p?.dateTo === 'string' ? p.dateTo : undefined,
    filters,
    view: VIEWS.includes(p?.view) ? p.view : 'total',
    n: typeof p?.n === 'number' && p.n > 0 ? Math.floor(p.n) : null,
    title: typeof p?.title === 'string' && p.title.trim() ? p.title : '查詢結果',
    reason: typeof p?.reason === 'string' ? p.reason : '',
    clarification: action === 'needs_clarification' ? clarification : null,
  }
}

/**
 * 場所集合展開（程式保險，不依賴 AI）：問句含「超商」「便利商店」等上位詞時，
 * 拿掉 AI 針對上位詞或其成員產生的篩選，改成一個集合篩選，比對品項名稱與地點類欄位（含自由輸入值）
 * 否定詞（「扣掉超商」）由之後的 applyNegationGuard 依位置標記排除
 */
export function applyPlaceGroups(r: RouterOutput, question: string, customFields: CustomField[] = []): RouterOutput {
  if (r.action === 'out_of_scope' || r.action === 'needs_clarification') return r
  let filters = r.filters
  const locationIds = customFields.filter(isLocationField).map(f => f.id)
  for (const group of PLACE_GROUPS) {
    const word = group.words.find(w => question.includes(w))
    if (!word) continue
    const covered = new Set([...group.words, ...group.members].map(compactKey))
    const isCovered = (f: RouterFilter) => (f.values ?? [f.value]).every(v => covered.has(compactKey(v)))
    filters = [
      ...filters.filter(f => !isCovered(f)),
      { type: 'set', value: word, matchedItems: [], negate: false, terms: group.members, fieldIds: locationIds },
    ]
  }
  return filters === r.filters ? r : { ...r, filters }
}

// 否定詞：其後緊接的篩選詞一律視為「排除」（撇除舒壓、扣掉房租、不算交通、除了舒壓以外）
const NEGATION_RE = /(撇除|扣除|扣掉|不算|不含|不包含|不計|排除|去掉|除去|除了)/g
const NEGATION_REACH = 6 // 否定詞與篩選詞之間最多相隔幾個字（容許「扣掉每個月的房租」這類修飾）
const SCOPE_END_RE = /[，,。.；;！!？?\s]|以外|之外/

// 主觀詞：需要逐筆判斷才能回答（有這些詞才需要推理模式）
const SUBJECTIVE_RE = /(額外|不必要|非必要|沒必要|異常|非固定|固定支出|衝動|浪費|多餘|奢侈|非常規|常規|不該)/

/**
 * 程式保險：不完全依賴 AI 標記 negate。
 * 1. 否定詞後方 6 字內出現的篩選詞強制改為排除
 * 2. 否定詞後方緊接真實類別或常買品項、但 AI 漏列時，自動補一個排除條件
 * 3. 有排除條件但沒有主觀詞（例如「撇除舒壓本月花多少」）→ 程式可直接計算，改走 structured_query
 * 單選欄位的選項（「扣掉刷卡」）也是候選排除條件
 */
export function applyNegationGuard(r: RouterOutput, question: string, availableCategories: string[] = [], frequentItems: ItemCategory[] = [], customFields: CustomField[] = []): RouterOutput {
  // 否定範圍：否定詞之後到第一個標點或「以外／之外」為止，且最多 6 字（「撇除舒壓，額外消費」只否定舒壓）
  const scopes: { start: number; end: number }[] = []
  for (const m of question.matchAll(NEGATION_RE)) {
    const start = m.index! + m[0].length
    const rest = question.slice(start)
    const stop = rest.search(SCOPE_END_RE)
    scopes.push({ start, end: start + Math.min(stop === -1 ? rest.length : stop, NEGATION_REACH + 4) })
  }
  if (!scopes.length || r.action === 'out_of_scope' || r.action === 'needs_clarification') return r

  const q = question.toLowerCase()
  // 篩選詞須在否定範圍內開始，且與否定詞相隔不超過 6 字
  const afterNegation = (at: number) => at >= 0 && scopes.some(({ start, end }) => at >= start && at < end && at - start <= NEGATION_REACH)

  const filters = r.filters.map(f => (!f.negate && afterNegation(q.indexOf(f.value.toLowerCase()))) ? { ...f, negate: true } : f)

  // AI 漏列：類別優先、長詞優先比對（避免「交通」誤中「交通費」以外的詞）
  const listed = new Set(filters.map(f => f.value.toLowerCase()))
  const candidates: RouterFilter[] = [
    ...availableCategories.map(value => ({ type: 'category' as const, value, matchedItems: [], negate: true })),
    ...frequentItems.map(i => ({ type: 'keyword' as const, value: i.name, matchedItems: [], negate: true })),
    ...customFields.filter(f => f.field_type === 'select').flatMap(f => f.options.map(o => fieldFilter(f, o, true))),
  ].sort((a, b) => b.value.length - a.value.length)
  for (const c of candidates) {
    const v = c.value.toLowerCase()
    if (!v || listed.has(v) || !afterNegation(q.indexOf(v))) continue
    // 已被更長的詞涵蓋（例如已列「泰式按摩」就不再補「按摩」）
    if ([...listed].some(l => l.includes(v))) continue
    filters.push(c)
    listed.add(v)
  }

  const hasExclude = filters.some(f => f.negate)
  // 判斷主觀詞前先移除已被排除的詞（使用者若真有「額外消費」類別，「撇除額外消費」應精準扣除該類別）
  const rest = filters.filter(f => f.negate).reduce((s, f) => s.split(f.value.toLowerCase()).join(' '), q)
  const action: QueryAction = (r.action === 'reasoning_analysis' && hasExclude && !SUBJECTIVE_RE.test(rest)) ? 'structured_query' : r.action
  const view = (action !== r.action && r.view === 'list') ? 'total' : r.view
  return { ...r, action, view, filters }
}

/** 路由結果 → 計算計畫與標題資訊（日期全部由 server 換算） */
export function routerToPlan(r: RouterOutput, cal: TwCalendar) {
  const range = resolveTimeRange(r.time, cal, { dateFrom: r.dateFrom, dateTo: r.dateTo })

  const toQuery = (f: RouterFilter): QueryFilter => f.type === 'category'
    ? { type: 'category', value: f.value }
    : f.type === 'field'
      ? { type: 'field', value: f.value, fieldId: f.fieldId, fieldType: f.fieldType, values: f.values ?? [f.value] }
      : f.type === 'set'
        ? { type: 'set', value: f.value, terms: f.terms, fieldIds: f.fieldIds }
        : { type: 'nameKeyword', value: f.value, expandedKeywords: [...new Set([f.value, ...f.matchedItems])], ...(f.fieldIds && { fieldIds: f.fieldIds }) }
  // 正向篩選決定「看什麼」，反向篩選（negate）在所有計算前先移除
  // 屬性條件（自訂欄位、場所集合）是「在哪裡／怎麼付」，與主體條件（品項、類別）取交集：
  // 「本月超商咖啡」＝咖啡 ∩ 超商；「本月街口全家」＝街口 ∩ 全家；「咖啡和餐飲各花多少」維持分組
  const positive = r.filters.filter(f => !f.negate).map(toQuery)
  const isAttr = (q: QueryFilter) => q.type === 'field' || q.type === 'set'
  const attrs = positive.filter(isAttr)
  const subjects = positive.filter(q => !isAttr(q))
  const constrain = (q: QueryFilter): QueryFilter => ({ type: 'all', value: `${q.value}（${attrs.map(a => a.value).join('・')}）`, filters: [q, ...attrs] })
  const queryItems: QueryFilter[] = !attrs.length
    ? subjects
    : subjects.length
      ? subjects.map(constrain)
      : attrs.length === 1 ? attrs : [{ type: 'all', value: attrs.map(a => a.value).join('・'), filters: attrs }]
  const excludeItems: QueryFilter[] = r.filters.filter(f => f.negate).map(toQuery)

  // 佔比與綜合分析需要篩選對象，缺少時退回總額
  let view = r.view
  if ((view === 'analysis_ratio' || view === 'analysis_full') && queryItems.length === 0) view = 'total'
  const isAnalysisType = view.startsWith('analysis_')
  const queryType = (view === 'top_n' || isAnalysisType) ? view : (queryItems.length > 1 ? 'grouped' : view === 'grouped' ? 'list' : view)

  const needsCompare = COMPARE_VIEWS.has(queryType)
  const dateTo = new Date(range.dateTo)
  dateTo.setDate(dateTo.getDate() + 1)
  const compareTo = new Date(range.compareTo)
  compareTo.setDate(compareTo.getDate() + 1)

  const plan: QueryPlan = {
    queryType,
    queryItems,
    topN: r.n ?? (queryType === 'top_n' ? 1 : 3),
    dateFrom: range.dateFrom,
    dateTo: dateTo.toISOString().slice(0, 10),
    ...(needsCompare && { compareFrom: range.compareFrom, compareToDate: compareTo.toISOString().slice(0, 10) }),
    ...(excludeItems.length > 0 && { excludeItems }),
  }

  return {
    plan,
    range, // 完整本期／前一期區間（推理模式一律需要前一期作常規基準）
    dateFromInclusive: range.dateFrom,
    dateToInclusive: range.dateTo,
    compareFrom: needsCompare ? range.compareFrom : undefined,
    compareTo: needsCompare ? range.compareTo : undefined,
    // 非比較版型沿用舊版預設標籤（前端只在比較版型顯示）
    currentLabel: needsCompare ? range.currentLabel : '本期',
    previousLabel: needsCompare ? range.previousLabel : '上期',
  }
}
