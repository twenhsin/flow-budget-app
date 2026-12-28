import { detectFieldCommand } from '../../constants/customFields'
import { getCustomFields, parseFieldCommand } from '../utils/customFields'
import { getUserContext } from '../utils/promptBuilder'

/**
 * 首頁建立欄位指令（規格：Skills/product/ai-prompt-builder.md 第二節第 5 點）
 * 只回傳欄位提案或攔截訊息，不寫入資料庫：使用者在確認頁按 ✓ 後由前端建立。
 * 本 API 不扣使用額度（前端也不呼叫 incrementQuota）。
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const apiKey = config.openaiApiKey || process.env.OPENAI_API_KEY || ''

  if (!apiKey) {
    throw createError({ statusCode: 500, message: 'OPENAI_API_KEY 未設定' })
  }

  const { text: rawText, customFields = [] } = await readBody(event)
  const text = String(rawText ?? '').slice(0, 200)
  // 前端已先用同一個 detectFieldCommand 判斷；這裡再擋一次，避免被當成免費的通用 GPT 入口
  if (!text.trim() || !detectFieldCommand(text)) {
    throw createError({ statusCode: 400, message: 'not_field_command' })
  }

  const ctx = await getUserContext(event)
  const existing = await getCustomFields(ctx, customFields)
  const result = await parseFieldCommand({ text, apiKey, existing })
  console.log('[field-command] 結果:', JSON.stringify(result))
  return result
})
