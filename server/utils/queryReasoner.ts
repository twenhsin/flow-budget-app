import { liveCustomData, type CustomField } from '../../constants/customFields'
import { buildReasoningPrompt } from './promptBuilder'
import { addDays, TW_MS, type TimeRange } from './queryDates'
import { matchesFilter, type ExpenseRow, type QueryFilter, type RowSource } from './queryExecutor'

/**
 * 慢車道推理（Skills/product/query-action-library.md 第三節第 1 點）
 * 1. 撈本期＋前一期精簡明細（上限 150 筆）
 * 2. GPT 只回傳符合條件的代號與理由
 * 3. 金額一律由 server 依代號加總或從本期總額扣除（嚴禁 AI 心算）
 */

export const REASONING_LINE_LIMIT = 150
const PREVIOUS_SHARE = 50 // 前期基準最多佔 50 筆，本期不足時讓出

export type ReasoningMode = 'include' | 'exclude'

export interface ReasoningResult {
  mode: ReasoningMode
  /** 最終要顯示的明細：include＝命中項目；exclude＝排除後的常規項目 */
  rows: ExpenseRow[]
  /** 依 id 由 server 計算的金額 */
  total: number
  picked: { id: string; reason: string }[]
  summaryText: string
  meta: {
    analyzed: number
    totalInPeriod: number
    truncated: boolean
    /** 推理前先依否定詞排除的紀錄（本期） */
    preExcluded: { labels: string[]; count: number; amount: number }
  }
}

const fmtAmount = (n: number) => `$${n.toLocaleString('en-US')}`
const sum = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0)

/** MM/DD（台灣時區） */
const twMonthDay = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + TW_MS)
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`
}

/** 使用者自填文字：去除換行、分隔符與控制字元並截斷，避免破壞明細格式或夾帶指令 */
const cleanCell = (s: string, max: number) =>
  s.replace(/[|\n\r\t\u0000-\u001f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/**
 * 壓縮為「代號 | MM/DD | 品項 | 類別 | $金額 | 欄位:值…」
 * 只附現存欄位（含列表隱藏的欄位；已刪除欄位的舊值忽略）且有填值的部分
 */
export const toLine = (code: string, r: ExpenseRow, customFields: CustomField[] = []) => {
  const data = liveCustomData(r.custom_data, customFields)
  const extras = customFields.filter(f => data[f.id]).map(f => ` | ${cleanCell(f.name, 10)}:${cleanCell(data[f.id], 30)}`).join('')
  return `${code} | ${twMonthDay(r.created_at)} | ${cleanCell(r.name, 30)} | ${cleanCell(r.category, 20)} | ${fmtAmount(r.amount)}${extras}`
}

/** 依上限分配本期與前期筆數：前期最多 50 筆，任一方用不完的額度讓給另一方 */
export function allocateLines(currentCount: number, previousCount: number, limit = REASONING_LINE_LIMIT) {
  let prev = Math.min(previousCount, PREVIOUS_SHARE)
  const cur = Math.min(currentCount, limit - prev)
  prev = Math.min(previousCount, limit - cur)
  return { cur, prev }
}

const NEGATION_PHRASE = '(撇除|扣除|扣掉|不算|不含|不包含|不計|排除|去掉|除去|除了)'
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 推理的使用者訊息：已由系統先行排除的部分（「撇除舒壓，」）從問題中移除，
 * 避免 AI 看到「撇除」就把 mode 判成 exclude（使用者真正要問的是排除後的「額外消費多少錢」）
 */
export function reasoningUserMessage(question: string, preExcludedLabels: string[]): string {
  if (!preExcludedLabels.length) return `使用者問題：${question}`
  let rest = question
  for (const label of preExcludedLabels) {
    rest = rest.replace(new RegExp(`${NEGATION_PHRASE}[^，,。；;！!？?]{0,6}?${escapeRe(label)}(以外|之外)?[，,、\\s]*`, 'g'), '')
  }
  rest = rest.trim() || question
  return `使用者問題：${question}\n（「${preExcludedLabels.join('、')}」已由系統排除。請只針對剩下的消費，依這個問題判斷 mode 與挑選：${rest}）`
}

export async function runReasoning(opts: {
  question: string
  apiKey: string
  range: TimeRange
  filters: QueryFilter[]
  /** 否定詞指定的排除條件（撇除舒壓…），在交給 AI 前先移除 */
  excludeFilters?: QueryFilter[]
  getRows: RowSource
  /** 使用者自訂欄位：明細行附帶欄位值供 AI 判斷（例如備註「請同事」） */
  customFields?: CustomField[]
}): Promise<ReasoningResult> {
  const { question, apiKey, range, filters, excludeFilters = [], getRows, customFields = [] } = opts
  const isExcluded = (r: ExpenseRow) => excludeFilters.some(f => matchesFilter(r, f))
  const applyFilters = (rows: ExpenseRow[]) => rows
    .filter(r => !isExcluded(r))
    .filter(r => !filters.length || filters.some(f => matchesFilter(r, f)))

  // RowSource 為 [from, toExclusive)，依 created_at 由新到舊
  const [currentRaw, previousRaw] = await Promise.all([
    getRows(range.dateFrom, addDays(range.dateTo, 1)),
    getRows(range.compareFrom, addDays(range.compareTo, 1)),
  ])
  const currentAll = applyFilters(currentRaw)
  const previousAll = applyFilters(previousRaw)

  const preExcludedRows = currentRaw.filter(isExcluded)
  const preExcluded = { labels: excludeFilters.map(f => f.value), count: preExcludedRows.length, amount: sum(preExcludedRows) }
  const preNote = excludeFilters.length
    ? `已先排除${preExcluded.labels.join('、')}（${preExcluded.count} 筆，${fmtAmount(preExcluded.amount)}）。`
    : ''

  const totalInPeriod = sum(currentAll)
  if (currentAll.length === 0) {
    return { mode: 'include', rows: [], total: 0, picked: [], summaryText: `${preNote}${range.currentLabel}沒有可分析的消費紀錄。`, meta: { analyzed: 0, totalInPeriod: 0, truncated: false, preExcluded } }
  }

  const { cur, prev } = allocateLines(currentAll.length, previousAll.length)
  const current = currentAll.slice(0, cur)
  const previous = previousAll.slice(0, prev)
  const truncated = cur < currentAll.length
  const codeToRow = new Map(current.map((r, i) => [`T${i + 1}`, r]))

  const prompt = buildReasoningPrompt({
    currentLabel: `${range.currentLabel}（${range.dateFrom} ～ ${range.dateTo}）`,
    previousLabel: `${range.previousLabel}（${range.compareFrom} ～ ${range.compareTo}）`,
    currentLines: current.map((r, i) => toLine(`T${i + 1}`, r, customFields)),
    previousLines: previous.map((r, i) => toLine(`P${i + 1}`, r, customFields)),
    truncated,
    preExcludedLabels: preExcluded.labels,
    fieldNames: customFields.map(f => cleanCell(f.name, 10)),
  })

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: 'gpt-4o',
      temperature: 0,
      response_format: { type: 'json_object' },
      max_tokens: 1200,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: reasoningUserMessage(question, preExcluded.labels) },
      ],
    }),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`GPT ${res.status}`)
  const content: string = JSON.parse(raw).choices?.[0]?.message?.content ?? ''
  const parsed = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] ?? content)
  // 結構不符就視為失敗（交由呼叫端降級），避免把壞回應誤報成「沒有找到符合條件的消費」
  if (!parsed || typeof parsed !== 'object' || !['include', 'exclude'].includes(parsed.mode) || !Array.isArray(parsed.ids)) {
    throw new Error('推理回應結構不符')
  }

  const mode: ReasoningMode = parsed.mode
  const reasons: Record<string, unknown> = parsed?.reasons && typeof parsed.reasons === 'object' ? parsed.reasons : {}
  // 只接受本期代號；P 開頭、編造或重複的代號一律剔除
  const codes: string[] = [...new Set((parsed.ids as unknown[]).filter((c): c is string => typeof c === 'string' && codeToRow.has(c)))]
  const picked = codes.map(c => ({ row: codeToRow.get(c)!, reason: typeof reasons[c] === 'string' ? (reasons[c] as string).slice(0, 40) : '' }))
  const pickedIds = new Set(picked.map(p => p.row.id))
  const pickedTotal = sum(picked.map(p => p.row))

  // 金額全部由 server 計算；exclude 從「整個本期」扣除（含未送給 AI 的筆數）
  // 明細維持與其他版型相同的排序（currentAll 已由新到舊）
  const rows = currentAll.filter(r => mode === 'include' ? pickedIds.has(r.id) : !pickedIds.has(r.id))
  const total = mode === 'include' ? pickedTotal : totalInPeriod - pickedTotal

  // 總結：AI 只提供質性觀察；含任何數字就整句捨棄（避免 AI 心算的金額外露），數字一律由 server 組出
  const aiSummary = typeof parsed?.summary === 'string' && !/\d/.test(parsed.summary) ? parsed.summary.trim().slice(0, 60) : ''
  const list = picked.slice(0, 5).map(p => `${p.row.name}（${fmtAmount(p.row.amount)}）`).join('、') + (picked.length > 5 ? ` 等 ${picked.length} 筆` : '')
  const facts = mode === 'include'
    ? (picked.length ? `找到 ${picked.length} 筆，共 ${fmtAmount(pickedTotal)}：${list}` : '沒有找到符合條件的消費')
    : (picked.length ? `已為您排除：${list}，其餘消費共 ${fmtAmount(total)}` : `沒有需要排除的消費，${excludeFilters.length ? '其餘' : range.currentLabel}共 ${fmtAmount(total)}`)
  const scope = truncated ? `（僅分析最近 ${cur} 筆，共 ${currentAll.length} 筆）` : ''

  return {
    mode,
    rows,
    total,
    picked: picked.map(p => ({ id: p.row.id, reason: p.reason })),
    // 觀察句補句號再接金額句（畫面上兩句連續顯示）
    summaryText: [preNote, aiSummary && !/[。！？.!?]$/.test(aiSummary) ? `${aiSummary}。` : aiSummary, `${facts}${scope}。`].filter(Boolean).join(''),
    meta: { analyzed: cur, totalInPeriod, truncated, preExcluded },
  }
}
