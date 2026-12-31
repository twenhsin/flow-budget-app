import {
  buildParsePrompt,
  findExactCorrection,
  getAvailableCategories,
  getCorrectionExamples,
  getUserContext,
  type ItemCategory,
} from '../utils/promptBuilder'
import { extractCustomData, fillOptionsFromName, getCustomFields, normalizeMemoryNames, stripFieldText } from '../utils/customFields'
import { guessCategoryByKeyword, resolveEntries, segmentEntries, type AiEntry } from '../utils/entryMath'
import { getTwCalendar } from '../utils/queryDates'
import { entryDateOffsets, shiftDate, stripDateWords } from '../../constants/entryDate'
import { detectRecurringIntent, RECURRING_UNSUPPORTED_MESSAGE } from '../../constants/recurring'

/**
 * 記帳解析（規格：Skills/product/ai-prompt-builder.md 第三節 A）
 * 一句話可拆成多筆；AI 負責拆解品項與分類並抄出算式，金額由 entryMath 計算，
 * 每一筆各自套用個人修正記憶（Exact Match 優先）。
 * 日期由程式依時間詞換算（今天／昨天／前天／大前天，含「昨日咖啡100」這種無空格寫法），時間詞從品項剝離。
 * 回傳 { expenses: [...] }，另保留第一筆的 name/amount/category 供舊版前端（PWA 快取）相容。
 * GPT 失敗（額度用完、逾時、回應壞掉）時不報錯，改用確定性切分＋修正記憶＋關鍵字分類，回傳 degraded: true。
 * 固定支出語句（constants/recurring.ts detectRecurringIntent）：
 * - 「每月 5 號 Netflix 390」→ 去掉週期與扣款日後照常解析，另回傳 recurring: { status: 'proposal', day_of_month, day_missing }
 * - 「每年／每週…」→ 不呼叫 AI，回傳 recurring: { status: 'rejected', message }（不扣額度）
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const apiKey = config.openaiApiKey || process.env.OPENAI_API_KEY || ''

  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'OPENAI_API_KEY 未設定' })
  }

  const { text: rawText, userCategories = [], recentRecords = [], customFields: clientFields = [] } = await readBody(event)
  if (!rawText?.trim()) {
    throw createError({ statusCode: 400, message: '缺少輸入文字' })
  }
  const input = String(rawText).slice(0, 200)
  const intent = detectRecurringIntent(input)
  if (intent.kind === 'unsupported') return { expenses: [], recurring: { status: 'rejected', message: RECURRING_UNSUPPORTED_MESSAGE } }
  // 固定支出：解析去掉「每月」「5 號」後的句子（品項、金額、類別、自訂欄位與一般記帳同一套）
  const text = intent.kind === 'monthly' && intent.rest ? intent.rest : input

  // 訪客由前端帶入 localStorage 近期紀錄（最多 20 筆）作為慣例參考；登入者一律以 DB 為準
  const guestRecent: ItemCategory[] = (Array.isArray(recentRecords) ? recentRecords : [])
    .slice(0, 20)
    .filter((r: ItemCategory) => typeof r?.name === 'string' && typeof r?.category === 'string')
    .map((r: ItemCategory) => ({ name: r.name.slice(0, 30), category: r.category.slice(0, 20) }))

  // 上下文組裝（Skills/product/ai-prompt-builder.md）
  const ctx = await getUserContext(event)
  const availableCategories = await getAvailableCategories(ctx, Array.isArray(userCategories) ? userCategories : [])
  const [{ corrections, history }, customFields] = await Promise.all([
    getCorrectionExamples(ctx, availableCategories, guestRecent),
    // 自訂欄位：登入者從 DB 撈，訪客由前端帶入 localStorage 定義
    getCustomFields(ctx, clientFields),
  ])

  // 修正記憶的品項名稱剝掉頭尾連寫的單選選項（舊紀錄「沙士街口 → 飲料」可命中「沙士」）
  const memory = normalizeMemoryNames(corrections, customFields)
  const historyMemory = normalizeMemoryNames(history, customFields)

  const gptBody = {
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: buildParsePrompt({ availableCategories, corrections: memory, history: historyMemory, customFields }) },
      { role: 'user', content: `輸入：「${text}」` },
    ],
    temperature: 0,
    response_format: { type: 'json_object' },
    max_tokens: 800,
  }

  const ai = await callGpt(apiKey, gptBody)
  if (ai.status === 'off_topic') {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  const degraded = ai.status === 'failed'
  // 降級：AI 不可用時以確定性切分產生品項，類別先看修正記憶、再看歷史同名品項、最後用關鍵字
  const aiItems: AiEntry[] = degraded
    ? segmentEntries(text).map(seg => ({ name: seg.name, amount_expr: seg.expr }))
    : ai.items
  if (degraded) console.error(`[parse-entry] GPT 不可用（${ai.reason}），改用確定性解析`)

  const today = getTwCalendar().today
  const resolved = resolveEntries(aiItems, text, availableCategories)
  // 日期：時間詞套用到它後面的品項，直到下一個時間詞（「昨天咖啡100 今天午餐120」各自換算）
  const dateOffsets = entryDateOffsets(text, resolved.map(e => e.name))
  const expenses = resolved.map((e, i) => {
    // 自訂欄位：每一筆各自驗證（單選須為選項之一或其常用簡稱、文字須出現在原文），key 轉為欄位 id
    // AI 沒填但品項頭尾連寫了選項（「沙士街口」）時由程式補上並剝離
    const filled = fillOptionsFromName(stripDateWords(e.name), extractCustomData(e.aiCustom, text, customFields, e.name), customFields)
    const custom_data = filled.custom_data
    const item = stripDateWords(stripFieldText(filled.name, custom_data, customFields))
    // Exact Match 優先：以清洗後的品項比對修正紀錄，完全相同時直接套用（不信任 AI 這次的判斷）
    const exactCategory = findExactCorrection(item, memory) ?? findExactCorrection(e.name, memory)
    if (exactCategory) console.log(`[parse-entry] Exact Match 套用修正：「${item}」→ ${exactCategory}（AI 原判 ${e.aiCategory}）`)
    if (e.amountSource !== 'ai_expr' && !degraded) console.log(`[parse-entry] 「${e.name}」金額來源：${e.amountSource}`)
    const category = exactCategory
      ?? (degraded ? findExactCorrection(item, historyMemory) ?? guessCategoryByKeyword(item, availableCategories) : e.aiCategory)
    return { item, amount: e.amount, category, date: shiftDate(today, -dateOffsets[i]), custom_data }
  })

  if (!expenses.length) {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  const first = expenses[0]
  const result = {
    expenses,
    name: first.item,
    amount: first.amount,
    category: first.category,
    ...(degraded && { degraded: true }),
    ...(intent.kind === 'monthly' && { recurring: { status: 'proposal', day_of_month: intent.day, day_missing: intent.day === null } }),
  }
  console.log('[parse-entry] 回傳前端:', JSON.stringify(expenses))
  return result
})

type GptResult =
  | { status: 'ok'; items: AiEntry[] }
  | { status: 'off_topic' }
  | { status: 'failed'; reason: string }

/** 呼叫 GPT 並解析成 AiEntry[]；任何失敗都回傳 failed（由呼叫端降級），不丟例外 */
async function callGpt(apiKey: string, gptBody: unknown): Promise<GptResult> {
  let res: Response
  try {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(gptBody),
    })
  }
  catch (err) {
    console.error('[parse-entry] GPT fetch 失敗:', err)
    return { status: 'failed', reason: 'fetch' }
  }

  const raw = await res.text()
  if (!res.ok) {
    // 只記錄錯誤類型（例如 insufficient_quota），不記錄任何金鑰內容
    let code = ''
    try { code = JSON.parse(raw)?.error?.code ?? '' }
    catch {}
    return { status: 'failed', reason: `GPT ${res.status}${code ? ` ${code}` : ''}` }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any
  try {
    const content: string = JSON.parse(raw).choices?.[0]?.message?.content ?? ''
    console.log('[parse-entry] GPT content:', content)
    const stripped = content.replace(/^```(?:json)?\s*/im, '').replace(/\s*```\s*$/im, '').trim()
    try { parsed = JSON.parse(stripped) }
    catch { parsed = JSON.parse(stripped.match(/\{[\s\S]*\}/)?.[0] ?? '') }
  }
  catch {
    return { status: 'failed', reason: 'unparsable' }
  }

  if (parsed?.error === 'off_topic') return { status: 'off_topic' }
  // 相容單筆格式（{name, amount, category}）的回應
  const items: AiEntry[] = Array.isArray(parsed?.items)
    ? parsed.items
    : parsed?.name ? [{ name: parsed.name, amount_expr: String(parsed.amount ?? ''), category: parsed.category }] : []
  return { status: 'ok', items }
}
