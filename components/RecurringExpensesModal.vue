<template>
  <Transition name="modal">
    <div v-if="visible" class="rem-overlay" @click.self="$emit('close')">
      <div class="rem-modal">
        <div class="rem-header">
          <div class="rem-title">固定支出</div>
          <span v-if="rules.length" class="rem-count">{{ activeCount }}/{{ rules.length }} 啟用中</span>
        </div>
        <p class="rem-hint">每月到了扣款日自動記一筆（29～31 號遇到小月會在月底扣款）。新增時若本月扣款日已過，從下個月開始。</p>

        <div v-if="!user" class="rem-empty">登入後即可設定固定支出。</div>
        <div v-else-if="rules.length === 0" class="rem-empty">還沒有固定支出。可以新增房租、訂閱服務、保險等每月固定的花費。</div>

        <div v-for="r in rules" :key="r.id" class="rem-row" :class="{ paused: !r.is_active }">
          <template v-if="confirmDeleteId === r.id">
            <div class="rem-confirm-text">確定刪除「{{ r.item }}」？已自動記下的消費紀錄會保留。</div>
            <div class="rem-confirm-actions">
              <button type="button" class="rem-btn-soft" @click="confirmDeleteId = null">取消</button>
              <button type="button" class="rem-btn-danger" :disabled="busy" @click="removeRule(r)">刪除</button>
            </div>
          </template>
          <template v-else>
            <div class="rem-row-info">
              <span class="rem-row-name">{{ recurringSummary(r) }}</span>
              <span class="rem-row-sub">{{ r.is_active ? ruleSubtitle(r) : '已暫停' }}</span>
            </div>
            <label class="rem-toggle" :title="r.is_active ? '啟用中' : '已暫停'">
              <input type="checkbox" :checked="r.is_active" :disabled="busy" @change="toggleActive(r, $event)">
              <span class="rem-toggle-track" />
            </label>
            <button type="button" class="rem-icon-btn" aria-label="編輯固定支出" @click="openEditor(r)">
              <Pencil :size="16" :stroke-width="1.8" />
            </button>
            <button type="button" class="rem-icon-btn" aria-label="刪除固定支出" @click="confirmDeleteId = r.id">
              <Trash2 :size="16" :stroke-width="1.8" />
            </button>
          </template>
        </div>

        <div v-if="error" class="rem-error">{{ error }}</div>

        <button v-if="user" type="button" class="rem-add" @click="openEditor(null)">+ 新增固定支出</button>
        <button type="button" class="rem-close" @click="$emit('close')">完成</button>
      </div>

      <RecurringEditor
        :visible="editorVisible"
        :title="editing ? '編輯固定支出' : '新增固定支出'"
        :initial="editing"
        :confirm-label="editing ? '儲存' : '建立'"
        :saving="busy"
        :server-error="editorError"
        @close="editorVisible = false"
        @save="saveEditor"
      />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Pencil, Trash2 } from 'lucide-vue-next'
import { listFieldValues } from '~/constants/customFields'
import { recurringSummary, type RecurringDraft, type RecurringRule } from '~/constants/recurring'

/**
 * 紀錄頁「固定支出」管理彈窗（Phase 1）：新增、編輯、刪除、啟用／暫停
 * 有新的自動入帳（今天就是扣款日）時 emit changed，讓紀錄頁重新載入
 */
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const user = useSupabaseUser()
const { rules, activeCount, load, create, update, setActive, remove } = useRecurringExpenses()
const { customFields, load: loadCustomFields } = useCustomFields()

watch(() => props.visible, (v) => {
  if (!v) return
  error.value = ''
  confirmDeleteId.value = null
  load()
  loadCustomFields()
})

const busy = ref(false)
const error = ref('')
const confirmDeleteId = ref<string | null>(null)

const ruleSubtitle = (r: RecurringRule) => [r.category, ...listFieldValues(r.custom_data, customFields.value.map(f => ({ ...f, is_visible: true })))].join(' · ')

const run = async (fn: () => Promise<{ ok: boolean; message?: string }>) => {
  busy.value = true
  error.value = ''
  const r = await fn()
  busy.value = false
  if (!r.ok) error.value = r.message ?? '儲存失敗，請稍後再試。'
  return r.ok
}

// 儲存失敗時把開關撥回實際狀態
const toggleActive = async (r: RecurringRule, e: Event) => {
  const ok = await run(() => setActive(r.id, !r.is_active))
  if (!ok) (e.target as HTMLInputElement).checked = r.is_active
  else emit('changed')
}

const removeRule = async (r: RecurringRule) => {
  if (await run(() => remove(r.id))) confirmDeleteId.value = null
}

// ── 新增／編輯（表單在 RecurringEditor） ─────────────────────────────────────
const editorVisible = ref(false)
const editing = ref<RecurringRule | null>(null)
const editorError = ref('')

const openEditor = (r: RecurringRule | null) => {
  editing.value = r
  editorError.value = ''
  editorVisible.value = true
}

const saveEditor = async (draft: RecurringDraft) => {
  busy.value = true
  const r = editing.value ? await update(editing.value.id, draft) : await create(draft)
  busy.value = false
  if (!r.ok) {
    editorError.value = r.message
    return
  }
  editorVisible.value = false
  emit('changed')
}
</script>

<style scoped>
.rem-overlay {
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

.rem-modal {
  background: var(--surface-solid);
  border-radius: var(--radius-lg);
  padding: 24px;
  width: 100%;
  max-width: 382px;
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  box-shadow: var(--shadow-modal);
}

.rem-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 8px;
}

.rem-title {
  font-size: var(--size-body);
  font-weight: 500;
  color: var(--text);
}

.rem-count {
  font-size: var(--size-label);
  color: var(--text-soft);
  font-variant-numeric: tabular-nums;
}

.rem-hint {
  font-size: var(--size-label);
  color: var(--text-soft);
  line-height: 1.6;
  margin-bottom: 16px;
}

.rem-empty {
  font-size: var(--size-label);
  color: var(--text-soft);
  line-height: 1.6;
  padding: 16px 0;
  border-top: 1px solid var(--border);
}

.rem-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--border);
}

.rem-row-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rem-row-name {
  font-size: var(--size-body);
  color: var(--text);
  overflow-wrap: anywhere;
}

.rem-row-sub {
  font-size: var(--size-label);
  color: var(--text-soft);
  overflow-wrap: anywhere;
}

.rem-row.paused .rem-row-name {
  color: var(--text-soft);
}

/* 啟用開關（同欄位設定的列表顯示開關，component.toggle） */
.rem-toggle {
  position: relative;
  flex-shrink: 0;
  width: 40px;
  height: 24px;
  cursor: pointer;
}

.rem-toggle input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}

.rem-toggle-track {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-pill);
  background: var(--disabled);
  transition: background 0.2s;
}

.rem-toggle-track::after {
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

.rem-toggle input:checked + .rem-toggle-track {
  background: var(--accent);
}

.rem-toggle input:checked + .rem-toggle-track::after {
  transform: translateX(16px);
}

.rem-icon-btn {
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

.rem-icon-btn:active {
  background: rgba(224, 122, 79, 0.1);
}

.rem-confirm-text {
  flex-basis: 100%;
  font-size: var(--size-label);
  color: var(--text);
  line-height: 1.6;
}

.rem-confirm-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.rem-btn-soft,
.rem-btn-danger {
  padding: 6px 16px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  cursor: pointer;
}

.rem-btn-soft {
  background: var(--border);
  color: var(--text);
}

.rem-btn-danger {
  background: var(--destructive);
  color: white;
}

.rem-btn-danger:disabled {
  opacity: 0.4;
}

.rem-error {
  font-size: var(--size-label);
  color: var(--text-error);
  line-height: 1.6;
  margin: 8px 0 12px;
}

.rem-add {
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

.rem-add:active {
  background: rgba(224, 122, 79, 0.08);
}

.rem-close {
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
