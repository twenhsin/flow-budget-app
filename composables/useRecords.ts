import type { BudgetRecord } from '~/types'
import { getGuestExpenses } from '~/composables/useGuestExpenses'
import { getGuestCustomFields } from '~/composables/useCustomFields'
import { entryDateOffsets, localDateKey, shiftDate, stripDateWords } from '~/constants/entryDate'
import { detectRecurringIntent, RECURRING_UNSUPPORTED_MESSAGE, type RecurringDraft } from '~/constants/recurring'

/** 對話建立固定支出的提案（確認卡片顯示，按 ✓ 才寫入） */
export interface RecurringProposal {
  draft: RecurringDraft
  /** 只說「每月」沒說幾號：扣款日預設今天，卡片標示「請確認扣款日」 */
  dayMissing: boolean
}

/** 一句話的解析結果：一般消費、固定支出提案，或不支援的週期 */
export type ParseOutcome =
  | { kind: 'records'; records: BudgetRecord[] }
  | { kind: 'recurring'; proposals: RecurringProposal[] }
  | { kind: 'recurring_rejected'; message: string }

export const useRecords = () => {
  const pendingRecords = useState<BudgetRecord[]>('pendingRecords', () => [])
  /** 最近一次解析是否降級（AI 不可用，改用規則解析）：呼叫端據此不扣額度並提示使用者確認類別 */
  const parseDegraded = useState<boolean>('parseDegraded', () => false)
  const { categories } = useUserCategories()
  const user = useSupabaseUser()

  const addRecord = (record: BudgetRecord) => {
    pendingRecords.value.push(record)
  }

  const removeRecord = (index: number) => {
    pendingRecords.value.splice(index, 1)
  }

  const updateRecord = (index: number, record: BudgetRecord) => {
    pendingRecords.value[index] = { ...record }
  }

  const clearRecords = () => {
    pendingRecords.value = []
    parseDegraded.value = false
  }

  const guessCategory = (name: string): string => {
    if (/咖啡|茶|奶茶|飲|果汁|珍珠|可樂|沙士|汽水|雪碧|啤酒|牛奶|養樂多/.test(name)) return '飲料'
    if (/飯|麵|餐|便當|食|吃|豆漿|早餐|午餐|晚餐/.test(name)) return '餐飲'
    if (/蛋糕|餅|糖|甜|冰|布丁/.test(name)) return '點心'
    if (/房租|水電|瓦斯|洗髮|洗衣|沐浴|清潔|衛生紙|日用/.test(name)) return '居住'
    if (/捷運|公車|計程車|Uber|油|停車|高鐵|火車/.test(name)) return '交通'
    if (/電影|遊戲|書|雜誌|健身|旅遊/.test(name)) return '休閒'
    if (/手機|網路|電話|訂閱/.test(name)) return '通訊'
    return '其他'
  }

  const parseTextEntry = (text: string): BudgetRecord => {
    const match = text.match(/(\d+)/)
    const amount = match ? parseInt(match[1]) : 0
    const raw = text.replace(/\d+/g, '').replace(/[元塊$/,\s]/g, '').trim() || text
    const name = stripDateWords(raw)
    const category = guessCategory(name)
    const date = shiftDate(localDateKey(), -entryDateOffsets(text, [name])[0])
    return { name, amount, category, suggestedCategory: category, date }
  }

  const toProposals = (records: BudgetRecord[], day: number | null): RecurringProposal[] =>
    records.map(r => ({
      draft: { item: r.name, amount: r.amount, category: r.category, day_of_month: day ?? new Date().getDate(), custom_data: { ...(r.custom_data ?? {}) } },
      dayMissing: day === null,
    }))

  /**
   * 首頁、確認頁、紀錄頁共用的輸入解析：
   * 「每月 5 號 Netflix 390」→ 固定支出提案；「每年…／每週…」→ 不支援的週期；其餘 → 一般消費
   * 判斷由 server（parse-entry）負責；API 失敗時以同一套規則在本機判斷
   */
  const parseInput = async (text: string): Promise<ParseOutcome> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let recurring: any = null
    const records = await parseTextEntryAI(text, (r) => { recurring = r })
    if (recurring?.status === 'rejected') return { kind: 'recurring_rejected', message: recurring.message ?? RECURRING_UNSUPPORTED_MESSAGE }
    if (recurring?.status === 'proposal') return { kind: 'recurring', proposals: toProposals(records, recurring.day_of_month ?? null) }
    return { kind: 'records', records }
  }

  /** AI 解析：一句話可拆成多筆（例如「衣服120舒壓200」、「菜市場45+120+60」），金額由後端程式計算 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parseTextEntryAI = async (text: string, onRecurring?: (r: any) => void): Promise<BudgetRecord[]> => {
    const truncated = text.slice(0, 200)
    try {
      const userCategories = categories.value.map(c => c.name)
      // 訪客：帶 localStorage 近期 20 筆給 AI 當分類慣例參考（登入者由 server 從 DB 撈）
      const recentRecords = user.value
        ? []
        : getGuestExpenses()
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, 20)
            .map(r => ({ name: r.name, category: r.category }))
      // 訪客的自訂欄位定義在 localStorage，需由前端帶入（登入者由 server 從 DB 撈）
      const customFields = user.value ? [] : getGuestCustomFields()
      const data = await $fetch<{
        expenses?: { item: string; amount: number; category: string; date: string; custom_data?: Record<string, string> }[]
        name: string
        amount: number
        category: string
        degraded?: boolean
        recurring?: { status: 'proposal' | 'rejected'; day_of_month?: number | null; message?: string }
      }>('/api/parse-entry', {
        method: 'POST',
        body: { text: truncated, userCategories, recentRecords, customFields },
      })
      if (data.recurring) onRecurring?.(data.recurring)
      if (data.recurring?.status === 'rejected') return []
      const list = data.expenses?.length ? data.expenses : [{ item: data.name, amount: data.amount, category: data.category }]
      parseDegraded.value = !!data.degraded
      // 降級結果的類別不是 AI 判斷，不寫入 ai_category（避免污染 AI 準確率），但仍保留建議類別供修正判斷
      return list.map(e => ({
        name: e.item,
        amount: e.amount,
        category: e.category,
        ...(!data.degraded && { aiCategory: e.category }),
        suggestedCategory: e.category,
        custom_data: 'custom_data' in e ? e.custom_data ?? {} : {},
        ...('date' in e && e.date && { date: e.date }),
      }))
    }
    catch (e: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((e as any)?.data?.message === 'off_topic') throw e
      parseDegraded.value = true
      // 本機備援也要認得固定支出語句，不可把「每月 5 號 Netflix」記成一筆消費
      const intent = detectRecurringIntent(text)
      if (intent.kind === 'unsupported') {
        onRecurring?.({ status: 'rejected', message: RECURRING_UNSUPPORTED_MESSAGE })
        return []
      }
      if (intent.kind === 'monthly') onRecurring?.({ status: 'proposal', day_of_month: intent.day })
      return [parseTextEntry(intent.kind === 'monthly' && intent.rest ? intent.rest : text)]
    }
  }

  return {
    pendingRecords,
    parseDegraded,
    addRecord,
    removeRecord,
    updateRecord,
    clearRecords,
    parseTextEntry,
    parseTextEntryAI,
    parseInput,
    guessCategory,
  }
}
