<template>
  <div class="record-screen">
    <div class="record-header">
      <div class="record-title">{{ isFieldMode ? '新增欄位' : isRecurringMode ? '新增固定支出' : '當前紀錄' }}</div>
    </div>

    <div class="record-body">
      <ListeningIndicator :visible="isListening" :transcript="interimTranscript" />
      <!-- 建欄位提案：沿用當前紀錄的卡片版型，按 ✓ 才建立（不扣額度） -->
      <template v-if="isFieldMode">
        <div v-if="pendingFieldDraft" class="field-card">
          <div class="field-card-head">
            <span>欄位名稱</span>
            <span>{{ pendingFieldDraft.field_type === 'select' ? '單選' : '文字' }}</span>
          </div>
          <div class="field-card-row">
            <div class="field-card-info">
              <span class="field-card-name">{{ pendingFieldDraft.name }}</span>
              <span class="field-card-sub">{{ fieldDraftSummary }}</span>
            </div>
            <button class="field-card-edit" aria-label="編輯欄位" @click="fieldEditorVisible = true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </button>
          </div>
          <div v-if="pendingFieldDraft.options.length" class="field-card-options">
            <span v-for="opt in pendingFieldDraft.options" :key="opt" class="field-card-option">{{ opt }}</span>
          </div>
        </div>
        <p class="field-card-note">建立後，記帳時 AI 會自動填入這個欄位，也能在紀錄頁的欄位設定調整。建立欄位不扣使用額度。</p>
      </template>
      <!-- 對話建立固定支出：沿用同一張卡片版型，扣款日可直接調整，按 ✓ 才寫入 -->
      <template v-else-if="isRecurringMode">
        <div v-if="pendingRecurring?.length" class="field-card">
          <div class="field-card-head">
            <span>固定支出</span>
            <span>每月自動記帳</span>
          </div>
          <div v-for="(p, i) in pendingRecurring" :key="i" class="field-card-row recurring-row">
            <div class="field-card-info">
              <span class="field-card-name">{{ p.draft.item }} · ${{ p.draft.amount.toLocaleString('en-US') }}</span>
              <span class="field-card-sub">{{ proposalSubtitle(p.draft) }}</span>
              <label class="recurring-day">
                每月
                <select v-model.number="p.draft.day_of_month" class="recurring-day-select" @change="p.dayMissing = false">
                  <option v-for="d in 31" :key="d" :value="d">{{ d }} 號</option>
                </select>
                扣款
                <span v-if="p.dayMissing" class="recurring-day-warn">請確認扣款日</span>
              </label>
            </div>
            <button class="field-card-edit" aria-label="編輯固定支出" @click="recurringEditIndex = i">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
            </button>
          </div>
        </div>
        <p class="field-card-note">建立後每月到了扣款日自動記一筆；本月扣款日已過則從下個月開始，扣款日就是今天會立即記一筆。可在紀錄頁的「固定支出」暫停或修改。</p>
      </template>
      <RecordTable
        v-else
        :records="pendingRecords"
        @edit="openEdit"
      />
    </div>

    <div v-if="parseDegraded && !isProposalMode" class="quota-remaining-hint">AI 暫時無法使用，已用基本規則解析，請確認類別（本次不扣額度）</div>
    <div v-if="quotaRemaining !== null && !isProposalMode" class="quota-remaining-hint">還剩 {{ quotaRemaining }} 次使用額度</div>
    <div class="action-bar">
      <div class="action-pill" :class="{ 'action-pill--full': mode === 'text' && !isConfirmMode }">
        <button class="action-side-btn" @click="handleCancel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        <template v-if="!isConfirmMode && !isProposalMode">
          <button
            v-if="mode === 'voice'"
            class="action-center-btn"
            :class="{ active: isListening }"
            @click="toggleVoice"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          </button>
          <button v-else-if="mode === 'camera'" class="action-center-btn" @click="navigateTo('/camera')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </button>
          <div v-else class="action-center-input">
            <input
              ref="textInput"
              class="action-text-input"
              placeholder="輸入你的消費"
              maxlength="200"
              enterkeyhint="done"
              @keydown.enter="handleTextEnter"
            >
            <button class="text-add-btn" @click="handleTextAdd">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          </div>
        </template>

        <button
          class="action-side-btn action-confirm"
          :class="{ disabled: isFieldMode ? !pendingFieldDraft : isRecurringMode ? !pendingRecurring?.length : pendingRecords.length === 0 }"
          @click="isFieldMode ? confirmField() : isRecurringMode ? confirmRecurring() : confirmRecord()"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </button>
      </div>
    </div>

    <EditSheet
      :visible="editVisible"
      :record="editingRecord"
      @close="editVisible = false"
      @save="saveEdit"
      @delete="deleteFromEdit"
    />

    <RecurringEditor
      :visible="recurringEditIndex !== null"
      title="編輯固定支出"
      :initial="recurringEditIndex !== null ? pendingRecurring?.[recurringEditIndex]?.draft : null"
      @close="recurringEditIndex = null"
      @save="saveRecurringDraft"
    />

    <CustomFieldEditor
      :visible="fieldEditorVisible"
      title="編輯欄位"
      :initial="pendingFieldDraft"
      :existing="customFields"
      @close="fieldEditorVisible = false"
      @save="saveFieldDraft"
    />

    <!-- 儲存中 overlay -->
    <div v-if="isSaving" class="saving-overlay">
      <div class="saving-spinner" />
    </div>

    <!-- 錯誤 toast -->
    <div v-if="saveError" class="save-error-toast">{{ saveError }}</div>
    <QuotaModal v-if="quotaModalReason" :reason="quotaModalReason" @close="quotaModalReason = null" />
  </div>
</template>

<script setup lang="ts">
import type { BudgetRecord, CustomFieldDraft, EntryMode } from '~/types'
import type { RecurringDraft } from '~/constants/recurring'
import { liveCustomData } from '~/constants/customFields'
import { isComposingEnter } from '~/utils/keyboard'
import { dateToCreatedAt, localDateKey } from '~/constants/entryDate'

definePageMeta({ layout: 'bare' })

const route = useRoute()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { pendingRecords, parseDegraded, addRecord, removeRecord, updateRecord, clearRecords, parseTextEntry, parseInput } = useRecords()

/**
 * 解析並加入當前紀錄；固定支出語句改進確認卡片、不支援的週期只提示
 * 回傳 true＝已交給固定支出流程，呼叫端不再扣額度
 */
const addFromText = async (text: string): Promise<boolean> => {
  const outcome = await parseInput(text)
  if (outcome.kind === 'records') {
    for (const r of outcome.records) addRecord(r)
    return false
  }
  const message = handleRecurringOutcome(outcome, route.fullPath)
  if (message) {
    saveError.value = message
    setTimeout(() => { saveError.value = '' }, 6000)
  }
  else if (!parseDegraded.value) await incrementQuota()
  return true
}
const hasNotification = useState('hasNotification', () => false)
const { checkQuota, incrementQuota } = useQuota()
const quotaModalReason = ref<'quota' | 'expired' | null>(null)
const quotaRemaining = ref<number | null>(null)

const refreshRemaining = async () => {
  const q = await checkQuota()
  quotaRemaining.value = (q.remaining !== null && q.remaining <= 3) ? q.remaining : null
}

const mode = computed<EntryMode>(() => (route.query.mode as EntryMode) || 'text')
const isConfirmMode = computed(() => route.query.mode === 'confirm')
const isFieldMode = computed(() => route.query.mode === 'field')
const isRecurringMode = computed(() => route.query.mode === 'recurring')
// 提案確認頁（新增欄位、新增固定支出）：不顯示輸入列與額度提示
const isProposalMode = computed(() => isFieldMode.value || isRecurringMode.value)
const textInput = ref<HTMLInputElement | null>(null)
const editVisible = ref(false)
const editingIndex = ref(-1)
const editingRecord = ref<BudgetRecord | null>(null)
const isSaving = ref(false)
const saveError = ref('')

const { isListening, interimTranscript, startVoice, stopVoice, toggleVoice } = useVoiceInput({
  onFinal: async (text) => {
    const quota = await checkQuota()
    if (!quota.allowed) {
      quotaModalReason.value = quota.reason
      return
    }
    try {
      if (await addFromText(text)) return
      if (!parseDegraded.value) await incrementQuota()
      await refreshRemaining()
    }
    catch { addRecord(parseTextEntry(text)) }
  },
})

const formattedDate = computed(() => {
  const d = new Date()
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
})

// ── 新增欄位確認（建欄位指令的提案） ──────────────────────────────────────────
const { customFields, load: loadCustomFields, createField, pendingFieldDraft, fieldToast } = useCustomFields()
const fieldEditorVisible = ref(false)

const fieldDraftSummary = computed(() => {
  const d = pendingFieldDraft.value
  if (!d) return ''
  return d.field_type === 'select' ? `單選欄位 · ${d.options.length} 個選項` : '文字欄位 · 記帳時自由輸入'
})

const saveFieldDraft = (draft: CustomFieldDraft) => {
  pendingFieldDraft.value = draft
  fieldEditorVisible.value = false
}

const confirmField = async () => {
  if (!pendingFieldDraft.value) return
  isSaving.value = true
  const r = await createField(pendingFieldDraft.value)
  isSaving.value = false
  if (!r.ok) {
    saveError.value = r.message
    setTimeout(() => { saveError.value = '' }, 5000)
    return
  }
  fieldToast.value = `已新增「${r.field?.name}」欄位`
  pendingFieldDraft.value = null
  navigateTo('/')
}

// ── 新增固定支出確認（對話建立的提案） ────────────────────────────────────────
const { pendingRecurring, recurringFrom, recurringToast, create: createRecurring, handleRecurringOutcome } = useRecurringExpenses()
const recurringEditIndex = ref<number | null>(null)

const proposalSubtitle = (d: RecurringDraft) => {
  const data = liveCustomData(d.custom_data, customFields.value)
  return [d.category, ...customFields.value.filter(f => data[f.id]).map(f => data[f.id])].join(' · ')
}

const saveRecurringDraft = (draft: RecurringDraft) => {
  const i = recurringEditIndex.value
  if (i !== null && pendingRecurring.value?.[i]) {
    // 在表單改過扣款日也算確認過
    pendingRecurring.value[i] = { draft, dayMissing: pendingRecurring.value[i].dayMissing && draft.day_of_month === pendingRecurring.value[i].draft.day_of_month }
  }
  recurringEditIndex.value = null
}

const confirmRecurring = async () => {
  const list = pendingRecurring.value
  if (!list?.length) return
  isSaving.value = true
  const created: string[] = []
  let charged = 0
  for (const p of [...list]) {
    const r = await createRecurring(p.draft)
    if (!r.ok) {
      isSaving.value = false
      // 已建立的移出清單，留下失敗的讓使用者修改後再按 ✓
      pendingRecurring.value = list.slice(created.length)
      saveError.value = r.message
      setTimeout(() => { saveError.value = '' }, 5000)
      return
    }
    created.push(`「${p.draft.item}」（每月 ${p.draft.day_of_month} 號）`)
    charged += r.charged ?? 0
  }
  isSaving.value = false
  recurringToast.value = `已新增固定支出${created.join('、')}${charged ? `，今天已自動記錄 ${charged} 筆` : ''}`
  pendingRecurring.value = null
  navigateTo(recurringFrom.value || '/')
}

onMounted(async () => {
  if (isRecurringMode.value) {
    if (!pendingRecurring.value?.length) return navigateTo('/')
    await loadCustomFields()
    return
  }
  if (isFieldMode.value) {
    // 重新整理後提案已遺失 → 回首頁
    if (!pendingFieldDraft.value) return navigateTo('/')
    await loadCustomFields()
    return
  }
  if (mode.value === 'voice') startVoice()
  await refreshRemaining()
})

const handleTextEnter = async (e: KeyboardEvent) => {
  if (isComposingEnter(e)) return
  const input = e.target as HTMLInputElement
  const val = input.value.trim()
  if (!val) return
  const quota = await checkQuota()
  if (!quota.allowed) {
    saveError.value = quota.reason === 'expired'
      ? 'Demo 使用期限已到期（30天）'
      : 'Demo 額度已用完（10次）'
    setTimeout(() => { saveError.value = '' }, 4000)
    return
  }
  input.value = ''
  try {
    if (await addFromText(val)) return
    if (!parseDegraded.value) await incrementQuota()
    await refreshRemaining()
  }
  catch (err: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((err as any)?.data?.message === 'off_topic') {
      saveError.value = '請輸入消費紀錄，例如：午餐100元'
      setTimeout(() => { saveError.value = '' }, 4000)
    }
    else { addRecord(parseTextEntry(val)) }
  }
}

const handleTextAdd = async () => {
  const input = textInput.value
  if (!input) return
  const val = input.value.trim()
  if (!val) return
  const quota = await checkQuota()
  if (!quota.allowed) {
    saveError.value = quota.reason === 'expired'
      ? 'Demo 使用期限已到期（30天）'
      : 'Demo 額度已用完（10次）'
    setTimeout(() => { saveError.value = '' }, 4000)
    return
  }
  input.value = ''
  input.focus()
  try {
    if (await addFromText(val)) return
    if (!parseDegraded.value) await incrementQuota()
    await refreshRemaining()
  }
  catch (err: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((err as any)?.data?.message === 'off_topic') {
      saveError.value = '請輸入消費紀錄，例如：午餐100元'
      setTimeout(() => { saveError.value = '' }, 4000)
    }
    else { addRecord(parseTextEntry(val)) }
  }
}

const openEdit = (index: number) => {
  editingIndex.value = index
  editingRecord.value = { ...pendingRecords.value[index] }
  editVisible.value = true
}

const saveEdit = (record: BudgetRecord) => {
  // EditSheet 只回傳表單欄位，合併回原紀錄以保留 aiCategory（修正判斷用）
  updateRecord(editingIndex.value, { ...pendingRecords.value[editingIndex.value], ...record })
  editVisible.value = false
}

const deleteFromEdit = () => {
  removeRecord(editingIndex.value)
  editVisible.value = false
}

const handleCancel = () => {
  if (isRecurringMode.value) {
    pendingRecurring.value = null
    navigateTo(recurringFrom.value || '/')
  }
  else if (isFieldMode.value) {
    pendingFieldDraft.value = null
    navigateTo('/')
  }
  else if (isConfirmMode.value) {
    clearRecords()
    navigateTo('/')
  }
  else {
    navigateTo('/')
  }
}

const confirmRecord = async () => {
  if (pendingRecords.value.length === 0) return
  stopVoice()

  isSaving.value = true
  saveError.value = ''

  const now = new Date().toISOString()
  const today = localDateKey()
  const rows = pendingRecords.value.map((r) => {
    // 存檔前把建議類別（AI 或降級規則）改掉 → 記為使用者修正（類別修正記憶，ai-prompt-builder 第二節）
    const suggested = r.aiCategory ?? r.suggestedCategory
    const corrected = !!suggested && r.category !== suggested
    return {
      name: r.name,
      amount: r.amount,
      category: r.category,
      input_method: isConfirmMode.value ? 'text' : mode.value,
      user_id: user.value?.id ?? null,
      ai_category: r.aiCategory ?? null,
      is_user_corrected: corrected,
      corrected_at: corrected ? now : null,
      custom_data: r.custom_data ?? {},
      // 補記（昨天、前天或在編輯面板改過日期）：日期換成該天、時間沿用現在；今天則交給資料庫預設
      ...(r.date && r.date !== today && { created_at: dateToCreatedAt(r.date) }),
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any).from('expenses').insert(rows)

  isSaving.value = false

  if (error) {
    saveError.value = `儲存失敗：${error.message}`
    setTimeout(() => { saveError.value = '' }, 5000)
    return
  }

  const hasNotification = useState('hasNotification', () => false)
  hasNotification.value = true
  clearRecords()
  navigateTo('/')
}
</script>

<style scoped>
.quota-remaining-hint {
  font-size: var(--size-label);
  color: var(--accent);
  text-align: center;
  padding-bottom: 6px;
}

.record-screen {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
  background: linear-gradient(160deg, #FDF0E6 0%, #FBDFC8 55%, #F5C8A8 100%);
  position: relative;
}

.record-header {
  padding: 40px 24px 4px;
}

.record-title {
  font-family: 'Noto Sans TC', sans-serif;
  font-size: 24px;
  font-weight: 300;
  margin-bottom: 4px;
}


.record-body {
  flex: 1;
  padding: 20px 24px 16px;
  overflow-y: auto;
}

.action-bar {
  padding: 12px 24px calc(28px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  justify-content: center;
}

.action-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--surface);
  border-radius: var(--radius-pill);
  padding: 8px;
  backdrop-filter: blur(12px);
  box-shadow: var(--shadow-card);
}

.action-side-btn {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--text-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.18s;
}

.action-side-btn svg {
  width: 20px;
  height: 20px;
}

.action-side-btn:active {
  background: rgba(0, 0, 0, 0.06);
}

.action-center-btn {
  width: 60px;
  height: 44px;
  border-radius: var(--radius-lg);
  border: none;
  background: var(--surface);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.2s;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
}

.action-center-btn svg {
  width: 20px;
  height: 20px;
}

.action-center-btn.active {
  background: rgba(224, 122, 79, 0.15);
  color: var(--text);
  animation: mic-pulse 1.5s ease infinite;
}

.action-center-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.action-center-input {
  flex: 1;
  min-width: 0;
  height: 44px;
  border-radius: var(--radius-lg);
  background: var(--surface);
  display: flex;
  align-items: center;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06);
  overflow: hidden;
}

.action-text-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-input);
  font-weight: 300;
  color: var(--text);
  text-align: center;
  outline: none;
  padding: 0 16px;
}

.text-add-btn {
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
  margin-right: 4px;
  transition: all 0.18s;
}

.text-add-btn:active {
  transform: scale(0.88);
}

.text-add-btn svg {
  width: 20px;
  height: 20px;
}

.action-text-input::placeholder {
  color: var(--text-soft);
}

.action-confirm {
  background: var(--accent);
  color: white;
  box-shadow: var(--shadow-btn);
}

.action-confirm:active {
  transform: scale(0.92);
}

.action-confirm.disabled {
  background: var(--disabled);
  box-shadow: none;
  pointer-events: none;
}

.action-confirm svg {
  width: 20px;
  height: 20px;
}

.action-pill--full {
  width: 100%;
}

.saving-overlay {
  position: fixed;
  inset: 0;
  background: rgba(255, 255, 255, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 20;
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

.save-error-toast {
  position: fixed;
  bottom: calc(120px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  background: var(--error-bg);
  color: white;
  font-size: var(--size-body);
  padding: 10px 20px;
  border-radius: var(--radius-lg);
  width: max-content;
  /* fixed 定位以視窗為準：寬度上限同主容器（430px − 左右各 24px），長句自動換行 */
  max-width: min(calc(100vw - 48px), 382px);
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
  line-height: 1.6;
  z-index: 20;
}

/* ── 新增欄位確認卡片（對齊 RecordTable 卡片版型） ── */
.field-card {
  background: var(--surface);
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: var(--shadow-card);
}

.field-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  font-size: var(--size-label);
  color: var(--text-soft);
  border-bottom: 1px solid var(--border);
}

.field-card-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 8px 10px 16px;
}

.field-card-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.field-card-name {
  font-size: var(--size-body);
  color: var(--text);
}

.field-card-sub {
  font-size: var(--size-label);
  color: var(--text-soft);
}

.field-card-edit {
  background: none;
  border: none;
  color: var(--accent);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
}

.field-card-edit:active {
  color: var(--text);
}

.field-card-edit svg {
  width: 20px;
  height: 20px;
}

.field-card-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0 16px 14px;
}

.field-card-option {
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-accent);
  font-size: var(--size-label);
  color: var(--accent);
}

.recurring-row {
  align-items: flex-start;
}

.recurring-day {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  font-size: var(--size-label);
  color: var(--text-soft);
}

.recurring-day-select {
  min-height: 36px;
  padding: 4px 10px;
  border: 1.5px solid var(--border-accent);
  border-radius: var(--radius-md);
  background: white;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-input);
  color: var(--text);
  outline: none;
}

.recurring-day-warn {
  font-weight: 500;
  color: var(--accent);
}

.field-card-note {
  margin-top: 12px;
  padding: 0 4px;
  font-size: var(--size-label);
  color: var(--text-soft);
  line-height: 1.6;
}
</style>
