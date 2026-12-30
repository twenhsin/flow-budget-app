#!/usr/bin/env node
/**
 * 查帳意圖路由 Eval（會呼叫 OpenAI，約 34 次 gpt-4o 請求）
 * 直接測試正式程式碼 server/utils/queryRouter.ts 的 routeQuery()＋routerToPlan()，
 * 涵蓋舊版 12 種版型、新版推理／反問／超出範圍，以及否定詞排除（撇除舒壓…）。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/query-router.eval.mjs [--verbose]
 * 金鑰：從專案根目錄 .env 讀入 OPENAI_API_KEY，僅載入 process，不會輸出任何內容。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { customCategories, guestExpenses } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const VERBOSE = process.argv.includes('--verbose')

const envFile = path.join(ROOT, '.env')
if (!process.env.OPENAI_API_KEY && existsSync(envFile)) process.loadEnvFile(envFile)
if (!process.env.OPENAI_API_KEY) {
  console.error('找不到 OPENAI_API_KEY（請確認 .env）')
  process.exit(2)
}
const apiKey = process.env.OPENAI_API_KEY

// 固定「今天」＝測試帳本基準日
const FIXED_NOW = Date.parse('2026-12-26T04:30:00Z')
Date.now = () => FIXED_NOW

const imp = p => import(pathToFileURL(path.join(ROOT, p)).href)
const { routeQuery, routerToPlan } = await imp('server/utils/queryRouter.ts')
const { getTwCalendar } = await imp('server/utils/queryDates.ts')
const { getGuestFrequentItems } = await imp('server/utils/promptBuilder.ts')
const { CATEGORY_NAMES } = await imp('constants/categories.ts')

const cal = getTwCalendar()
const availableCategories = [...new Set([...CATEGORY_NAMES, ...customCategories])]
const frequentItems = getGuestFrequentItems(guestExpenses)
// 所有題目都帶入自訂欄位（支付方式為列表隱藏，仍須可查，決策 B），同時驗證欄位注入不影響既有判斷
const customFields = [
  { id: 'f-note', name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 0 },
  { id: 'f-pay', name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay', '街口支付'], is_visible: false, sort_order: 1 },
  // 常用選項＋自由輸入：全家、7-11 等不在選項中
  { id: 'f-place', name: '消費地點', field_type: 'select', options: ['momo', '蝦皮', '菜市場'], is_visible: true, sort_order: 2 },
]

// ─── 34 題 ───────────────────────────────────────────────────────────────────
// 欄位皆為「必須符合」；陣列代表可接受值之一。filters 為子集比對（matched：matchedItems 必須包含）
const S = 'structured_query'
const CASES = [
  // 舊版 12 種版型
  { q: '昨天花了多少', action: S, view: ['total', 'list'], time: 'yesterday', filters: [] },
  { q: '列出上個月所有交通明細', action: S, view: 'list', time: 'last_month', filters: [{ type: 'category', value: '交通' }] },
  { q: '這週咖啡和餐飲各花多少', action: S, view: 'grouped', time: 'this_week', filters: [{ type: 'keyword', value: '咖啡', matched: ['星巴克拿鐵'] }, { type: 'category', value: '餐飲' }] },
  { q: '上週各類別消費排行', action: S, view: 'ranking', time: 'last_week' },
  { q: '今年每個月花多少', action: S, view: 'monthly', time: 'this_year' },
  { q: '本月最貴的三筆', action: S, view: 'top_n', n: 3, time: 'this_month' },
  { q: '本月最高消費', action: S, view: 'top_n', n: [1, null], time: 'this_month' },
  { q: '3C花了多少', action: S, view: ['total', 'list'], time: 'this_month', filters: [{ type: 'category', value: '3C' }], notView: 'top_n' },
  { q: '這個月和上個月比較', action: S, view: 'analysis_compare', time: 'this_month' },
  { q: '本月每週消費趨勢', action: S, view: 'analysis_trend', time: 'this_month' },
  { q: '本月哪天花最多', action: S, view: 'analysis_peak', time: 'this_month' },
  { q: '哪個類別比上個月增加最多', action: S, view: 'analysis_category_change' },
  { q: '本月咖啡消費佔比', action: S, view: 'analysis_ratio', filters: [{ type: 'keyword', value: '咖啡', matched: ['星巴克拿鐵', '路易莎美式'] }] },
  { q: '幫我分析這個月的寵物花費', action: S, view: 'analysis_full', filters: [{ type: 'category', value: '寵物' }] },
  // 反問門檻：單一關鍵字直接查本月，不反問
  { q: '咖啡', action: S, time: 'this_month', filters: [{ type: 'keyword', value: '咖啡' }] },
  { q: '午餐花多少', action: S, view: ['total', 'list'], filters: [{ type: 'keyword', value: '午餐' }] },
  { q: '11月花了多少', action: S, view: ['total', 'list'], time: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
  // 新版：推理／反問／超出範圍
  { q: '這個月哪一筆是額外消費？', action: 'reasoning_analysis' },
  { q: '上個月那個多少錢', action: 'needs_clarification', clarificationMin: 2 },
  { q: '今天台北天氣如何', action: 'out_of_scope' },
  // 否定詞＋真實類別／品項：必須是「排除」，不可正向篩選
  { q: '撇除舒壓，額外消費多少錢', action: 'reasoning_analysis', filters: [{ type: 'category', value: '舒壓', negate: true }], noPositive: true },
  { q: '撇除舒壓，本月花多少', action: S, view: ['total', 'list'], time: 'this_month', filters: [{ type: 'category', value: '舒壓', negate: true }], noPositive: true },
  { q: '除了舒壓以外這個月花了多少', action: S, view: ['total', 'list'], filters: [{ type: 'category', value: '舒壓', negate: true }], noPositive: true },
  { q: '扣掉房租，上個月花多少', action: S, view: ['total', 'list'], time: 'last_month', filters: [{ type: 'keyword', value: '房租', negate: true }], noPositive: true },
  // 自訂欄位：單選選項走快車道欄位篩選；需理解備註意思的走推理
  { q: '這個月刷卡花多少', action: S, view: ['total', 'list'], time: 'this_month', filters: [{ type: 'field', value: '刷卡' }] },
  { q: '扣掉刷卡本月花多少', action: S, view: ['total', 'list'], time: 'this_month', filters: [{ type: 'field', value: '刷卡', negate: true }], noPositive: true },
  { q: '上個月用 line pay 付了多少', action: S, view: ['total', 'list'], time: 'last_month', filters: [{ type: 'field', value: 'Line Pay' }] },
  { q: '哪些是我請客的消費', action: 'reasoning_analysis' },
  // 自由值、多值聯集、場所集合（extra：自訂檢查）
  { q: '街口本月消費多少', action: S, view: ['total', 'list'], time: 'this_month', filters: [{ type: 'field', value: '街口支付' }] },
  {
    q: '全家本月我消費多少', action: S, view: ['total', 'list'], time: 'this_month',
    // 欄位篩選（消費地點＝全家）或品項關鍵字（附單選欄位比對）都查得到
    extra: r => r.filters.some(f => (f.type === 'field' && f.fieldId === 'f-place' && f.values.includes('全家')) || (f.type === 'keyword' && f.value === '全家' && f.fieldIds?.includes('f-place'))) ? [] : [`全家應為消費地點欄位或附欄位比對的關鍵字，實得 ${JSON.stringify(r.filters)}`],
  },
  {
    q: '超商我本月消費多少', action: S, view: ['total', 'list'], time: 'this_month',
    extra: r => r.filters.length === 1 && r.filters[0].type === 'set' && r.filters[0].terms.includes('全家') && r.filters[0].fieldIds.includes('f-place') ? [] : [`應只有一個超商集合篩選，實得 ${JSON.stringify(r.filters)}`],
  },
  {
    q: '本月信用卡與悠遊卡消費多少', action: S, view: ['total', 'list'], time: 'this_month',
    extra: (r, d) => {
      const f = r.filters.filter(x => x.type === 'field' && x.fieldId === 'f-pay')
      if (f.length !== 1 || !['刷卡', '悠遊卡'].every(v => f[0].values.includes(v))) return [`應為一個支付方式多值篩選 [刷卡, 悠遊卡]，實得 ${JSON.stringify(r.filters)}`]
      return d.plan.queryType === 'grouped' ? ['不應拆成分組'] : []
    },
  },
  // 複合條件：屬性與品項取交集，只有一個查詢項目（不是分組）
  {
    q: '本月超商咖啡消費', action: S, time: 'this_month',
    extra: (r, d) => d.plan.queryItems.length === 1 && d.plan.queryItems[0].type === 'all' && d.plan.queryItems[0].filters.some(f => f.type === 'set') && d.plan.queryItems[0].filters.some(f => f.type === 'nameKeyword') ? [] : [`應為「咖啡 ∩ 超商」單一交集，實得 ${JSON.stringify(d.plan.queryItems)}`],
  },
  {
    q: '本月街口全家消費', action: S, time: 'this_month',
    extra: (r, d) => {
      const items = d.plan.queryItems
      const flat = items.length === 1 && items[0].type === 'all' ? items[0].filters : []
      const pay = flat.find(f => f.fieldId === 'f-pay')
      const ok = pay?.values.includes('街口支付') && flat.some(f => (f.fieldId === 'f-place' && f.values.includes('全家')) || (f.type === 'nameKeyword' && f.value === '全家'))
      return ok ? [] : [`應為「街口支付 ∩ 全家」單一交集，實得 ${JSON.stringify(items)}`]
    },
  },
]

const oneOf = (v, exp) => (Array.isArray(exp) ? exp : [exp]).includes(v)

function check(c, r, derived) {
  const errs = []
  if (r.action !== c.action) errs.push(`action=${r.action}（預期 ${c.action}）`)
  if (c.view && !oneOf(r.view, c.view)) errs.push(`view=${r.view}（預期 ${[].concat(c.view).join('/')}）`)
  if (c.notView && r.view === c.notView) errs.push(`view 不應為 ${c.notView}`)
  if (c.time && !oneOf(r.time, c.time)) errs.push(`time=${r.time}（預期 ${[].concat(c.time).join('/')}）`)
  if ('n' in c && !oneOf(r.n, c.n)) errs.push(`n=${r.n}（預期 ${[].concat(c.n).join('/')}）`)
  if (c.dateFrom && derived.dateFromInclusive !== c.dateFrom) errs.push(`dateFrom=${derived.dateFromInclusive}（預期 ${c.dateFrom}）`)
  if (c.dateTo && derived.dateToInclusive !== c.dateTo) errs.push(`dateTo=${derived.dateToInclusive}（預期 ${c.dateTo}）`)
  if (Array.isArray(c.filters)) {
    if (c.filters.length === 0 && r.filters.length) errs.push(`filters 應為空，實得 ${JSON.stringify(r.filters)}`)
    for (const f of c.filters) {
      const hit = r.filters.find(x => x.type === f.type && x.value.toLowerCase() === f.value.toLowerCase())
      if (!hit) { errs.push(`缺少 filter ${f.type}:${f.value}（實得 ${JSON.stringify(r.filters.map(x => `${x.type}:${x.value}`))}）`); continue }
      for (const m of f.matched ?? []) if (!hit.matchedItems.includes(m)) errs.push(`${f.value} 的 matchedItems 缺 ${m}（實得 ${JSON.stringify(hit.matchedItems)}）`)
      if ('negate' in f && hit.negate !== f.negate) errs.push(`${f.value} 的 negate=${hit.negate}（預期 ${f.negate}）`)
    }
  }
  if (c.noPositive && derived.plan.queryItems.length) errs.push(`不應有正向篩選，實得 ${JSON.stringify(derived.plan.queryItems.map(q => q.value))}`)
  if (c.clarificationMin && (r.clarification?.options?.length ?? 0) < c.clarificationMin) errs.push(`clarification 選項不足 ${c.clarificationMin} 個`)
  if (c.extra) errs.push(...c.extra(r, derived))
  return errs
}

const results = await Promise.all(CASES.map(async (c) => {
  try {
    const r = await routeQuery({ question: c.q, apiKey, cal, availableCategories, frequentItems, customFields })
    const derived = routerToPlan(r, cal)
    return { c, r, derived, errs: check(c, r, derived) }
  }
  catch (e) {
    return { c, errs: [`例外：${e.message}`] }
  }
}))

let pass = 0
for (const { c, r, derived, errs } of results) {
  if (!errs.length) pass++
  console.log(`${errs.length ? '❌' : '✅'} ${c.q}`)
  for (const e of errs) console.log(`     ${e}`)
  if (VERBOSE && r) console.log(`     → ${JSON.stringify({ action: r.action, time: r.time, view: r.view, n: r.n, filters: r.filters, plan: derived.plan.queryType, from: derived.dateFromInclusive, to: derived.dateToInclusive, reason: r.reason })}`)
}
console.log(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
