import { detectFieldCommand } from '../../constants/customFields'
import { getCustomFields, parseFieldCommand } from '../utils/customFields'
import { getAvailableCategories, getFrequentItems, getGuestFrequentItems, getUserContext } from '../utils/promptBuilder'
import { getTwCalendar } from '../utils/queryDates'
import { dbRowSource, executeQuery, guestRowSource, matchesFilter, type ExpenseRow, type RowSource } from '../utils/queryExecutor'
import { runReasoning, type ReasoningResult } from '../utils/queryReasoner'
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

  const { question: rawQuestion, guestExpenses, userCategories, customFields: clientFields = [] } = await readBody(event)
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

  // 自訂欄位：登入者從 DB 撈，訪客由前端帶入 localStorage 定義（含列表隱藏的欄位，決策 B）
  const customFields = await getCustomFields(ctx, clientFields)

  // 建欄位指令（決策 D：查詢 Tab 也認得）：只回提案或攔截訊息，不查帳、不扣額度
  if (detectFieldCommand(question)) {
    const command = await parseFieldCommand({ text: question, apiKey, existing: customFields })
    console.log('[query-expenses] 建欄位指令:', JSON.stringify(command))
    return {
      action: command.status === 'proposal' ? 'create_custom_field' : 'field_rejected',
      field_command: command,
      title: '新增欄位',
      queryType: 'total',
      total: 0,
      items: [],
      groups: [],
      summary_text: command.status === 'rejected' ? command.message : null,
      matched: [],
      excluded: [],
      clarification: null,
      reasoning_meta: null,
    }
  }

  // Step 1 — 意圖路由：帶入真實類別、90 天高頻品項與自訂欄位
  const cal = getTwCalendar()
  const [availableCategories, frequentItems] = await Promise.all([
    getAvailableCategories(ctx, userCatNames),
    isGuest ? getGuestFrequentItems(guestExpenses) : getFrequentItems(ctx),
  ])
  const route: RouterOutput = await routeQuery({ question, apiKey, cal, availableCategories, frequentItems, customFields })
  console.log('[query-expenses] route:', JSON.stringify(route))

  if (route.action === 'out_of_scope') {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  // 反問的完整流程在步驟 D 實作；目前先回傳本月總額並附 clarification，畫面不會空白
  const effectiveRoute: RouterOutput = route.action === 'needs_clarification'
    ? { ...route, time: 'this_month', filters: [], view: 'total', n: null, title: '本月消費' }
    : route.action === 'reasoning_analysis'
      ? { ...route, view: 'list' }
      : route

  // Step 2 — server 換算日期並計算（計算交給程式）
  const { plan, range, dateFromInclusive, dateToInclusive, compareFrom, compareTo, currentLabel, previousLabel } = routerToPlan(effectiveRoute, cal)

  // 若使用者問句沒有明確比較意圖，analysis_compare 標題不加「vs 前一期」
  const hasCompareIntent = /比較|比上|vs|VS|對比|和.{0,10}相比|跟.{0,10}比/.test(question)
  const title = (plan.queryType === 'analysis_compare' && !hasCompareIntent) ? `${currentLabel}消費分析` : effectiveRoute.title

  // 慢車道：AI 判斷哪幾筆符合，server 依 id 算金額；結果填入 list／total 版型既有欄位
  let reasoning: ReasoningResult | null = null
  let summaryText: string | null = null
  if (route.action === 'reasoning_analysis') {
    try {
      reasoning = await runReasoning({ question, apiKey, range, filters: plan.queryItems, excludeFilters: plan.excludeItems, getRows, customFields })
      plan.queryType = reasoning.mode === 'include' ? 'list' : 'total'
      plan.queryItems = []
      plan.excludeItems = undefined // reasoning.rows 已排除過
      summaryText = reasoning.summaryText
    }
    catch (err) {
      // 推理失敗不讓整個查詢失敗：退回列出期間明細
      console.error('[query-expenses] 推理失敗，退回列出明細:', err)
      summaryText = '推理分析暫時無法完成，先為您列出期間明細。'
    }
  }

  // 快車道的排除查詢：說明排除了哪些項目與金額（全部由程式計算）
  if (!reasoning && route.action === 'structured_query' && plan.excludeItems?.length) {
    const excluded = (await getRows(plan.dateFrom, plan.dateTo)).filter(r => plan.excludeItems!.some(f => matchesFilter(r, f)))
    const amount = excluded.reduce((s, r) => s + r.amount, 0)
    summaryText = `已排除${plan.excludeItems.map(f => f.value).join('、')}（${excluded.length} 筆，$${amount.toLocaleString('en-US')}），以下為其餘消費。`
  }

  const rowsForView: RowSource = reasoning ? async () => reasoning!.rows : getRows
  const r = await executeQuery(plan, rowsForView)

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
    summary_text: summaryText,
    matched: reasoning?.mode === 'include' ? reasoning.picked : [],
    excluded: reasoning?.mode === 'exclude' ? reasoning.picked : [],
    clarification: route.clarification,
    reasoning_meta: reasoning ? { mode: reasoning.mode, ...reasoning.meta } : null,
  }
})
