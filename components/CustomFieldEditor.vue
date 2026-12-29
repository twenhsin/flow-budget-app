<template>
  <Transition name="modal">
    <div v-if="visible" class="cfe-overlay" @click.self="$emit('close')">
      <div class="cfe-modal">
        <div class="cfe-title">{{ title }}</div>

        <div class="cfe-field">
          <label>欄位名稱</label>
          <input v-model="name" class="cfe-input" type="text" :maxlength="FIELD_NAME_MAX" placeholder="例：支付方式">
        </div>

        <div class="cfe-field">
          <label>類型</label>
          <div class="cfe-pills">
            <button type="button" class="cfe-pill" :class="{ active: fieldType === 'text' }" @click="fieldType = 'text'">文字</button>
            <button type="button" class="cfe-pill" :class="{ active: fieldType === 'select' }" @click="fieldType = 'select'">單選</button>
          </div>
        </div>

        <div v-if="fieldType === 'select'" class="cfe-field">
          <label>選項（{{ options.length }}/{{ FIELD_OPTIONS_LIMIT }}）</label>
          <div v-if="options.length" class="cfe-pills">
            <span v-for="(opt, i) in options" :key="opt" class="cfe-option">
              {{ opt }}
              <button type="button" class="cfe-option-remove" :aria-label="`移除${opt}`" @click="options.splice(i, 1)">
                <X :size="12" :stroke-width="2" />
              </button>
            </span>
          </div>
          <div v-if="options.length < FIELD_OPTIONS_LIMIT" class="cfe-add-row">
            <input
              v-model="newOption"
              class="cfe-input"
              type="text"
              :maxlength="FIELD_OPTION_MAX"
              placeholder="新增選項，例：街口"
              enterkeyhint="done"
              @keydown.enter.prevent="!isComposingEnter($event) && addOption()"
            >
            <button type="button" class="cfe-add-btn" :disabled="!newOption.trim()" @click="addOption">加入</button>
          </div>
        </div>

        <div v-if="error" class="cfe-error">{{ error }}</div>

        <div class="cfe-actions">
          <button type="button" class="cfe-cancel" @click="$emit('close')">取消</button>
          <button type="button" class="cfe-confirm" :disabled="!name.trim() || saving" @click="save">{{ confirmLabel }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { isComposingEnter } from '~/utils/keyboard'
import {
  checkFieldDraft,
  FIELD_NAME_MAX,
  FIELD_OPTION_MAX,
  FIELD_OPTIONS_LIMIT,
  type CustomField,
  type CustomFieldDraft,
  type CustomFieldType,
} from '~/constants/customFields'

/**
 * 自訂欄位編輯器：「新增欄位」確認頁的編輯圖示、紀錄頁欄位設定的編輯與新增共用
 * 儲存前跑 checkFieldDraft（收入類、內建欄位、上限、重複），通過才 emit save
 */
const props = withDefaults(defineProps<{
  visible: boolean
  title: string
  initial?: CustomFieldDraft | null
  /** 用來檢查重複與上限的其他欄位（編輯時不含自己） */
  existing: Pick<CustomField, 'name'>[]
  confirmLabel?: string
  /** 父層儲存失敗時回傳的訊息 */
  serverError?: string
  saving?: boolean
}>(), { initial: null, confirmLabel: '儲存', serverError: '', saving: false })

const emit = defineEmits<{ close: []; save: [draft: CustomFieldDraft] }>()

const name = ref('')
const fieldType = ref<CustomFieldType>('text')
const options = ref<string[]>([])
const newOption = ref('')
const localError = ref('')
const error = computed(() => localError.value || props.serverError)

watch(() => props.visible, (v) => {
  if (!v) return
  name.value = props.initial?.name ?? ''
  fieldType.value = props.initial?.field_type ?? 'text'
  options.value = [...(props.initial?.options ?? [])]
  newOption.value = ''
  localError.value = ''
}, { immediate: true })

const addOption = () => {
  const v = newOption.value.trim()
  if (!v) return
  if (options.value.some(o => o.toLowerCase() === v.toLowerCase())) {
    localError.value = `已經有「${v}」選項了。`
    return
  }
  if (options.value.length >= FIELD_OPTIONS_LIMIT) return
  options.value.push(v)
  newOption.value = ''
  localError.value = ''
}

const save = () => {
  // 輸入框裡還沒按「加入」的選項一併納入
  if (fieldType.value === 'select' && newOption.value.trim()) addOption()
  if (fieldType.value === 'select' && options.value.length === 0) {
    localError.value = '單選欄位至少需要 1 個選項。'
    return
  }
  const check = checkFieldDraft({ name: name.value, field_type: fieldType.value, options: options.value }, props.existing)
  if (!check.ok) {
    localError.value = check.message
    return
  }
  localError.value = ''
  emit('save', check.field)
}
</script>

<style scoped>
.cfe-overlay {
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

.cfe-modal {
  background: var(--surface-solid);
  border-radius: var(--radius-lg);
  padding: 24px;
  width: 100%;
  max-width: 382px;
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  box-shadow: var(--shadow-modal);
}

.cfe-title {
  font-size: var(--size-body);
  font-weight: 500;
  color: var(--text);
  margin-bottom: 16px;
}

.cfe-field {
  margin-bottom: 16px;
}

.cfe-field label {
  display: block;
  font-size: var(--size-label);
  color: var(--text-soft);
  margin-bottom: 8px;
  letter-spacing: 0.05em;
}

.cfe-input {
  width: 100%;
  min-width: 0;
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

.cfe-input:focus {
  border-color: var(--accent);
}

.cfe-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.cfe-pill {
  padding: 6px 16px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-accent);
  background: var(--surface);
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  color: var(--accent);
  cursor: pointer;
  transition: all 0.18s;
}

.cfe-pill.active {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}

.cfe-option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 12px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-accent);
  background: var(--surface);
  font-size: var(--size-label);
  color: var(--text);
}

.cfe-option-remove {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cfe-option-remove:active {
  background: rgba(224, 122, 79, 0.1);
}

.cfe-add-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.cfe-add-btn {
  flex-shrink: 0;
  padding: 0 16px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-accent);
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  color: var(--accent);
  cursor: pointer;
}

.cfe-add-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.cfe-error {
  font-size: var(--size-label);
  color: var(--text-error);
  line-height: 1.6;
  margin-bottom: 12px;
}

.cfe-actions {
  display: flex;
  gap: 8px;
}

.cfe-cancel,
.cfe-confirm {
  flex: 1;
  padding: 10px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  cursor: pointer;
  transition: all 0.18s;
}

.cfe-cancel {
  background: var(--border);
  color: var(--text);
}

.cfe-confirm {
  background: var(--accent);
  color: white;
}

.cfe-confirm:disabled {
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
