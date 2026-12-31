<template>
  <div class="records-screen">
    <!-- Month Navigation + Summary (fixed top) -->
    <div class="records-header">
      <div class="month-nav">
        <button class="month-arrow" @click="prevMonth">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <span class="month-label">{{ monthLabel }}</span>
        <button class="month-arrow" @click="nextMonth">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      <div class="month-summary">
        <span class="summary-label">支出</span>
        <span class="summary-total">-{{ monthTotal }}</span>
        <button class="recurring-btn" :class="{ active: recurringActiveCount > 0 }" @click="recurringModalVisible = true">
          <Repeat :size="14" :stroke-width="2" />
          固定支出{{ recurringActiveCount > 0 ? ` (${recurringActiveCount})` : '' }}
        </button>
        <button class="field-settings-btn" aria-label="欄位設定" title="欄位設定" @click="fieldsModalVisible = true">
          <SlidersHorizontal :size="18" :stroke-width="1.8" />
        </button>
      </div>
    </div>

    <!-- Records Body (scrollable middle) -->
    <div class="records-body">
      <ListeningIndicator :visible="isListening" :transcript="interimTranscript" />

      <div v-if="isLoading" class="records-empty">載入中...</div>
      <div v-else-if="dateGroups.length === 0" class="records-empty">本月尚無紀錄</div>

      <template v-else>
        <div v-for="group in dateGroups" :key="group.date" class="date-group">
          <div class="group-header">
            <span class="group-date">{{ group.dateLabel }}</span>
            <span class="group-subtotal">-{{ group.subtotal }}</span>
          </div>
          <div v-for="(record, i) in group.records" :key="record.id ?? i" class="record-row">
            <div class="cat-icon-wrap">
              <div class="cat-icon" :style="{ background: catColor(record.category) }">
                <CatIcon :category="record.category" :size="14" :stroke-width="1.8" />
              </div>
              <div v-if="record.id && newItemIds.includes(record.id)" class="cat-new-dot" />
            </div>
            <div class="row-info">
              <span class="row-name">{{ record.name }}</span>
              <!-- 類別同行：列表顯示中的單選欄位值以 · 並排，過長截斷；文字欄位只在編輯面板顯示 -->
              <span class="row-cat">{{ recordSubtitle(record.category, record.custom_data, customFields, !!record.recurring_month) }}</span>
            </div>
            <div class="row-trail">
              <span class="row-amount">-{{ record.amount }}</span>
              <button class="row-edit-btn" @click="openEdit(record)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- Bottom Input Bar (in-flow, above nav) -->
    <div v-if="quotaRemaining !== null" class="quota-remaining-hint">還剩 {{ quotaRemaining }} 次使用額度</div>
    <div class="input-bar-wrap">
      <div class="input-bar">
        <!-- 輪播提示同首頁紀錄 Tab（useHintRotation）；有字或組字中就隱藏 -->
        <div class="bar-field">
          <input
            ref="textInput"
            v-model="barValue"
            type="text"
            class="bar-input"
            :aria-label="hintText"
            maxlength="200"
            enterkeyhint="done"
            v-on="inputEvents"
            @keydown.enter="handleTextEnter"
          >
          <Transition name="hint-fade" mode="out-in">
            <span v-if="showHint" :key="hintText" class="bar-hint" aria-hidden="true">{{ hintText }}</span>
          </Transition>
        </div>
        <button class="bar-add-btn" @click="handleAddClick">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
        <div class="bar-icons">
          <button class="bar-icon-btn" :class="{ active: isListening }" @click="toggleVoice">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          </button>
          <button class="bar-icon-btn" @click="navigateTo('/camera')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    <!-- Nav spacer (reserves space for fixed BottomNav) -->
    <div class="nav-spacer" />

    <!-- EditSheet -->
    <EditSheet
      :visible="editVisible"
      :record="editingRecord"
      :bottom-offset="72"
      @close="editVisible = false"
      @save="saveEdit"
      @delete="deleteRecord"
    />

    <CustomFieldsModal :visible="fieldsModalVisible" @close="fieldsModalVisible = false" />
    <RecurringExpensesModal :visible="recurringModalVisible" @close="recurringModalVisible = false" @changed="fetchRecords" />

    <!-- Saving Overlay -->
    <div v-if="isSaving" class="saving-overlay">
      <div class="saving-spinner" />
    </div>

    <!-- Record success toast -->
    <div v-if="showRecordToast" class="record-success-toast">{{ recordToastMsg }}</div>

    <!-- Parse error toast -->
    <div v-if="parseError" class="parse-error-toast">{{ parseError }}</div>
    <QuotaModal v-if="quotaModalReason" :reason="quotaModalReason" @close="quotaModalReason = null" />
  </div>
</template>

<script setup lang="ts">
import { Repeat, SlidersHorizontal } from 'lucide-vue-next'
import type { BudgetRecord } from '~/types'
import { recordSubtitle } from '~/constants/customFields'
import { buildInputHints } from '~/constants/inputHints'
import { dateToCreatedAt, formatEntryDate, localDateKey } from '~/constants/entryDate'
import { isComposingEnter } from '~/utils/keyboard'
import { updateGuestExpense, deleteGuestExpense } from '~/composables/useGuestExpenses'

definePageMeta({ layout: 'default' })

const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { parseTextEntry, parseInput, parseDegraded } = useRecords()
const { checkQuota, incrementQuota } = useQuota()
const quotaModalReason = ref<'quota' | 'expired' | null>(null)
const quotaRemaining = ref<number | null>(null)
const hasNotification = useState('hasNotification', () => false)
const showRecordToast = ref(false)
// 補記到其他日期時，提示存到哪一天（跨月時新紀錄不會出現在目前月份）
const recordToastMsg = ref('已成功記錄')
const newItemIds = ref<string[]>([])

const triggerSuccess = (ids: string[]) => {
  if (parseDegraded.value) {
    parseError.value = 'AI 暫時無法使用，已用基本規則解析，請確認類別（本次不扣額度）'
    setTimeout(() => { parseError.value = '' }, 5000)
  }
  hasNotification.value = true
  showRecordToast.value = true
  newItemIds.value = [...newItemIds.value, ...ids]
  setTimeout(() => { showRecordToast.value = false }, 3000)
}

onUnmounted(() => {
  hasNotification.value = false
  newItemIds.value = []
})

const refreshRemaining = async () => {
  const q = await checkQuota()
  quotaRemaining.value = (q.remaining !== null && q.remaining <= 3) ? q.remaining : null
}

// Month state
const today = new Date()
const year = ref(today.getFullYear())
const month = ref(today.getMonth() + 1)

const monthLabel = computed(() => `${year.value}年${month.value}月`)

const prevMonth = () => {
  if (month.value === 1) { year.value--; month.value = 12 }
  else month.value--
}

const nextMonth = () => {
  if (month.value === 12) { year.value++; month.value = 1 }
  else month.value++
}

// Records
const allRecords = ref<BudgetRecord[]>([])
const isLoading = ref(false)
const isSaving = ref(false)

const monthTotal = computed(() => allRecords.value.reduce((s, r) => s + r.amount, 0))

interface DateGroup {
  date: string
  dateLabel: string
  subtotal: number
  records: BudgetRecord[]
}

const dateGroups = computed<DateGroup[]>(() => {
  const groups: Record<string, BudgetRecord[]> = {}
  for (const r of allRecords.value) {
    // 依裝置本地日期分組（created_at 為 UTC，直接切字串會把清晨 8 點前的消費分到前一天）
    const d = r.created_at ? localDateKey(r.created_at) : 'unknown'
    if (!groups[d]) groups[d] = []
    groups[d].push(r)
  }
  return Object.entries(groups)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, records]) => {
      const d = new Date(date + 'T00:00:00')
      const dateLabel = `${d.getMonth() + 1}月${d.getDate()}日`
      const subtotal = records.reduce((s, r) => s + r.amount, 0)
      return { date, dateLabel, subtotal, records }
    })
})

const fetchRecords = async () => {
  isLoading.value = true
  // 月份邊界用本地時間的月初換成 ISO，與日期分組一致
  const from = new Date(year.value, month.value - 1, 1).toISOString()
  const to = new Date(year.value, month.value, 1).toISOString()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (supabase as any)
    .from('expenses')
    .select('*')
    .gte('created_at', from)
    .lt('created_at', to)
    .order('created_at', { ascending: false })

  q = user.value ? q.eq('user_id', user.value.id) : q.is('user_id', null)

  const { data } = await q
  allRecords.value = data ?? []
  isLoading.value = false
}

watch([year, month], fetchRecords, { immediate: true })
// 登入狀態還原或切換帳號後，重新載入該帳號的紀錄與欄位定義
watch(() => user.value?.id, () => {
  fetchRecords()
  loadCustomFields()
  checkRecurring()
})

// Category icons
import { catColor as catColorBuiltin } from '~/constants/categories'
const { getCatColor, load: loadCategories } = useUserCategories()
const catColor = (name: string) => getCatColor(name) ?? catColorBuiltin(name)

// Custom fields（決策 B）：列表只顯示「列表顯示」開啟的單選欄位；所有欄位都在編輯面板查看與修改
const { customFields, load: loadCustomFields } = useCustomFields()
const fieldsModalVisible = ref(false)

// 固定支出：進入紀錄頁時檢查自動入帳，有新紀錄就重新載入並提示
const { activeCount: recurringActiveCount, load: loadRecurring, runDue, handleRecurringOutcome, recurringToast } = useRecurringExpenses()
const recurringModalVisible = ref(false)
const checkRecurring = async () => {
  await loadRecurring()
  const count = await runDue()
  if (!count) return
  await fetchRecords()
  recordToastMsg.value = `已自動記錄 ${count} 筆固定支出`
  showRecordToast.value = true
  setTimeout(() => { showRecordToast.value = false }, 3000)
}

onMounted(async () => {
  await Promise.all([loadCategories(), loadCustomFields()])
  checkRecurring()
  // 從固定支出確認卡片回來
  if (recurringToast.value) {
    recordToastMsg.value = recurringToast.value
    recurringToast.value = ''
    showRecordToast.value = true
    setTimeout(() => { showRecordToast.value = false }, 4000)
  }
  await refreshRemaining()
})

// Edit
const editVisible = ref(false)
const editingRecord = ref<BudgetRecord | null>(null)

const openEdit = (record: BudgetRecord) => {
  editingRecord.value = { ...record }
  editVisible.value = true
}

const saveEdit = async (record: BudgetRecord) => {
  if (!record.id) return
  editVisible.value = false
  isSaving.value = true
  // 改了日期：created_at 換成新的那天，時分秒沿用原本的時間（同一天內的先後順序不變）
  const original = editingRecord.value?.created_at
  const dateChanged = !!record.date && !!original && record.date !== localDateKey(original)
  const created_at = dateChanged ? dateToCreatedAt(record.date!, new Date(original!)) : undefined
  if (!user.value) {
    updateGuestExpense(record.id, { name: record.name, amount: record.amount, category: record.category, ...(created_at && { created_at }) })
  }
  else {
    // 存檔後改了類別 → 記為使用者修正（只改品項或金額不算）
    const categoryChanged = record.category !== editingRecord.value?.category
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).from('expenses').update({
      name: record.name,
      amount: record.amount,
      category: record.category,
      custom_data: record.custom_data ?? {},
      ...(created_at && { created_at }),
      ...(categoryChanged && { is_user_corrected: true, corrected_at: new Date().toISOString() }),
    }).eq('id', record.id)
  }
  isSaving.value = false
  await fetchRecords()
}

const deleteRecord = async () => {
  if (!editingRecord.value?.id) return
  editVisible.value = false
  isSaving.value = true
  if (!user.value) {
    deleteGuestExpense(editingRecord.value.id)
  }
  else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).from('expenses').delete().eq('id', editingRecord.value.id)
  }
  isSaving.value = false
  await fetchRecords()
}

// Text input
const textInput = ref<HTMLInputElement | null>(null)
const barValue = ref('')
// 輪播提示：與首頁紀錄 Tab 同一份清單（依現存自訂欄位組裝）
const barHints = computed(() => buildInputHints('record', customFields.value))
const { hintText, showHint, inputEvents } = useHintRotation(barHints, barValue)
const parseError = ref('')

// 一句話可解析成多筆，整批寫入
const saveNewRecord = async (input: BudgetRecord | BudgetRecord[]): Promise<string[]> => {
  const records = Array.isArray(input) ? input : [input]
  isSaving.value = true
  const todayKey = localDateKey()
  const pastDate = records.find(r => r.date && r.date !== todayKey)?.date
  recordToastMsg.value = pastDate ? `已記錄到 ${formatEntryDate(pastDate, todayKey)}` : '已成功記錄'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any).from('expenses').insert(records.map(record => ({
    name: record.name,
    amount: record.amount,
    category: record.category,
    input_method: 'text',
    user_id: user.value?.id ?? null,
    ai_category: record.aiCategory ?? null,
    custom_data: record.custom_data ?? {},
    // 補記（「昨日咖啡100」）：存成該天，時間沿用現在
    ...(record.date && record.date !== todayKey && { created_at: dateToCreatedAt(record.date) }),
  }))).select('id')
  isSaving.value = false
  await fetchRecords()
  return (data ?? []).map((r: { id: string }) => r.id)
}

const handleParseError = (e: unknown) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((e as any)?.data?.message === 'off_topic') {
    parseError.value = '請輸入消費紀錄，例如：午餐100元'
    setTimeout(() => { parseError.value = '' }, 4000)
    return true
  }
  return false
}

/**
 * 解析並直接存檔（紀錄頁不經確認頁）；固定支出語句改進確認卡片、不支援的週期只提示
 * 回傳 true＝已離開本頁或只顯示提示，呼叫端不用再刷新額度
 */
const submitEntry = async (text: string): Promise<boolean> => {
  const outcome = await parseInput(text)
  if (outcome.kind !== 'records') {
    const message = handleRecurringOutcome(outcome, '/records')
    if (message) {
      parseError.value = message
      setTimeout(() => { parseError.value = '' }, 6000)
      return true
    }
    if (!parseDegraded.value) await incrementQuota()
    return true
  }
  const ids = await saveNewRecord(outcome.records)
  if (!parseDegraded.value) await incrementQuota()
  triggerSuccess(ids)
  return false
}

const handleTextEnter = async (e: KeyboardEvent) => {
  if (isComposingEnter(e)) return
  const input = e.target as HTMLInputElement
  const val = input.value.trim()
  if (!val) return
  const quota = await checkQuota()
  if (!quota.allowed) {
    quotaModalReason.value = quota.reason
    return
  }
  barValue.value = ''
  try {
    if (await submitEntry(val)) return
    await refreshRemaining()
  }
  catch (err: unknown) {
    if (!handleParseError(err)) await saveNewRecord(parseTextEntry(val))
  }
}

const handleAddClick = async () => {
  const input = textInput.value
  if (!input) return
  const val = input.value.trim()
  if (!val) return
  const quota = await checkQuota()
  if (!quota.allowed) {
    quotaModalReason.value = quota.reason
    return
  }
  barValue.value = ''
  try {
    if (await submitEntry(val)) return
    await refreshRemaining()
  }
  catch (err: unknown) {
    if (!handleParseError(err)) await saveNewRecord(parseTextEntry(val))
  }
}

// Voice
const { isListening, interimTranscript, toggleVoice } = useVoiceInput({
  onFinal: async (text) => {
    const quota = await checkQuota()
    if (!quota.allowed) {
      quotaModalReason.value = quota.reason
      return
    }
    try {
      if (await submitEntry(text)) return
      await refreshRemaining()
    }
    catch { await saveNewRecord(parseTextEntry(text)) }
  },
})
</script>

<style scoped>
.record-success-toast {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  width: calc(100% - 48px);
  max-width: 382px;
  font-size: var(--size-body);
  font-weight: 500;
  color: var(--accent);
  text-align: center;
  padding: 10px 20px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.8);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  z-index: 50;
}

.quota-remaining-hint {
  font-size: var(--size-label);
  color: var(--accent);
  text-align: center;
  padding: 4px 0;
}

.records-screen {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  overflow: hidden;
  position: relative;
}

/* Header (month nav + summary) */
.records-header {
  flex-shrink: 0;
  position: relative;
  z-index: 1;
}

/* Month Navigation */
.month-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24px 8px 0;
}

.month-arrow {
  width: 44px;
  height: 44px;
  border: none;
  background: transparent;
  color: var(--text-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  border-radius: 50%;
  transition: background 0.15s;
}

.month-arrow:active {
  background: rgba(0, 0, 0, 0.06);
}

.month-arrow svg {
  width: 20px;
  height: 20px;
}

.month-label {
  font-size: var(--size-title);
  font-weight: 500;
  color: var(--text);
  letter-spacing: 0.04em;
}

/* Month Summary */
.month-summary {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 4px 24px 16px;
}

.summary-label {
  font-size: var(--size-label);
  color: var(--text-soft);
}

.summary-total {
  font-size: 28px;
  font-weight: 700;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.recurring-btn {
  margin-left: auto;
  align-self: center;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-accent);
  border-radius: var(--radius-pill);
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  color: var(--text-soft);
  white-space: nowrap;
  cursor: pointer;
}

.recurring-btn.active {
  color: var(--accent);
}

.recurring-btn:active {
  background: rgba(224, 122, 79, 0.1);
}

.field-settings-btn {
  align-self: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: color 0.15s;
}

.field-settings-btn:active {
  color: var(--accent);
  background: rgba(224, 122, 79, 0.1);
}

/* Records Body (scrollable) */
.records-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 0 16px 24px;
  position: relative;
  z-index: 1;
}

.records-empty {
  padding: 48px 16px;
  text-align: center;
  font-size: var(--size-body);
  color: var(--text-soft);
}

/* Date Group */
.date-group {
  background: var(--surface);
  border-radius: var(--radius-md);
  overflow: hidden;
  margin-bottom: 12px;
  box-shadow: var(--shadow-card);
  animation: rowIn 0.25s ease both;
}

.group-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
}

.group-date {
  font-size: var(--size-label);
  color: var(--text-soft);
}

.group-subtotal {
  font-size: var(--size-label);
  color: var(--text-soft);
  font-variant-numeric: tabular-nums;
}

/* Record Row */
.record-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 8px 10px 14px;
  border-bottom: 1px solid var(--border);
}

.record-row:last-child {
  border-bottom: none;
}

.cat-icon-wrap {
  position: relative;
  flex-shrink: 0;
}

.cat-icon {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cat-new-dot {
  position: absolute;
  top: 0;
  right: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.row-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.row-name {
  font-size: var(--size-body);
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-cat {
  font-size: var(--size-label);
  color: var(--text-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 金額緊接編輯鈕（編輯鈕 44px、圖示 20px，內距即為兩者間距） */
.row-trail {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.row-amount {
  font-size: var(--size-body);
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.row-edit-btn {
  flex-shrink: 0;
  background: none;
  border: none;
  color: var(--accent);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  transition: color 0.15s;
}

.row-edit-btn:active {
  color: var(--text);
}

.row-edit-btn svg {
  width: 20px;
  height: 20px;
}

/* Input Bar (in-flow, flex-shrink:0) */
.input-bar-wrap {
  flex-shrink: 0;
  padding: 8px 16px 24px;
  position: relative;
  z-index: 1;
}

.input-bar {
  display: flex;
  align-items: center;
  background: var(--surface);
  border-radius: var(--radius-pill);
  padding: 4px 4px 4px 20px;
  box-shadow: var(--shadow-sm);
}

.bar-field {
  position: relative;
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  align-items: center;
}

.bar-hint {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  pointer-events: none;
  font-size: var(--size-body);
  font-weight: 300;
  line-height: 1.3;
  color: var(--text-soft);
}

.hint-fade-enter-active,
.hint-fade-leave-active {
  transition: opacity var(--duration-slow) ease;
}

.hint-fade-enter-from,
.hint-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .hint-fade-enter-active,
  .hint-fade-leave-active {
    transition: none;
  }
}

.bar-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  border: none;
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-input);
  font-weight: 300;
  color: var(--text);
  outline: none;
}

.bar-input::placeholder {
  color: var(--text-soft);
}

.bar-add-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.18s;
}

.bar-add-btn:active {
  transform: scale(0.88);
}

.bar-add-btn svg {
  width: 20px;
  height: 20px;
}

.bar-icons {
  display: flex;
  align-items: center;
  border: 1px solid rgba(224, 122, 79, 0.4);
  border-radius: var(--radius-pill);
  padding: 2px;
  flex-shrink: 0;
}

.bar-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.18s;
  flex-shrink: 0;
}

.bar-icon-btn:active {
  transform: scale(0.88);
}

.bar-icon-btn.active {
  color: var(--text);
  animation: mic-pulse 1.5s ease infinite;
}

.bar-icon-btn svg {
  width: 20px;
  height: 20px;
}

/* Nav spacer (reserves height for fixed BottomNav) */
.nav-spacer {
  flex-shrink: 0;
  height: calc(72px + env(safe-area-inset-bottom));
}

/* Saving */
.saving-overlay {
  position: fixed;
  inset: 0;
  background: rgba(255, 255, 255, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 200;
}

.saving-spinner {
  width: 36px;
  height: 36px;
  border: 3px solid var(--border-accent);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.parse-error-toast {
  position: fixed;
  bottom: calc(88px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  background: var(--error-bg);
  color: white;
  font-size: var(--size-label);
  padding: 8px 16px;
  border-radius: var(--radius-lg);
  width: max-content;
  /* fixed 定位以視窗為準：寬度上限同主容器（430px − 左右各 24px），長句自動換行 */
  max-width: min(calc(100vw - 48px), 382px);
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
  line-height: 1.6;
  z-index: 100;
  pointer-events: none;
}
</style>
