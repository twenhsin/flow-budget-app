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

export function useCustomFields() {
  const customFields = useState<CustomField[]>('customFields', () => [])
  const loaded = useState<boolean>('customFieldsLoaded', () => false)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const supabase = useSupabaseClient() as any
  const user = useSupabaseUser()

  const sortFields = (list: CustomField[]) => [...list].sort((a, b) => a.sort_order - b.sort_order)

  const load = async (force = false) => {
    if (!import.meta.client || (loaded.value && !force)) return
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
    loaded.value = true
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

  return { customFields, load, createField, updateField, deleteField }
}
