/**
 * useCustomFields（動態欄位系統，Skills/product/ai-prompt-builder.md 第二節第 5 點）
 *
 * 登入用戶：讀寫 Supabase `user_custom_fields`（RLS 限本人）
 * 訪客：讀寫 localStorage `guest_custom_fields`（Phase 2 不做登入合併）
 *
 * 建立與改名都先跑 checkFieldDraft（收入類攔截、內建欄位、上限 3 個、名稱重複），資料庫另有上限 trigger 保險。
 */
import {
  checkFieldDraft,
  MAX_CUSTOM_FIELDS,
  type CustomField,
  type CustomFieldDraft,
  type FieldCommandResult,
} from '~/constants/customFields'

const GUEST_KEY = 'guest_custom_fields'

export function getGuestCustomFields(): CustomField[] {
  if (!import.meta.client) return []
  try {
    const all = JSON.parse(localStorage.getItem(GUEST_KEY) || '[]')
    return Array.isArray(all) ? all : []
  }
  catch { return [] }
}

function saveGuestCustomFields(fields: CustomField[]) {
  try { localStorage.setItem(GUEST_KEY, JSON.stringify(fields)) }
  catch {}
}

export type FieldMutationResult = { ok: true; field?: CustomField } | { ok: false; message: string }

const FIELD_COMMAND_FAILED = '新增欄位失敗，請稍後再試。'

export function useCustomFields() {
  const customFields = useState<CustomField[]>('customFields', () => [])
  // 記住是替誰載入的（使用者 id 或 guest）：登入狀態還沒還原時先載到訪客欄位，之後換帳號要重新載入，否則列表會用錯的欄位定義
  const loadedFor = useState<string | null>('customFieldsLoadedFor', () => null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = useSupabaseClient() as any
  const user = useSupabaseUser()

  const sortFields = (list: CustomField[]) => [...list].sort((a, b) => a.sort_order - b.sort_order)

  const load = async (force = false) => {
    const owner = user.value?.id ?? 'guest'
    if (!import.meta.client || (loadedFor.value === owner && !force)) return
    if (user.value) {
      const { data, error } = await supabase
        .from('user_custom_fields')
        .select('id, name, field_type, options, is_visible, sort_order')
        .eq('user_id', user.value.id)
        .order('sort_order', { ascending: true })
      customFields.value = error ? [] : (data ?? [])
      if (error) console.error('[useCustomFields] 載入失敗:', error)
    }
    else {
      customFields.value = sortFields(getGuestCustomFields())
    }
    loadedFor.value = owner
  }

  const dbErrorMessage = (error: { message?: string; code?: string }) =>
    error.message?.includes('custom_field_limit')
      ? `自訂欄位最多 ${MAX_CUSTOM_FIELDS} 個，已達上限。`
      : error.code === '23505' ? '已經有同名欄位了。' : '儲存失敗，請稍後再試。'

  const createField = async (draft: CustomFieldDraft): Promise<FieldMutationResult> => {
    await load()
    const check = checkFieldDraft(draft, customFields.value)
    if (!check.ok) return { ok: false, message: check.message }
    const sort_order = customFields.value.reduce((m, f) => Math.max(m, f.sort_order + 1), 0)

    if (user.value) {
      const { data, error } = await supabase
        .from('user_custom_fields')
        .insert({ ...check.field, user_id: user.value.id, sort_order })
        .select('id, name, field_type, options, is_visible, sort_order')
        .single()
      if (error) return { ok: false, message: dbErrorMessage(error) }
      customFields.value = sortFields([...customFields.value, data])
      return { ok: true, field: data }
    }

    const field: CustomField = { ...check.field, id: crypto.randomUUID(), is_visible: true, sort_order }
    customFields.value = sortFields([...customFields.value, field])
    saveGuestCustomFields(customFields.value)
    return { ok: true, field }
  }

  /** 改名、改選項、切換顯示；名稱與選項同樣經過護欄檢查 */
  const updateField = async (id: string, patch: Partial<Pick<CustomField, 'name' | 'field_type' | 'options' | 'is_visible'>>): Promise<FieldMutationResult> => {
    const current = customFields.value.find(f => f.id === id)
    if (!current) return { ok: false, message: '找不到這個欄位。' }
    const merged = { ...current, ...patch }
    const check = checkFieldDraft(merged, customFields.value.filter(f => f.id !== id))
    if (!check.ok) return { ok: false, message: check.message }
    const next: CustomField = { ...merged, ...check.field }

    if (user.value) {
      const { error } = await supabase
        .from('user_custom_fields')
        .update({ name: next.name, field_type: next.field_type, options: next.options, is_visible: next.is_visible })
        .eq('id', id)
      if (error) return { ok: false, message: dbErrorMessage(error) }
    }
    customFields.value = customFields.value.map(f => f.id === id ? next : f)
    if (!user.value) saveGuestCustomFields(customFields.value)
    return { ok: true, field: next }
  }

  /** 刪除欄位：舊紀錄的 custom_data 保留在資料庫，畫面與 AI 依現存欄位過濾（決策 C） */
  const deleteField = async (id: string): Promise<FieldMutationResult> => {
    if (user.value) {
      const { error } = await supabase.from('user_custom_fields').delete().eq('id', id)
      if (error) return { ok: false, message: dbErrorMessage(error) }
    }
    customFields.value = customFields.value.filter(f => f.id !== id)
    if (!user.value) saveGuestCustomFields(customFields.value)
    return { ok: true }
  }

  // ── 建欄位指令（首頁兩個 Tab、查詢結果頁共用；不扣額度） ─────────────────────
  /** 待確認的欄位提案，由 record.vue?mode=field 的「新增欄位」確認頁讀取 */
  const pendingFieldDraft = useState<CustomFieldDraft | null>('pendingFieldDraft', () => null)
  /** 建立成功後回首頁顯示的提示 */
  const fieldToast = useState<string>('fieldToast', () => '')

  /** 提案 → 進入確認頁並回傳 null；攔截 → 回傳要顯示的訊息 */
  const applyFieldCommand = (cmd: FieldCommandResult | null | undefined): string | null => {
    if (cmd?.status === 'proposal') {
      pendingFieldDraft.value = cmd.field
      navigateTo('/record?mode=field')
      return null
    }
    return cmd?.message ?? FIELD_COMMAND_FAILED
  }

  /** 呼叫 /api/field-command（只回提案或攔截訊息，不寫入資料庫） */
  const proposeField = async (text: string): Promise<string | null> => {
    try {
      const cmd = await $fetch<FieldCommandResult>('/api/field-command', {
        method: 'POST',
        body: { text, customFields: user.value ? [] : getGuestCustomFields() },
      })
      return applyFieldCommand(cmd)
    }
    catch (e) {
      console.error('[useCustomFields] 欄位指令失敗:', e)
      return FIELD_COMMAND_FAILED
    }
  }

  return { customFields, load, createField, updateField, deleteField, pendingFieldDraft, fieldToast, applyFieldCommand, proposeField }
}
