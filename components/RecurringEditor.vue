<template>
  <Transition name="modal">
    <div v-if="visible" class="reditor-overlay" @click.self="$emit('close')">
      <div class="reditor-modal">
        <div class="reditor-title">{{ title }}</div>

        <div class="reditor-field">
          <label>品項</label>
          <input v-model="form.item" class="reditor-input" type="text" :maxlength="RECURRING_ITEM_MAX" placeholder="例：Netflix">
        </div>
        <div class="reditor-row">
          <div class="reditor-field">
            <label>金額</label>
            <input v-model.number="form.amount" class="reditor-input" type="number" inputmode="numeric" min="1" placeholder="390">
          </div>
          <div class="reditor-field">
            <label>每月扣款日</label>
            <select v-model.number="form.day_of_month" class="reditor-input">
              <option v-for="d in 31" :key="d" :value="d">{{ d }} 號</option>
            </select>
          </div>
        </div>
        <div class="reditor-field">
          <label>類別</label>
          <select v-model="form.category" class="reditor-input">
            <option v-for="c in categoryNames()" :key="c" :value="c">{{ c }}</option>
          </select>
        </div>

        <!-- 自訂欄位預設值：單選＝常用選項＋自由輸入，文字欄位直接輸入 -->
        <div v-for="f in customFields" :key="f.id" class="reditor-field">
          <label>{{ f.name }}</label>
          <div v-if="f.field_type === 'select'" class="reditor-pills">
            <button
              v-for="opt in f.options"
              :key="opt"
              type="button"
              class="reditor-pill"
              :class="{ active: form.custom_data[f.id] === opt }"
              @click="form.custom_data[f.id] = form.custom_data[f.id] === opt ? '' : opt"
            >
              {{ opt }}
            </button>
          </div>
          <input
            v-if="f.field_type === 'select'"
            class="reditor-input reditor-input--free"
            type="text"
            :maxlength="FIELD_VALUE_MAX"
            :value="f.options.includes(form.custom_data[f.id] ?? '') ? '' : form.custom_data[f.id]"
            placeholder="其他（可自由輸入）…"
            @input="form.custom_data[f.id] = ($event.target as HTMLInputElement).value"
          >
          <input v-else v-model="form.custom_data[f.id]" class="reditor-input" type="text" :maxlength="FIELD_VALUE_MAX" :placeholder="`輸入${f.name}`">
        </div>

        <div v-if="error" class="reditor-error">{{ error }}</div>
        <div class="reditor-actions">
          <button type="button" class="reditor-cancel" @click="$emit('close')">取消</button>
          <button type="button" class="reditor-confirm" :disabled="saving" @click="save">{{ confirmLabel }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { FIELD_VALUE_MAX } from '~/constants/customFields'
import { checkRecurringDraft, RECURRING_ITEM_MAX, type RecurringDraft } from '~/constants/recurring'

/**
 * 固定支出表單（新增／編輯共用）：紀錄頁的管理彈窗、對話建立的確認卡片都用這個
 * 儲存前跑 checkRecurringDraft，通過才 emit save；寫入資料庫由父層負責
 */
const props = withDefaults(defineProps<{
  visible: boolean
  title: string
  initial?: Partial<RecurringDraft> | null
  confirmLabel?: string
  saving?: boolean
  /** 父層儲存失敗時回傳的訊息 */
  serverError?: string
}>(), { initial: null, confirmLabel: '儲存', saving: false, serverError: '' })

const emit = defineEmits<{ close: []; save: [draft: RecurringDraft] }>()

const { categoryNames } = useRecurringExpenses()
const { customFields, load: loadCustomFields } = useCustomFields()

const localError = ref('')
const error = computed(() => localError.value || props.serverError)
const form = reactive<{ item: string; amount: number | null; category: string; day_of_month: number; custom_data: Record<string, string> }>({
  item: '', amount: null, category: '', day_of_month: 1, custom_data: {},
})

watch(() => props.visible, (v) => {
  if (!v) return
  loadCustomFields()
  const r = props.initial
  localError.value = ''
  form.item = r?.item ?? ''
  form.amount = r?.amount || null
  form.category = r?.category ?? categoryNames()[0] ?? ''
  form.day_of_month = r?.day_of_month ?? new Date().getDate()
  form.custom_data = { ...(r?.custom_data ?? {}) }
}, { immediate: true })

const save = () => {
  const check = checkRecurringDraft({ ...form, amount: form.amount ?? 0 }, categoryNames())
  if (!check.ok) {
    localError.value = check.message
    return
  }
  localError.value = ''
  emit('save', check.draft)
}
</script>

<style scoped>
.reditor-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 400;
  background: var(--overlay);
  backdrop-filter: blur(4px);
  padding: 24px;
}

.reditor-modal {
  background: var(--surface-solid);
  border-radius: var(--radius-lg);
  padding: 24px;
  width: 100%;
  max-width: 382px;
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  box-shadow: var(--shadow-modal);
}

.reditor-title {
  font-size: var(--size-body);
  font-weight: 500;
  color: var(--text);
  margin-bottom: 16px;
}

.reditor-field {
  margin-bottom: 16px;
  min-width: 0;
}

.reditor-row {
  display: flex;
  gap: 12px;
}

.reditor-row .reditor-field {
  flex: 1;
}

.reditor-field label {
  display: block;
  font-size: var(--size-label);
  color: var(--text-soft);
  margin-bottom: 8px;
  letter-spacing: 0.05em;
}

.reditor-input {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 10px 14px;
  border: 1.5px solid var(--border);
  border-radius: var(--radius-md);
  background: white;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-input);
  color: var(--text);
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.2s;
}

.reditor-input:focus {
  border-color: var(--accent);
}

.reditor-input--free {
  margin-top: 8px;
  padding: 8px 14px;
  border-style: dashed;
}

.reditor-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.reditor-pill {
  padding: 6px 16px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-accent);
  background: white;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  color: var(--accent);
  cursor: pointer;
  transition: all 0.18s;
}

.reditor-pill.active {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}

.reditor-error {
  font-size: var(--size-label);
  color: var(--text-error);
  line-height: 1.6;
  margin-bottom: 12px;
}

.reditor-actions {
  display: flex;
  gap: 8px;
}

.reditor-cancel,
.reditor-confirm {
  flex: 1;
  padding: 10px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  cursor: pointer;
  transition: all 0.18s;
}

.reditor-cancel {
  background: var(--border);
  color: var(--text);
}

.reditor-confirm {
  background: var(--accent);
  color: white;
}

.reditor-confirm:disabled {
  opacity: 0.4;
  cursor: default;
}

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
</style>
