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

export interface RouterOutput {
  action: QueryAction
  time: TimePreset
  dateFrom?: string
  dateTo?: string
  filters: { type: 'category' | 'keyword'; value: string; matchedItems: string[] }[]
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
}): Promise<RouterOutput> {
  const { question, apiKey, cal, availableCategories, frequentItems } = opts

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
          { role: 'system', content: buildQueryRouterPrompt({ today: cal.today, availableCategories, frequentItems }) },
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

  return normalizeRouterOutput(parsed, availableCategories, frequentItems)
}

/** 驗證 GPT 輸出：未知值退回安全預設、類別必須存在、matchedItems 必須來自真實帳本 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeRouterOutput(p: any, availableCategories: string[], frequentItems: ItemCategory[]): RouterOutput {
  if (p?.error === 'off_topic') p = { action: 'out_of_scope' }
  const action: QueryAction = ACTIONS.includes(p?.action) ? p.action : 'structured_query'
  const knownNames = frequentItems.map(i => i.name)
  const cats = new Set(availableCategories)

  const filters: RouterOutput['filters'] = (Array.isArray(p?.filters) ? p.filters : [])
    .filter((f: { value?: unknown }) => typeof f?.value === 'string' && f.value.trim())
    .map((f: { type?: string; value: string; matchedItems?: unknown }) => {
      // 類別不存在時降級為品項關鍵字，避免查無資料
      if (f.type === 'category' && cats.has(f.value)) return { type: 'category' as const, value: f.value, matchedItems: [] }
      const matched = (Array.isArray(f.matchedItems) ? f.matchedItems : [])
        .filter((m): m is string => typeof m === 'string' && knownNames.some(n => n.toLowerCase().includes(m.toLowerCase())))
      return { type: 'keyword' as const, value: f.value, matchedItems: [...new Set(matched)] }
    })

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

/** 路由結果 → 計算計畫與標題資訊（日期全部由 server 換算） */
export function routerToPlan(r: RouterOutput, cal: TwCalendar) {
  const range = resolveTimeRange(r.time, cal, { dateFrom: r.dateFrom, dateTo: r.dateTo })

  const queryItems: QueryFilter[] = r.filters.map(f => f.type === 'category'
    ? { type: 'category', value: f.value }
    : { type: 'nameKeyword', value: f.value, expandedKeywords: [...new Set([f.value, ...f.matchedItems])] })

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
