/**
 * useRecurringExpenses（固定支出 Phase 1）
 *
 * 規則存在 Supabase `recurring_expenses`（RLS 限本人），僅登入用戶可用。
 * 自動入帳：App 啟動（plugins/recurring.client.ts）與進入紀錄頁時執行 runDue()，
 * 規則判斷在 constants/recurring.ts，防重複靠 last_triggered_month 與資料庫唯一索引兩道。
 * 資料表尚未建立（migration 005 未執行）時一律視為沒有規則，不影響其他功能。
 */
import {
  checkRecurringDraft,
  runRecurringCharges,
  skipMonthIfPast,
  type RecurringDraft,
  type RecurringRule,
  type RecurringStore,
} from '~/constants/recurring'
import { dateToCreatedAt, localDateKey } from '~/constants/entryDate'
import { CATEGORY_NAMES } from '~/constants/categories'
import type { ParseOutcome, RecurringProposal } from '~/composables/useRecords'

export type RecurringMutationResult = { ok: true; charged?: number } | { ok: false; message: string }

const COLUMNS = 'id, item, amount, category, day_of_month, custom_data, is_active, last_triggered_month, created_at'
const SAVE_FAILED = '儲存失敗，請稍後再試。'

// 同一時間只跑一次（App 啟動與紀錄頁可能同時觸發）
let running: Promise<number> | null = null

export function useRecurringExpenses() {
  const rules = useState<RecurringRule[]>('recurringRules', () => [])
  const loadedFor = useState<string | null>('recurringLoadedFor', () => null)
  // 同一帳號同一天跑過就不再自動跑（建立、編輯、恢復時會另外觸發）
  const ranKey = useState<string | null>('recurringRanKey', () => null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = useSupabaseClient() as any
  const user = useSupabaseUser()
  const { categories } = useUserCategories()
  const { customFields, load: loadCustomFields } = useCustomFields()

  // 對話建立（Phase 2）：待確認的提案、從哪一頁來（確認後回去）、回到該頁時顯示的提示
  const pendingRecurring = useState<RecurringProposal[] | null>('pendingRecurring', () => null)
  const recurringFrom = useState<string>('recurringFrom', () => '/')
  const recurringToast = useState<string>('recurringToast', () => '')

  /**
   * 解析結果是固定支出時接手（一般消費由呼叫端處理）：
   * 提案 → 進確認頁（/record?mode=recurring）並回傳 null；不支援的週期或無法建立 → 回傳提示訊息
   */
  const handleRecurringOutcome = (outcome: Exclude<ParseOutcome, { kind: 'records' }>, from: string): string | null => {
    if (outcome.kind === 'recurring_rejected') return outcome.message
    if (!outcome.proposals.length) return '請輸入固定支出的品項與金額，例如：每月 5 號 Netflix 390'
    if (!user.value) return '登入後才能設定固定支出。'
    pendingRecurring.value = outcome.proposals
    recurringFrom.value = from
    navigateTo('/record?mode=recurring')
    return null
  }

  const activeCount = computed(() => rules.value.filter(r => r.is_active).length)
  const categoryNames = () => [...new Set([...CATEGORY_NAMES, ...categories.value.map(c => c.name)])]

  const load = async (force = false) => {
    if (!import.meta.client) return
    const owner = user.value?.id ?? null
    if (!owner) {
      rules.value = []
      loadedFor.value = null
      return
    }
    if (loadedFor.value === owner && !force) return
    const { data, error } = await supabase
      .from('recurring_expenses')
      .select(COLUMNS)
      .eq('user_id', owner)
      .order('day_of_month', { ascending: true })
    if (error) console.error('[useRecurringExpenses] 載入失敗（migration 005 是否已執行？）:', error.message)
    rules.value = error ? [] : (data ?? [])
    loadedFor.value = owner
  }

  const store = (): RecurringStore => ({
    async insertExpense(row) {
      // 消費時間：扣款日上午 9 點（本地時間）
      const base = new Date()
      base.setHours(9, 0, 0, 0)
      const { date, ...rest } = row
      const { error } = await supabase.from('expenses').insert({ ...rest, created_at: dateToCreatedAt(date, base) })
      if (!error) return 'ok'
      if (error.code === '23505') return 'duplicate'
      console.error('[useRecurringExpenses] 入帳失敗:', error.message)
      return 'error'
    },
    async markTriggered(ruleId, month) {
      const { error } = await supabase.from('recurring_expenses').update({ last_triggered_month: month }).eq('id', ruleId)
      return !error
    },
  })

  /** 執行今天該入帳的規則，回傳新入帳筆數 */
  const runDue = async (force = false): Promise<number> => {
    if (!import.meta.client || !user.value) return 0
    const today = localDateKey()
    const key = `${user.value.id}:${today}`
    if (running) return running
    if (ranKey.value === key && !force) return 0
    running = (async () => {
      await Promise.all([load(), loadCustomFields()])
      const { charged } = await runRecurringCharges({
        rules: rules.value,
        today,
        userId: user.value!.id,
        store: store(),
        liveFieldIds: customFields.value.map(f => f.id),
      })
      ranKey.value = key
      return charged.length
    })()
    try { return await running }
    finally { running = null }
  }

  const create = async (input: Partial<RecurringDraft>): Promise<RecurringMutationResult> => {
    if (!user.value) return { ok: false, message: '登入後才能設定固定支出。' }
    const check = checkRecurringDraft(input, categoryNames())
    if (!check.ok) return check
    // 建立當下扣款日已過 → 本月不補扣；今天或之後 → 到日入帳（今天就立即入帳）
    const last_triggered_month = skipMonthIfPast(check.draft.day_of_month, localDateKey())
    const { data, error } = await supabase
      .from('recurring_expenses')
      .insert({ ...check.draft, user_id: user.value.id, last_triggered_month })
      .select(COLUMNS)
      .single()
    if (error) return { ok: false, message: SAVE_FAILED }
    rules.value = [...rules.value, data].sort((a, b) => a.day_of_month - b.day_of_month)
    // 扣款日就是今天 → 立即入帳一筆
    const charged = await runDue(true)
    return { ok: true, charged }
  }

  const update = async (id: string, input: Partial<RecurringDraft>): Promise<RecurringMutationResult> => {
    const current = rules.value.find(r => r.id === id)
    if (!current) return { ok: false, message: '找不到這筆固定支出。' }
    const check = checkRecurringDraft(input, categoryNames())
    if (!check.ok) return check
    // 改了扣款日、本月還沒入帳，且新的扣款日已過 → 本月略過（與新建規則一致，不會一改就補扣）
    const today = localDateKey()
    const dayChanged = check.draft.day_of_month !== current.day_of_month
    const last_triggered_month = dayChanged && current.last_triggered_month !== today.slice(0, 7)
      ? skipMonthIfPast(check.draft.day_of_month, today) ?? current.last_triggered_month
      : current.last_triggered_month
    const { error } = await supabase.from('recurring_expenses').update({ ...check.draft, last_triggered_month }).eq('id', id)
    if (error) return { ok: false, message: SAVE_FAILED }
    rules.value = rules.value.map(r => r.id === id ? { ...r, ...check.draft, last_triggered_month } : r)
      .sort((a, b) => a.day_of_month - b.day_of_month)
    await runDue(true)
    return { ok: true }
  }

  /** 暫停後不再入帳；恢復時本月扣款日已過 → 從下月開始 */
  const setActive = async (id: string, active: boolean): Promise<RecurringMutationResult> => {
    const current = rules.value.find(r => r.id === id)
    if (!current) return { ok: false, message: '找不到這筆固定支出。' }
    const last_triggered_month = active
      ? skipMonthIfPast(current.day_of_month, localDateKey()) ?? current.last_triggered_month
      : current.last_triggered_month
    const { error } = await supabase.from('recurring_expenses').update({ is_active: active, last_triggered_month }).eq('id', id)
    if (error) return { ok: false, message: SAVE_FAILED }
    rules.value = rules.value.map(r => r.id === id ? { ...r, is_active: active, last_triggered_month } : r)
    if (active) await runDue(true)
    return { ok: true }
  }

  /** 刪除規則：已入帳的消費紀錄保留（recurring_id 清空，↻ 標記仍在） */
  const remove = async (id: string): Promise<RecurringMutationResult> => {
    const { error } = await supabase.from('recurring_expenses').delete().eq('id', id)
    if (error) return { ok: false, message: SAVE_FAILED }
    rules.value = rules.value.filter(r => r.id !== id)
    return { ok: true }
  }

  return { rules, activeCount, categoryNames, load, runDue, create, update, setActive, remove, pendingRecurring, recurringFrom, recurringToast, handleRecurringOutcome }
}
