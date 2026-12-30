<template>
  <div class="home-screen">
    <div class="home-header">讓 AI 幫你整理每一筆消費</div>
    <Transition name="fade" mode="out-in">
      <h1 :key="activeTab" class="home-headline" v-html="currentHeadline" />
    </Transition>
    <div class="home-hero">
      <div class="mode-tabs">
        <button
          v-for="tab in tabs"
          :key="tab.value"
          class="mode-tab"
          :class="{ active: activeTab === tab.value }"
          @click="activeTab = tab.value"
        >
          {{ tab.label }}
        </button>
        <span v-if="quotaRemaining !== null" class="quota-remaining-hint">剩 {{ quotaRemaining }} 次使用額度</span>
      </div>

      <ListeningIndicator :visible="isListening" :transcript="interimTranscript" />

      <div v-if="showSuccessToast" class="record-success-toast">{{ successToastMsg }}</div>
      <div class="input-bar">
        <!-- 輪播提示用疊在輸入框上的文字（原生 placeholder 無法淡入淡出）；有字或組字中就隱藏 -->
        <div class="input-field">
          <input
            ref="textInput"
            v-model="inputValue"
            type="text"
            maxlength="200"
            :aria-label="hintText"
            :disabled="isQuerying"
            enterkeyhint="done"
            @focus="isFocused = true"
            @blur="isFocused = false"
            @compositionstart="isComposing = true"
            @compositionend="isComposing = false"
            @keydown.enter="!isComposingEnter($event) && handleSubmit()"
          >
          <Transition name="hint-fade" mode="out-in">
            <span v-if="showHint" :key="hintText" class="input-hint" aria-hidden="true">{{ hintText }}</span>
          </Transition>
        </div>
        <button class="add-btn" :disabled="!inputValue.trim() || isQuerying" @click="handleSubmit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
        <div class="input-icons">
          <button class="icon-btn" :class="{ active: isListening }" :disabled="isQuerying" title="語音" @click.stop="toggleVoice">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          </button>
          <button v-if="activeTab === 'record'" class="icon-btn" title="拍照" @click.stop="goCamera">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </button>
        </div>
      </div>
    </div>
    <div v-if="queryError" class="query-error-toast">{{ queryError }}</div>
    <QuotaModal v-if="quotaModalReason" :reason="quotaModalReason" @close="quotaModalReason = null" />

    <!-- 模糊意圖提問：沒有金額、像是「增加消費地點」→ 問使用者要建欄位還是記帳 -->
    <Transition name="fade">
      <div v-if="intentName" class="intent-overlay" @click.self="retypeExpense">
        <div class="intent-card">
          <p class="intent-text">您是想新增「{{ intentName }}」自訂欄位，還是要記錄一筆消費呢？</p>
          <div class="intent-actions">
            <button class="intent-btn intent-btn--soft" @click="retypeExpense">重新輸入消費</button>
            <button class="intent-btn intent-btn--primary" @click="goCreateField">前往新增欄位</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import type { HomeTab } from '~/types'
import { getGuestExpenses } from '~/composables/useGuestExpenses'
import { getGuestCustomFields } from '~/composables/useCustomFields'
import { isComposingEnter } from '~/utils/keyboard'
import { checkFieldDraft, detectFieldCommand, detectFieldIntent, isIncomeLike, type FieldCommandResult } from '~/constants/customFields'
import { buildInputHints } from '~/constants/inputHints'

definePageMeta({ layout: 'default' })

const user = useSupabaseUser()
const { clearRecords, addRecord, parseTextEntry, parseTextEntryAI, parseDegraded } = useRecords()
const { categories } = useUserCategories()
const { checkQuota, incrementQuota } = useQuota()
const { customFields, load: loadCustomFields, proposeField, applyFieldCommand, pendingFieldDraft, fieldToast } = useCustomFields()
const quotaModalReason = ref<'quota' | 'expired' | null>(null)
const quotaRemaining = ref<number | null>(null)

const refreshRemaining = async () => {
  const q = await checkQuota()
  quotaRemaining.value = (q.remaining !== null && q.remaining <= 3) ? q.remaining : null
}

onMounted(async () => {
  loadCustomFields()
  await refreshRemaining()
  const savedCount = useState<number>('savedCount', () => 0)
  if (savedCount.value > 0) {
    showToast(`已成功記錄 ${savedCount.value} 筆消費`)
    savedCount.value = 0
  }
  if (fieldToast.value) {
    showToast(fieldToast.value)
    fieldToast.value = ''
  }
})

// Tabs
const activeTab = ref<HomeTab>('record')
const tabs = [
  { value: 'record' as HomeTab, label: '紀錄' },
  { value: 'query' as HomeTab, label: '查詢' },
]

const headlines: Record<HomeTab, string> = {
  record: '記下每一筆，<br>建立你的<br>消費全貌',
  query: '輸入條件，<br>算出你想知道<br>的每一個數字',
}

const currentHeadline = computed(() => headlines[activeTab.value])

// Input
const textInput = ref<HTMLInputElement | null>(null)
const inputValue = ref('')
const isQuerying = ref(false)
const queryError = ref('')
const showSuccessToast = ref(false)
const successToastMsg = ref('')

// 輸入框輪播提示：依 Tab 與現存自訂欄位組裝（欄位增刪後 computed 自動更新）
const HINT_INTERVAL_MS = 3500
const isFocused = ref(false)
const isComposing = ref(false)
const hintIndex = ref(0)
const inputHints = computed(() => buildInputHints(activeTab.value, customFields.value))
const hintText = computed(() => isQuerying.value ? 'AI 分析中...' : inputHints.value[hintIndex.value % inputHints.value.length])
const showHint = computed(() => !inputValue.value && !isComposing.value)
// 聚焦、已有文字、組字中或查詢中都停止輪播，避免干擾打字與輸入法
const hintPaused = computed(() => isFocused.value || inputValue.value.trim().length > 0 || isComposing.value || isQuerying.value)
let hintTimer: ReturnType<typeof setInterval> | undefined

const restartHintRotation = () => {
  clearInterval(hintTimer)
  hintTimer = undefined
  if (hintPaused.value) return
  hintTimer = setInterval(() => { hintIndex.value = (hintIndex.value + 1) % inputHints.value.length }, HINT_INTERVAL_MS)
}

// 切換 Tab 從第一句開始
watch(activeTab, () => { hintIndex.value = 0 })
watch([hintPaused, activeTab], restartHintRotation)
onMounted(restartHintRotation)
onUnmounted(() => clearInterval(hintTimer))

const showToast = (msg: string) => {
  successToastMsg.value = msg
  showSuccessToast.value = true
  setTimeout(() => { showSuccessToast.value = false }, 3000)
}

interface QueryResult {
  title: string
  queryType: 'total' | 'list' | 'ranking' | 'monthly' | 'grouped'
  total: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  items: any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  groups: any[]
  dateFrom: string
  dateTo: string
  // 反問與推理欄位整包交給 query-result.vue 渲染
  action?: string
  summary_text?: string | null
  clarification?: { question: string; options: { label: string; refined_query: string }[] } | null
  field_command?: FieldCommandResult
}
const queryResult = useState<QueryResult | null>('queryResult', () => null)

const showQueryError = (msg: string, ms = 4000) => {
  queryError.value = msg
  setTimeout(() => { queryError.value = '' }, ms)
}

// 模糊意圖提問（紀錄 Tab）：「增加消費地點」這類沒有金額的句子
const intentName = ref('')
const intentText = ref('')

const retypeExpense = () => {
  inputValue.value = intentText.value
  intentName.value = ''
  nextTick(() => textInput.value?.focus())
}

// 直接以屬性詞產生文字欄位提案（不呼叫 AI），同樣經過護欄，進「新增欄位」確認頁後可再改類型與選項
const goCreateField = async () => {
  const name = intentName.value
  intentName.value = ''
  await loadCustomFields()
  const check = checkFieldDraft({ name, field_type: 'text', options: [] }, customFields.value)
  if (!check.ok) {
    showQueryError(check.message, 6000)
    return
  }
  pendingFieldDraft.value = check.field
  navigateTo('/record?mode=field')
}

const handleSubmit = async () => {
  const val = inputValue.value.trim()
  if (!val || isQuerying.value) return
  stopVoice()

  // 建欄位指令（決策 D：紀錄、查詢兩個 Tab 都認得）：在額度檢查之前攔截，提案與護欄攔截都不扣額度
  if (detectFieldCommand(val)) {
    inputValue.value = ''
    isQuerying.value = true
    queryError.value = ''
    const message = await proposeField(val)
    isQuerying.value = false
    if (message) showQueryError(message, 6000)
    return
  }

  // 紀錄 Tab：沒有金額、像是「新增／增加／建立＋屬性詞」→ 先問意圖，不送 AI、不扣額度
  const attr = activeTab.value === 'record' ? detectFieldIntent(val) : null
  if (attr && !isIncomeLike(attr)) {
    inputValue.value = ''
    intentText.value = val
    intentName.value = attr
    return
  }

  const quota = await checkQuota()
  if (!quota.allowed) {
    quotaModalReason.value = quota.reason
    return
  }

  if (activeTab.value === 'record') {
    inputValue.value = ''
    clearRecords()
    try {
      for (const r of await parseTextEntryAI(val)) addRecord(r)
      // 整批解析只扣 1 次額度（與 record.vue／records.vue 一致；原本首頁記帳漏扣）；AI 不可用的降級解析不扣
      if (!parseDegraded.value) await incrementQuota()
    }
    catch (e: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if ((e as any)?.data?.message === 'off_topic') {
        queryError.value = '請輸入消費紀錄，例如：午餐100元'
        setTimeout(() => { queryError.value = '' }, 4000)
        return
      }
      addRecord(parseTextEntry(val))
    }
    navigateTo('/record?mode=confirm')
    return
  }

  // query tab
  inputValue.value = ''
  isQuerying.value = true
  queryError.value = ''
  try {
    const body: Record<string, unknown> = {
      question: val,
      userCategories: categories.value.map(c => c.name),
    }
    if (!user.value) {
      body.guestExpenses = getGuestExpenses()
      body.customFields = getGuestCustomFields()
    }
    const data = await $fetch<QueryResult>('/api/query-expenses', {
      method: 'POST',
      body,
    })
    // 後端也偵測到建欄位指令（保險）：同樣進確認頁或顯示攔截訊息，不扣額度
    if (data.action === 'create_custom_field' || data.action === 'field_rejected') {
      const message = applyFieldCommand(data.field_command)
      if (message) showQueryError(message, 6000)
      return
    }
    queryResult.value = data
    if (isBillableQueryAction(data.action)) await incrementQuota()
    navigateTo('/query-result')
  }
  catch (e: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    queryError.value = (e as any)?.data?.message === 'off_topic'
      ? '請輸入消費相關查詢，例如：本月餐費多少'
      : '查詢失敗，請重試'
    setTimeout(() => { queryError.value = '' }, 4000)
  }
  finally {
    isQuerying.value = false
  }
}

// Voice
const { isListening, interimTranscript, stopVoice, toggleVoice } = useVoiceInput({
  onFinal: (text) => { inputValue.value = text },
  onInterim: (text) => { inputValue.value = text },
})

// Camera
const goCamera = () => {
  clearRecords()
  navigateTo('/camera')
}


</script>

<style scoped>
.record-success-toast {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  width: calc(100% - 48px);
  max-width: 382px;
  font-size: var(--size-label);
  color: var(--accent);
  text-align: center;
  padding: 10px 20px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.8);
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  z-index: 50;
}

.quota-remaining-hint {
  font-size: var(--size-title);
  color: #8b5e3c;
  margin-left: auto;
}

.home-screen {
  display: flex;
  flex-direction: column;
  flex: 1;
  position: relative;
  overflow: hidden;
}

.home-header,
.home-headline,
.home-hero {
  position: relative;
  z-index: 1;
}

.home-header {
  padding: 52px 24px 0;
  font-size: var(--size-title);
  color: var(--text-soft);
  letter-spacing: 0.05em;
}

.home-headline {
  font-family: 'Chivo Mono', monospace;
  font-size: 42px;
  font-weight: 300;
  line-height: 1.6;
  color: var(--text);
  padding: 0 24px;
  margin-top: 48px;
}

.home-hero {
  flex: 1;
  padding: 20px 24px 32px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.mode-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}

.mode-tab {
  padding: 9px 20px;
  border-radius: var(--radius-pill);
  font-size: var(--size-body);
  border: none;
  cursor: pointer;
  transition: all 0.2s;
  background: var(--surface);
  color: var(--text);
  font-family: 'Noto Sans TC', sans-serif;
  font-weight: 300;
}

.mode-tab.active {
  background: var(--accent);
  color: white;
  font-weight: 500;
}

.input-bar {
  display: flex;
  align-items: center;
  background: var(--surface);
  border-radius: var(--radius-pill);
  padding: 4px 4px 4px 20px;
  box-shadow: var(--shadow-card);
  overflow: hidden;
}

.input-field {
  position: relative;
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  align-items: center;
}

.input-bar input {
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

/* 375px 寬一行約 13 字，長句最多換成兩行 */
.input-hint {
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

/* + submit button */
.add-btn {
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

.add-btn:active {
  transform: scale(0.88);
}

.add-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.add-btn svg {
  width: 20px;
  height: 20px;
}

.input-icons {
  display: flex;
  align-items: center;
  gap: 0;
  flex-shrink: 0;
  border: 1px solid rgba(224, 122, 79, 0.4);
  border-radius: var(--radius-pill);
  padding: 2px;
}

.icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--accent);
  transition: all 0.18s;
  flex-shrink: 0;
}

.icon-btn:active {
  transform: scale(0.88);
}

.icon-btn.active {
  color: var(--text);
  animation: mic-pulse 1.5s ease infinite;
}

.icon-btn svg {
  width: 20px;
  height: 20px;
}

.icon-btn:first-child {
  padding-left: 4px;
}

.icon-btn:last-child {
  padding-right: 4px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.intent-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 60;
  background: var(--overlay);
  backdrop-filter: blur(4px);
  padding: 24px;
}

.intent-card {
  width: 100%;
  max-width: 382px;
  padding: 24px;
  border-radius: var(--radius-lg);
  background: var(--surface-solid);
  box-shadow: var(--shadow-modal);
}

.intent-text {
  font-size: var(--size-body);
  color: var(--text);
  line-height: 1.6;
  margin-bottom: 20px;
}

.intent-actions {
  display: flex;
  gap: 8px;
}

.intent-btn {
  flex: 1;
  padding: 10px;
  border-radius: var(--radius-pill);
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  cursor: pointer;
  transition: all 0.18s;
}

.intent-btn--soft {
  border: 1px solid var(--border-accent);
  background: transparent;
  color: var(--accent);
}

.intent-btn--primary {
  border: none;
  background: var(--accent);
  color: white;
  box-shadow: var(--shadow-btn);
}

.intent-btn:active {
  transform: scale(0.97);
}

.query-error-toast {
  position: fixed;
  bottom: calc(100px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  background: var(--error-bg);
  color: white;
  font-size: var(--size-body);
  padding: 10px 20px;
  border-radius: var(--radius-lg);
  width: max-content;
  max-width: calc(100% - 48px);
  text-align: center;
  line-height: 1.6;
  z-index: 20;
}
</style>
