import {
  buildParsePrompt,
  findExactCorrection,
  getAvailableCategories,
  getCorrectionExamples,
  getUserContext,
  type ItemCategory,
} from '../utils/promptBuilder'

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const apiKey = config.openaiApiKey || process.env.OPENAI_API_KEY || ''

  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'OPENAI_API_KEY 未設定' })
  }

  const { text: rawText, userCategories = [], recentRecords = [] } = await readBody(event)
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
  const { corrections, history } = await getCorrectionExamples(ctx, availableCategories, guestRecent)

  const gptBody = {
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: buildParsePrompt({ availableCategories, corrections, history }) },
      { role: 'user', content: `輸入：「${text}」` },
    ],
    max_tokens: 120,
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

  const name: string = parsed.name ?? text
  // Exact Match 優先：品項與使用者修正紀錄完全相同時，直接套用修正過的類別（不信任 AI 這次的判斷）
  const exactCategory = findExactCorrection(name, corrections)
  const aiCategory: string = availableCategories.includes(parsed.category) ? parsed.category : '其他'
  const result = {
    name,
    amount: typeof parsed.amount === 'number' ? parsed.amount : 0,
    category: exactCategory ?? aiCategory,
  }
  if (exactCategory) console.log(`[parse-entry] Exact Match 套用修正：「${name}」→ ${exactCategory}（AI 原判 ${aiCategory}）`)
  console.log('[parse-entry] 回傳前端:', result)
  return result
})
