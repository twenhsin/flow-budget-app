import { getAvailableCategories, getFrequentItems, getGuestFrequentItems, getUserContext } from '../utils/promptBuilder'
import { getTwCalendar } from '../utils/queryDates'
import { dbRowSource, executeQuery, guestRowSource, type ExpenseRow, type RowSource } from '../utils/queryExecutor'
import { routeQuery, routerToPlan, type RouterOutput } from '../utils/queryRouter'

/**
 * 自然語言查帳（規格：Skills/product/query-action-library.md、ai-prompt-builder.md）
 * Step 1 意圖路由（GPT）→ Step 2 server 換算日期並計算 → Step 3 回傳
 * 回傳格式採「新增不取代」：舊欄位維持 query-result.vue 12 種版型渲染，另增 action 等欄位。
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const apiKey = config.openaiApiKey || process.env.OPENAI_API_KEY || ''

  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'OPENAI_API_KEY 未設定' })
  }

  const { question: rawQuestion, guestExpenses, userCategories } = await readBody(event)
  if (!rawQuestion?.trim()) {
    throw createError({ statusCode: 400, message: '缺少查詢問題' })
  }
  const question = String(rawQuestion).slice(0, 200)

  const isGuest = Array.isArray(guestExpenses)
  const userCatNames: string[] = Array.isArray(userCategories) ? userCategories : []

  // 身分與資料來源：訪客用前端傳入的 localStorage 紀錄，登入者用 Supabase
  const ctx = isGuest ? { client: null, userId: null } : await getUserContext(event)
  if (!isGuest && !ctx.userId) throw createError({ statusCode: 401, message: 'Unauthorized' })
  const getRows: RowSource = isGuest
    ? guestRowSource(guestExpenses as ExpenseRow[])
    : dbRowSource(ctx.client, ctx.userId!)

  // Step 1 — 意圖路由：帶入真實類別與 90 天高頻品項
  const cal = getTwCalendar()
  const [availableCategories, frequentItems] = await Promise.all([
    getAvailableCategories(ctx, userCatNames),
    isGuest ? getGuestFrequentItems(guestExpenses) : getFrequentItems(ctx),
  ])
  const route: RouterOutput = await routeQuery({ question, apiKey, cal, availableCategories, frequentItems })
  console.log('[query-expenses] route:', JSON.stringify(route))

  if (route.action === 'out_of_scope') {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  // 反問與推理的完整流程在後續步驟（D／C）實作；目前先以結構化查詢產出結果，畫面不會空白
  // - needs_clarification：附上 clarification，資料先顯示本月總額
  // - reasoning_analysis：先依 AI 判斷的時間與篩選條件列出相關明細
  const effectiveRoute: RouterOutput = route.action === 'needs_clarification'
    ? { ...route, time: 'this_month', filters: [], view: 'total', n: null, title: '本月消費' }
    : route.action === 'reasoning_analysis'
      ? { ...route, view: 'list' }
      : route

  // Step 2 — server 換算日期並計算（計算交給程式）
  const { plan, dateFromInclusive, dateToInclusive, compareFrom, compareTo, currentLabel, previousLabel } = routerToPlan(effectiveRoute, cal)

  // 若使用者問句沒有明確比較意圖，analysis_compare 標題不加「vs 前一期」
  const hasCompareIntent = /比較|比上|vs|VS|對比|和.{0,10}相比|跟.{0,10}比/.test(question)
  const title = (plan.queryType === 'analysis_compare' && !hasCompareIntent) ? `${currentLabel}消費分析` : effectiveRoute.title

  const r = await executeQuery(plan, getRows)

  // Step 3 — 回傳結果
  console.log('[query-expenses] 回傳 response:', JSON.stringify({
    action: route.action,
    queryType: plan.queryType,
    total: r.total,
    itemsCount: r.items.length,
    groups: r.groups.map(g => ({ label: g.label, total: g.total, itemsCount: g.items.length })),
  }))
  return {
    title,
    queryType: plan.queryType,
    total: r.total,
    items: r.items,
    groups: r.groups,
    topItems: r.topItems,
    topCategories: r.topCategories,
    topCategoryItems: r.topCategoryItems,
    n: plan.topN,
    dateFrom: dateFromInclusive,
    dateTo: dateToInclusive,
    compareFrom,
    compareTo,
    currentLabel,
    previousLabel,
    compareTotal: r.compareTotal,
    analysisWeeks: r.analysisWeeks,
    analysisDays: r.analysisDays,
    analysisPeakDay: r.analysisPeakDay,
    analysisValleyDay: r.analysisValleyDay,
    analysisCategoryChanges: r.analysisCategoryChanges,
    // 以下五欄舊版即恆為預設值，保留以維持前端欄位相容
    keyword: '',
    keywordTotal: r.total,
    keywordCategory: '',
    categoryTotal: 0,
    grandTotal: r.grandTotal,
    ratioOfGrand: 0,
    ratioOfCategory: 0,
    ratioItems: r.ratioItems,
    fullItems: r.fullItems,
    rangeType: r.rangeType,
    compareTrendData: r.compareTrendData,
    // ── 新增欄位（query-action-library 第四節） ──
    action: route.action,
    summary_text: null as string | null,
    matched: [] as { id: string; reason: string }[],
    excluded: [] as { id: string; reason: string }[],
    clarification: route.clarification,
  }
})
