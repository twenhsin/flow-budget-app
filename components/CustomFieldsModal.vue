<template>
  <Transition name="modal">
    <div v-if="visible" class="cfm-overlay" @click.self="$emit('close')">
      <div class="cfm-modal">
        <div class="cfm-header">
          <div class="cfm-title">欄位設定</div>
          <span class="cfm-count">{{ customFields.length }}/{{ MAX_CUSTOM_FIELDS }}</span>
        </div>
        <p class="cfm-hint">關閉「列表顯示」只會在紀錄列表隱藏這個欄位，編輯面板、AI 記帳與查帳照常使用。文字欄位（如備註）只在編輯面板顯示。</p>

        <div v-if="customFields.length === 0" class="cfm-empty">
          還沒有自訂欄位。可以新增「支付方式」、「消費地點」或「備註」等消費屬性欄位。
        </div>

        <div v-for="f in customFields" :key="f.id" class="cfm-row">
          <!-- 刪除二次確認 -->
          <template v-if="confirmDeleteId === f.id">
            <div class="cfm-confirm-text">
              確定刪除「{{ f.name }}」欄位？已記錄的內容會保留在資料中，但不再顯示，也不會用於查帳。
            </div>
            <div class="cfm-confirm-actions">
              <button type="button" class="cfm-btn-soft" @click="confirmDeleteId = null">取消</button>
              <button type="button" class="cfm-btn-danger" :disabled="busy" @click="remove(f)">刪除</button>
            </div>
          </template>
          <template v-else>
            <div class="cfm-row-info">
              <span class="cfm-row-name">{{ f.name }}</span>
              <span class="cfm-row-sub">{{ fieldSummary(f) }}</span>
            </div>
            <label class="cfm-toggle" :title="f.is_visible ? '列表顯示中' : '列表已隱藏'">
              <input type="checkbox" :checked="f.is_visible" :disabled="busy" @change="toggleVisible(f, $event)">
              <span class="cfm-toggle-track" />
            </label>
            <button type="button" class="cfm-icon-btn" aria-label="編輯欄位" @click="openEditor(f)">
              <Pencil :size="16" :stroke-width="1.8" />
            </button>
            <button type="button" class="cfm-icon-btn" aria-label="刪除欄位" @click="confirmDeleteId = f.id">
              <Trash2 :size="16" :stroke-width="1.8" />
            </button>
          </template>
        </div>

        <div v-if="error" class="cfm-error">{{ error }}</div>

        <button
          type="button"
          class="cfm-add"
          :disabled="customFields.length >= MAX_CUSTOM_FIELDS"
          @click="openEditor(null)"
        >
          {{ customFields.length >= MAX_CUSTOM_FIELDS ? `已達 ${MAX_CUSTOM_FIELDS} 個上限` : '+ 新增欄位' }}
        </button>

        <button type="button" class="cfm-close" @click="$emit('close')">完成</button>
      </div>

      <CustomFieldEditor
        :visible="editorVisible"
        :title="editingField ? '編輯欄位' : '新增欄位'"
        :initial="editingField"
        :existing="customFields.filter(f => f.id !== editingField?.id)"
        :confirm-label="editingField ? '儲存' : '建立'"
        :server-error="editorError"
        :saving="busy"
        @close="editorVisible = false"
        @save="saveEditor"
      />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Pencil, Trash2 } from 'lucide-vue-next'
import { MAX_CUSTOM_FIELDS, type CustomField, type CustomFieldDraft } from '~/constants/customFields'

/**
 * 紀錄頁「欄位設定」彈窗（Skills/product/ai-prompt-builder.md 第二節第 5 點）
 * - 列表顯示開關：只控制紀錄列表是否顯示這個單選欄位（決策 B）
 * - 編輯名稱與選項、刪除（二次確認；舊值保留在資料庫，畫面與 AI 忽略，決策 C）、新增欄位（上限 3 個）
 */
defineProps<{ visible: boolean }>()
defineEmits<{ close: [] }>()

const { customFields, load, createField, updateField, deleteField } = useCustomFields()
onMounted(() => load())

const busy = ref(false)
const error = ref('')
const confirmDeleteId = ref<string | null>(null)
const editorVisible = ref(false)
const editingField = ref<CustomField | null>(null)
const editorError = ref('')

const fieldSummary = (f: CustomField) => f.field_type === 'select' ? `常用選項：${f.options.join('、')}（可自由輸入）` : '文字'

const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
  busy.value = true
  error.value = ''
  const r = await fn()
  busy.value = false
  if (!r.ok) error.value = r.message ?? '儲存失敗，請稍後再試。'
  return r.ok
}

// 儲存失敗時把開關撥回實際狀態（否則畫面顯示開啟、資料其實是隱藏）
const toggleVisible = async (f: CustomField, e: Event) => {
  const ok = await run(() => updateField(f.id, { is_visible: !f.is_visible }))
  if (!ok) (e.target as HTMLInputElement).checked = f.is_visible
}

const remove = async (f: CustomField) => {
  if (await run(() => deleteField(f.id))) confirmDeleteId.value = null
}

const openEditor = (f: CustomField | null) => {
  editingField.value = f
  editorError.value = ''
  editorVisible.value = true
}

const saveEditor = async (draft: CustomFieldDraft) => {
  busy.value = true
  const r = editingField.value ? await updateField(editingField.value.id, draft) : await createField(draft)
  busy.value = false
  if (!r.ok) {
    editorError.value = r.message
    return
  }
  editorVisible.value = false
}
</script>

<style scoped>
.cfm-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 300;
  background: var(--overlay);
  backdrop-filter: blur(4px);
  padding: 24px;
}

.cfm-modal {
  background: var(--surface-solid);
  border-radius: var(--radius-lg);
  padding: 24px;
  width: 100%;
  max-width: 382px;
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  box-shadow: var(--shadow-modal);
}

.cfm-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 8px;
}

.cfm-title {
  font-size: var(--size-body);
  font-weight: 500;
  color: var(--text);
}

.cfm-count {
  font-size: var(--size-label);
  color: var(--text-soft);
  font-variant-numeric: tabular-nums;
}

.cfm-hint {
  font-size: var(--size-label);
  color: var(--text-soft);
  line-height: 1.6;
  margin-bottom: 16px;
}

.cfm-empty {
  font-size: var(--size-label);
  color: var(--text-soft);
  line-height: 1.6;
  padding: 16px 0;
  border-top: 1px solid var(--border);
}

.cfm-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--border);
}

.cfm-row-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cfm-row-name {
  font-size: var(--size-body);
  color: var(--text);
}

.cfm-row-sub {
  font-size: var(--size-label);
  color: var(--text-soft);
  overflow-wrap: anywhere;
}

/* 列表顯示開關 */
.cfm-toggle {
  position: relative;
  flex-shrink: 0;
  width: 40px;
  height: 24px;
  cursor: pointer;
}

.cfm-toggle input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}

.cfm-toggle-track {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-pill);
  background: var(--disabled);
  transition: background 0.2s;
}

.cfm-toggle-track::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: white;
  box-shadow: var(--shadow-xs);
  transition: transform 0.2s;
}

.cfm-toggle input:checked + .cfm-toggle-track {
  background: var(--accent);
}

.cfm-toggle input:checked + .cfm-toggle-track::after {
  transform: translateX(16px);
}

.cfm-icon-btn {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cfm-icon-btn:active {
  background: rgba(224, 122, 79, 0.1);
}

.cfm-confirm-text {
  flex-basis: 100%;
  font-size: var(--size-label);
  color: var(--text);
  line-height: 1.6;
}

.cfm-confirm-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.cfm-btn-soft,
.cfm-btn-danger {
  padding: 6px 16px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  cursor: pointer;
}

.cfm-btn-soft {
  background: var(--border);
  color: var(--text);
}

.cfm-btn-danger {
  background: var(--destructive);
  color: white;
}

.cfm-btn-danger:disabled {
  opacity: 0.4;
}

.cfm-error {
  font-size: var(--size-label);
  color: var(--text-error);
  line-height: 1.6;
  margin-top: 8px;
}

.cfm-add {
  width: 100%;
  margin-top: 12px;
  padding: 10px;
  border-radius: var(--radius-pill);
  border: 1px dashed var(--border-accent);
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  color: var(--accent);
  cursor: pointer;
}

.cfm-add:active {
  background: rgba(224, 122, 79, 0.08);
}

.cfm-add:disabled {
  color: var(--text-soft);
  border-color: var(--border);
  cursor: default;
}

.cfm-close {
  width: 100%;
  margin-top: 12px;
  padding: 10px;
  border-radius: var(--radius-pill);
  border: none;
  background: var(--accent);
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  color: white;
  cursor: pointer;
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
