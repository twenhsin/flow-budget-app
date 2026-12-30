import { fmtDate, TW_MS } from './queryDates'
import { matchOption } from '../../constants/customFields'

/**
 * 查帳計算引擎（Skills/product/query-action-library.md「計算交給程式」）
 * 先取出日期範圍內的紀錄，再以同一套 JS 邏輯計算 12 種呈現版型所需數據。
 * 訪客（localStorage 紀錄）與登入者（Supabase）只差在 RowSource，計算完全共用。
 */

export interface ExpenseRow {
  id: string
  name: string
  amount: number
  category: string
  created_at: string
  /** 自訂欄位值，key 為欄位 id（已刪除欄位的舊值不會被任何篩選比對到） */
  custom_data?: Record<string, string> | null
  /** 固定支出自動入帳的月份；查詢結果頁顯示 ↻ */
  recurring_month?: string | null
}

export interface QueryFilter {
  type: string // 'category' | 'nameKeyword' | 'field' | 'set' | 'all'
  /** 顯示用（標題、分組、排除說明）；多值時為「刷卡、悠遊卡」 */
  value: string
  expandedKeywords?: string[]
  /** type=field：欄位 id 與比對方式（單選精準、文字包含） */
  fieldId?: string
  fieldType?: 'text' | 'select'
  /** type=field：同欄位多值聯集（符合任一即可）；未提供時用 value */
  values?: string[]
  /** type=set：集合成員（「超商」→ 7-11、全家…），比對品項名稱與 fieldIds 欄位值 */
  terms?: string[]
  /**
   * type=set：要一起比對的欄位（地點類）
   * type=nameKeyword：現存單選欄位，欄位值與關鍵字相同也算命中（AI 把自由值「全家」當成品項時的保險）
   */
  fieldIds?: string[]
  /** type=all：每個子條件都要符合（交集，「超商的咖啡」） */
  filters?: QueryFilter[]
}

export interface QueryPlan {
  queryType: string // 呈現版型（effective queryType）
  queryItems: QueryFilter[]
  topN: number
  dateFrom: string // YYYY-MM-DD（含）
  dateTo: string // YYYY-MM-DD（不含）
  compareFrom?: string // YYYY-MM-DD（含）
  compareToDate?: string // YYYY-MM-DD（不含）
  /** 反向篩選（撇除／扣掉／不算…）：符合任一條件的紀錄在所有計算前先移除 */
  excludeItems?: QueryFilter[]
}

/** 取出 [from, toExclusive) 範圍內的紀錄，依 created_at 由新到舊 */
export type RowSource = (from: string, toExclusive: string) => Promise<ExpenseRow[]>

type Trend = { label: string; value: number }[]
interface KeywordStat {
  keyword: string
  keywordTotal: number
  keywordCategory: string
  categoryTotal: number
  grandTotal: number
  ratioOfGrand: number
  ratioOfCategory: number
  items: ExpenseRow[]
}

const byCreatedDesc = (a: ExpenseRow, b: ExpenseRow) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()

// ─── 資料來源 ─────────────────────────────────────────────────────────────────

/** 訪客：前端傳入的 localStorage 紀錄 */
export function guestRowSource(guestExpenses: ExpenseRow[]): RowSource {
  return async (from, toExclusive) => guestExpenses
    .filter((r) => {
      const d = r.created_at.slice(0, 10)
      return d >= from && d < toExclusive
    })
    .sort(byCreatedDesc)
}

const PAGE_SIZE = 1000 // Supabase 單次回傳上限，超過需分頁

/** 登入者：Supabase expenses（分頁取完整範圍，避免長區間被 1000 筆上限截斷） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function dbRowSource(client: any, userId: string): RowSource {
  return async (from, toExclusive) => {
    const rows: ExpenseRow[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await client
        .from('expenses')
        // 用 * 而非列舉欄位：固定支出欄位（migration 005）尚未建立時查詢也不會失敗
        .select('*')
        .eq('user_id', userId)
        .gte('created_at', from)
        .lt('created_at', toExclusive)
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1)
      if (error) {
        console.error('[queryExecutor] Supabase 查詢失敗:', error)
        throw createError({ statusCode: 500, message: error.message })
      }
      // 只回傳計算與顯示需要的欄位（不把 user_id、ai_category 等送到前端）
      rows.push(...(data ?? []).map((r: ExpenseRow) => ({
        id: r.id, name: r.name, amount: r.amount, category: r.category, created_at: r.created_at,
        custom_data: r.custom_data, recurring_month: r.recurring_month,
      })))
      if (!data || data.length < PAGE_SIZE) return rows
    }
  }
}

// ─── 計算工具 ─────────────────────────────────────────────────────────────────

const sumAmount = (arr: { amount: number }[]) => arr.reduce((s, r) => s + r.amount, 0)

const keywordsOf = (q: QueryFilter) =>
  Array.isArray(q.expandedKeywords) && q.expandedKeywords.length > 0 ? q.expandedKeywords : [q.value]

const fieldValue = (r: ExpenseRow, id: string) => {
  const v = r.custom_data?.[id]
  return typeof v === 'string' && v.trim() ? v : null
}

// 英數詞要整詞比對（「OK」不可命中「Book」），中文詞用包含
const ASCII_RE = /^[\x20-\x7e]+$/
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const containsTerm = (text: string, term: string) => ASCII_RE.test(term)
  ? new RegExp(`(?<![a-z0-9])${escapeRe(term)}(?![a-z0-9])`, 'i').test(text)
  : text.includes(term)

/**
 * 篩選比對
 * - category：精準比對
 * - field：單選＝與任一值相同（忽略大小寫與空白、接受常用簡稱，含選項外的自由值）；文字＝包含任一值
 * - set：品項名稱或地點類欄位值包含任一集合成員（「超商」→ 7-11、全家…）
 * - all：所有子條件都符合（交集）
 * - 其餘（品項關鍵字）：品項名稱包含任一關鍵字，或任一現存單選欄位的值與關鍵字相同
 * 沒有值或只有已刪除欄位的舊值一律不命中（欄位 id 只來自現存欄位，決策 C）
 */
export const matchesFilter = (r: ExpenseRow, q: QueryFilter): boolean => {
  if (q.type === 'all') return (q.filters ?? []).every(f => matchesFilter(r, f))
  if (q.type === 'category') return r.category === q.value
  if (q.type === 'field') {
    const v = q.fieldId ? fieldValue(r, q.fieldId) : null
    if (!v) return false
    const values = q.values?.length ? q.values : [q.value]
    return q.fieldType === 'select' ? !!matchOption(v, values) : values.some(x => v.toLowerCase().includes(x.toLowerCase()))
  }
  if (q.type === 'set') {
    const texts = [r.name, ...(q.fieldIds ?? []).map(id => fieldValue(r, id)).filter((v): v is string => !!v)]
    return texts.some(t => (q.terms ?? [q.value]).some(term => containsTerm(t, term)))
  }
  const name = r.name.toLowerCase()
  const keywords = keywordsOf(q)
  return keywords.some(kw => name.includes(kw.toLowerCase()))
    || (q.fieldIds ?? []).some((id) => {
      const v = fieldValue(r, id)
      return !!v && !!matchOption(v, keywords)
    })
}

const pct = (part: number, whole: number) => whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0

const groupByWeeks = (allItems: ExpenseRow[]) => {
  const weeks: Record<string, { items: ExpenseRow[]; from: string; to: string }> = {}
  for (const item of allItems) {
    const d = new Date(item.created_at)
    const dow = d.getDay()
    const monday = new Date(d)
    monday.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1))
    const key = fmtDate(monday)
    const sunday = new Date(monday)
    sunday.setDate(monday.getDate() + 6)
    if (!weeks[key]) weeks[key] = { items: [], from: fmtDate(monday), to: fmtDate(sunday) }
    weeks[key].items.push(item)
  }
  return Object.entries(weeks).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => ({
    label: v.from.slice(5),
    from: v.from,
    to: v.to,
    total: sumAmount(v.items),
  }))
}

const groupByDays = (allItems: ExpenseRow[]) => {
  const days: Record<string, number> = {}
  for (const item of allItems) {
    const key = item.created_at.slice(0, 10)
    days[key] = (days[key] ?? 0) + item.amount
  }
  return Object.entries(days).sort(([a], [b]) => a.localeCompare(b)).map(([date, total]) => ({ date, total }))
}

const groupByCat = (allItems: ExpenseRow[]) => {
  const totals: Record<string, number> = {}
  for (const item of allItems) totals[item.category] = (totals[item.category] ?? 0) + item.amount
  return totals
}

const computeTopN = (allItems: ExpenseRow[], n: number) => {
  const sortedItems = [...allItems].sort((a, b) => b.amount - a.amount).slice(0, n)
  const catTotals: Record<string, number> = {}
  const catItemsMap: Record<string, ExpenseRow[]> = {}
  for (const r of allItems) {
    catTotals[r.category] = (catTotals[r.category] ?? 0) + r.amount
    if (!catItemsMap[r.category]) catItemsMap[r.category] = []
    catItemsMap[r.category].push(r)
  }
  const sortedCats = Object.entries(catTotals)
    .sort(([, a], [, b]) => b - a)
    .slice(0, n)
    .map(([cat, total]) => ({ cat, total }))
  // All items in the top category, sorted by date descending
  const topCatItems = sortedCats.length > 0 ? [...(catItemsMap[sortedCats[0].cat] ?? [])].sort(byCreatedDesc) : []
  return { topItems: sortedItems, topCategories: sortedCats, topCategoryItems: topCatItems }
}

/** 星期一～日加總（台灣時區星期） */
const weekdayTrend = (rows: ExpenseRow[]): Trend => {
  const arr = Array(7).fill(0)
  for (const r of rows) {
    const twDow = new Date(new Date(r.created_at).getTime() + TW_MS).getUTCDay()
    arr[(twDow + 6) % 7] += r.amount
  }
  return ['週一', '週二', '週三', '週四', '週五', '週六', '週日'].map((label, i) => ({ label, value: arr[i] }))
}

/** 單一關鍵字在範圍內的金額、主要類別與佔比 */
const keywordStat = (q: QueryFilter, allInRange: ExpenseRow[], grandTotal: number): KeywordStat => {
  const kItems = allInRange.filter(r => matchesFilter(r, q))
  const kTotal = sumAmount(kItems)
  let kCategory = ''
  let kCategoryTotal = 0
  if (kItems.length > 0) {
    const catCounts: Record<string, number> = {}
    for (const r of kItems) catCounts[r.category] = (catCounts[r.category] ?? 0) + 1
    kCategory = Object.entries(catCounts).sort(([, a], [, b]) => b - a)[0][0]
    kCategoryTotal = sumAmount(allInRange.filter(r => r.category === kCategory))
  }
  return {
    keyword: q.value,
    keywordTotal: kTotal,
    keywordCategory: kCategory,
    categoryTotal: kCategoryTotal,
    grandTotal,
    ratioOfGrand: pct(kTotal, grandTotal),
    ratioOfCategory: pct(kTotal, kCategoryTotal),
    items: kItems,
  }
}

// ─── 主流程 ───────────────────────────────────────────────────────────────────

/** 套用反向篩選後的資料來源 */
export const withoutExcluded = (getRows: RowSource, excludeItems: QueryFilter[] = []): RowSource =>
  excludeItems.length
    ? async (from, to) => (await getRows(from, to)).filter(r => !excludeItems.some(q => matchesFilter(r, q)))
    : getRows

export async function executeQuery(plan: QueryPlan, sourceRows: RowSource) {
  const { queryType, queryItems, topN, dateFrom, dateTo, compareFrom, compareToDate } = plan
  const getRows = withoutExcluded(sourceRows, plan.excludeItems)
  const isAnalysisType = queryType.startsWith('analysis_')

  // Range type for analysis_full trend data
  const diffDays = Math.round((new Date(dateTo).getTime() - new Date(dateFrom).getTime()) / (1000 * 60 * 60 * 24))
  const rangeType: 'week' | 'month' | 'year' = diffDays <= 7 ? 'week' : diffDays <= 35 ? 'month' : 'year'
  const computeAfTrend = (kItems: ExpenseRow[]): Trend => {
    if (rangeType === 'week') return weekdayTrend(kItems)
    if (rangeType === 'month') {
      const arr = Array(4).fill(0)
      for (const r of kItems) {
        const day = new Date(r.created_at).getDate()
        arr[Math.min(Math.floor((day - 1) / 7), 3)] += r.amount
      }
      return ['第1週', '第2週', '第3週', '第4週'].map((label, i) => ({ label, value: arr[i] }))
    }
    const arr = Array(12).fill(0)
    for (const r of kItems) arr[new Date(r.created_at).getMonth()] += r.amount
    return ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'].map((label, i) => ({ label, value: arr[i] }))
  }

  const allInRange = await getRows(dateFrom, dateTo)
  const prevAll = compareFrom && compareToDate && (isAnalysisType) ? await getRows(compareFrom, compareToDate) : []

  let items: ExpenseRow[] = []
  const groups: { label: string; total: number; items: ExpenseRow[] }[] = []
  let topItems: ExpenseRow[] = []
  let topCategories: { cat: string; total: number }[] = []
  let topCategoryItems: ExpenseRow[] = []
  let compareItems: ExpenseRow[] = []
  let analysisWeeks: { label: string; total: number; from: string; to: string }[] = []
  let analysisDays: { date: string; total: number }[] = []
  let analysisPeakDay: { date: string; total: number } | null = null
  let analysisValleyDay: { date: string; total: number } | null = null
  let analysisCategoryChanges: { cat: string; current: number; prev: number; diff: number }[] = []
  let compareTrendData: Trend = []
  let compareTotal = 0
  let grandTotal = 0
  const ratioItems: KeywordStat[] = []
  const fullItems: (KeywordStat & { compareTotal: number; trendData: Trend; compareChange: number; compareTrend: 'up' | 'down' | 'same' })[] = []

  if (queryType === 'top_n') {
    items = [...allInRange].sort((a, b) => b.amount - a.amount)
    ;({ topItems, topCategories, topCategoryItems } = computeTopN(items, topN))
  }
  else if (queryType === 'analysis_ratio') {
    grandTotal = sumAmount(allInRange)
    for (const q of queryItems) ratioItems.push(keywordStat(q, allInRange, grandTotal))
  }
  else if (queryType === 'analysis_full') {
    grandTotal = sumAmount(allInRange)
    for (const q of queryItems) {
      const { items: kItems, ...stat } = keywordStat(q, allInRange, grandTotal)
      const kCompareTotal = sumAmount(prevAll.filter(r => matchesFilter(r, q)))
      const change = stat.keywordTotal - kCompareTotal
      fullItems.push({
        ...stat,
        compareTotal: kCompareTotal,
        trendData: computeAfTrend(kItems),
        compareChange: change,
        compareTrend: change > 0 ? 'up' : change < 0 ? 'down' : 'same',
        items: kItems,
      })
    }
  }
  else if (isAnalysisType) {
    // 分析類以時間正序排列
    items = [...allInRange].reverse()
    compareItems = [...prevAll].reverse()
  }
  else if (queryItems.length > 0) {
    // 每個 query 獨立過濾
    for (const q of queryItems) {
      const qItems = allInRange.filter(r => matchesFilter(r, q))
      groups.push({ label: q.value, total: sumAmount(qItems), items: qItems })
    }
    // 去重合並成 items（供 total/list/ranking/monthly 模式使用）
    const seen = new Set<string>()
    items = groups.flatMap(g => g.items).filter((r) => {
      if (seen.has(r.id)) return false
      seen.add(r.id)
      return true
    })
  }
  else {
    // 無關鍵字：取日期範圍內全部
    items = allInRange
  }

  const total = sumAmount(items)

  // Analysis computations
  if (queryType === 'analysis_trend') {
    analysisWeeks = groupByWeeks(items)
  }
  else if (queryType === 'analysis_peak') {
    analysisDays = groupByDays(items)
    if (analysisDays.length > 0) {
      analysisPeakDay = analysisDays.reduce((a, b) => a.total > b.total ? a : b)
      const nonZero = analysisDays.filter(d => d.total > 0)
      if (nonZero.length > 0) analysisValleyDay = nonZero.reduce((a, b) => a.total < b.total ? a : b)
    }
  }
  else if (queryType === 'analysis_compare' || queryType === 'analysis_category_change') {
    compareTotal = sumAmount(compareItems)
    const currentCats = groupByCat(items)
    const prevCats = groupByCat(compareItems)
    const allCats = new Set([...Object.keys(currentCats), ...Object.keys(prevCats)])
    analysisCategoryChanges = [...allCats].map(cat => ({
      cat,
      current: currentCats[cat] ?? 0,
      prev: prevCats[cat] ?? 0,
      diff: (currentCats[cat] ?? 0) - (prevCats[cat] ?? 0),
    })).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    // 週比較：計算當前期每日趨勢
    if (rangeType === 'week') compareTrendData = weekdayTrend(items)
  }

  return {
    total,
    items,
    groups,
    topItems,
    topCategories,
    topCategoryItems,
    compareTotal,
    analysisWeeks,
    analysisDays,
    analysisPeakDay,
    analysisValleyDay,
    analysisCategoryChanges,
    grandTotal,
    ratioItems,
    fullItems,
    rangeType,
    compareTrendData,
  }
}
