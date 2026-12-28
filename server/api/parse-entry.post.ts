import {
  buildParsePrompt,
  findExactCorrection,
  getAvailableCategories,
  getCorrectionExamples,
  getUserContext,
  type ItemCategory,
} from '../utils/promptBuilder'
import { extractCustomData, getCustomFields, stripFieldText } from '../utils/customFields'
import { resolveEntries, type AiEntry } from '../utils/entryMath'
import { getTwCalendar } from '../utils/queryDates'

/**
 * 記帳解析（規格：Skills/product/ai-prompt-builder.md 第三節 A）
 * 一句話可拆成多筆；AI 負責拆解品項與分類並抄出算式，金額由 entryMath 計算，
 * 每一筆各自套用個人修正記憶（Exact Match 優先）。
 * 回傳 { expenses: [...] }，另保留第一筆的 name/amount/category 供舊版前端（PWA 快取）相容。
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
  const text = String(rawText).slice(0, 200)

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

  const gptBody = {
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: buildParsePrompt({ availableCategories, corrections, history, customFields }) },
      { role: 'user', content: `輸入：「${text}」` },
    ],
    temperature: 0,
    response_format: { type: 'json_object' },
    max_tokens: 800,
  }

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
    throw createError({ statusCode: 502, message: 'GPT 請求失敗' })
  }

  const raw = await res.text()
  if (!res.ok) {
    throw createError({ statusCode: 502, message: `GPT ${res.status}` })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let gptData: any
  try { gptData = JSON.parse(raw) }
  catch { throw createError({ statusCode: 502, message: 'GPT 回應非 JSON' }) }

  const content: string = gptData.choices?.[0]?.message?.content ?? ''
  console.log('[parse-entry] GPT content:', content)
  const stripped = content.replace(/^```(?:json)?\s*/im, '').replace(/\s*```\s*$/im, '').trim()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any
  try { parsed = JSON.parse(stripped) }
  catch {
    const match = stripped.match(/\{[\s\S]*\}/)
    if (!match) throw createError({ statusCode: 502, message: '無法解析 GPT 回應' })
    try { parsed = JSON.parse(match[0]) }
    catch { throw createError({ statusCode: 502, message: '無法解析 GPT JSON' }) }
  }

  if (parsed.error === 'off_topic') {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  // 相容單筆格式（{name, amount, category}）的回應
  const aiItems: AiEntry[] = Array.isArray(parsed.items)
    ? parsed.items
    : parsed.name ? [{ name: parsed.name, amount_expr: String(parsed.amount ?? ''), category: parsed.category }] : []

  const today = getTwCalendar().today
  const expenses = resolveEntries(aiItems, text, availableCategories).map((e) => {
    // Exact Match 優先：每一筆各自比對修正紀錄，完全相同時直接套用（不信任 AI 這次的判斷）
    const exactCategory = findExactCorrection(e.name, corrections)
    if (exactCategory) console.log(`[parse-entry] Exact Match 套用修正：「${e.name}」→ ${exactCategory}（AI 原判 ${e.aiCategory}）`)
    if (e.amountSource !== 'ai_expr') console.log(`[parse-entry] 「${e.name}」金額來源：${e.amountSource}`)
    // 自訂欄位：每一筆各自驗證（單選須為選項之一、文字須出現在原文），key 轉為欄位 id
    const custom_data = extractCustomData(e.aiCustom, text, customFields)
    const item = stripFieldText(e.name, custom_data, customFields)
    return { item, amount: e.amount, category: findExactCorrection(item, corrections) ?? exactCategory ?? e.aiCategory, date: today, custom_data }
  })

  if (!expenses.length) {
    throw createError({ statusCode: 422, message: 'off_topic' })
  }

  const first = expenses[0]
  const result = { expenses, name: first.item, amount: first.amount, category: first.category }
  console.log('[parse-entry] 回傳前端:', JSON.stringify(expenses))
  return result
})
