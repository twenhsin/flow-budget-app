<template>
  <div class="record-screen">
    <div class="record-header">
      <div class="record-title">當前紀錄</div>
    </div>

    <div class="record-body">
      <ListeningIndicator :visible="isListening" :transcript="interimTranscript" />
      <RecordTable
        :records="pendingRecords"
        @edit="openEdit"
      />
    </div>

    <div v-if="quotaRemaining !== null" class="quota-remaining-hint">還剩 {{ quotaRemaining }} 次使用額度</div>
    <div class="action-bar">
      <div class="action-pill" :class="{ 'action-pill--full': mode === 'text' && !isConfirmMode }">
        <button class="action-side-btn" @click="handleCancel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        <template v-if="!isConfirmMode">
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
          :class="{ disabled: pendingRecords.length === 0 }"
          @click="confirmRecord"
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
import type { BudgetRecord, EntryMode } from '~/types'

definePageMeta({ layout: 'bare' })

const route = useRoute()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { pendingRecords, addRecord, removeRecord, updateRecord, clearRecords, parseTextEntry, parseTextEntryAI } = useRecords()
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
      for (const r of await parseTextEntryAI(text)) addRecord(r)
      await incrementQuota()
      await refreshRemaining()
    }
    catch { addRecord(parseTextEntry(text)) }
  },
})

const formattedDate = computed(() => {
  const d = new Date()
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
})

onMounted(async () => {
  if (mode.value === 'voice') startVoice()
  await refreshRemaining()
})

const handleTextEnter = async (e: KeyboardEvent) => {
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
    for (const r of await parseTextEntryAI(val)) addRecord(r)
    await incrementQuota()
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
    for (const r of await parseTextEntryAI(val)) addRecord(r)
    await incrementQuota()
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
  if (isConfirmMode.value) {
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
  const rows = pendingRecords.value.map((r) => {
    // 存檔前把 AI 建議的類別改掉 → 記為使用者修正（類別修正記憶，ai-prompt-builder 第二節）
    const corrected = !!r.aiCategory && r.category !== r.aiCategory
    return {
      name: r.name,
      amount: r.amount,
      category: r.category,
      input_method: isConfirmMode.value ? 'text' : mode.value,
      user_id: user.value?.id ?? null,
      ai_category: r.aiCategory ?? null,
      is_user_corrected: corrected,
      corrected_at: corrected ? now : null,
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
  white-space: nowrap;
  z-index: 20;
}
</style>
