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

      <!-- 新增／編輯 -->
      <Transition name="modal">
        <div v-if="editorVisible" class="rem-overlay rem-overlay--editor" @click.self="editorVisible = false">
          <div class="rem-modal">
            <div class="rem-title rem-title--editor">{{ editing ? '編輯固定支出' : '新增固定支出' }}</div>

            <div class="rem-field">
              <label>品項</label>
              <input v-model="form.item" class="rem-input" type="text" :maxlength="RECURRING_ITEM_MAX" placeholder="例：Netflix">
            </div>
            <div class="rem-field-row">
              <div class="rem-field">
                <label>金額</label>
                <input v-model.number="form.amount" class="rem-input" type="number" inputmode="numeric" min="1" placeholder="390">
              </div>
              <div class="rem-field">
                <label>每月扣款日</label>
                <select v-model.number="form.day_of_month" class="rem-input">
                  <option v-for="d in 31" :key="d" :value="d">{{ d }} 號</option>
                </select>
              </div>
            </div>
            <div class="rem-field">
              <label>類別</label>
              <select v-model="form.category" class="rem-input">
                <option v-for="c in categoryNames()" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>

            <!-- 自訂欄位預設值：單選＝常用選項＋自由輸入，文字欄位直接輸入 -->
            <div v-for="f in customFields" :key="f.id" class="rem-field">
              <label>{{ f.name }}</label>
              <div v-if="f.field_type === 'select'" class="rem-pills">
                <button
                  v-for="opt in f.options"
                  :key="opt"
                  type="button"
                  class="rem-pill"
                  :class="{ active: form.custom_data[f.id] === opt }"
                  @click="form.custom_data[f.id] = form.custom_data[f.id] === opt ? '' : opt"
                >
                  {{ opt }}
                </button>
              </div>
              <input
                v-if="f.field_type === 'select'"
                class="rem-input rem-input--free"
                type="text"
                :maxlength="FIELD_VALUE_MAX"
                :value="f.options.includes(form.custom_data[f.id] ?? '') ? '' : form.custom_data[f.id]"
                placeholder="其他（可自由輸入）…"
                @input="form.custom_data[f.id] = ($event.target as HTMLInputElement).value"
              >
              <input v-else v-model="form.custom_data[f.id]" class="rem-input" type="text" :maxlength="FIELD_VALUE_MAX" :placeholder="`輸入${f.name}`">
            </div>

            <div v-if="editorError" class="rem-error">{{ editorError }}</div>
            <div class="rem-actions">
              <button type="button" class="rem-cancel" @click="editorVisible = false">取消</button>
              <button type="button" class="rem-confirm" :disabled="busy" @click="saveEditor">{{ editing ? '儲存' : '建立' }}</button>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { Pencil, Trash2 } from 'lucide-vue-next'
import { FIELD_VALUE_MAX, listFieldValues } from '~/constants/customFields'
import { RECURRING_ITEM_MAX, recurringSummary, type RecurringRule } from '~/constants/recurring'

/**
 * 紀錄頁「固定支出」管理彈窗（Phase 1）：新增、編輯、刪除、啟用／暫停
 * 有新的自動入帳（今天就是扣款日）時 emit changed，讓紀錄頁重新載入
 */
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const user = useSupabaseUser()
const { rules, activeCount, categoryNames, load, create, update, setActive, remove } = useRecurringExpenses()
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

// ── 新增／編輯 ──────────────────────────────────────────────────────────────
const editorVisible = ref(false)
const editing = ref<RecurringRule | null>(null)
const editorError = ref('')
const form = reactive<{ item: string; amount: number | null; category: string; day_of_month: number; custom_data: Record<string, string> }>({
  item: '', amount: null, category: '', day_of_month: 1, custom_data: {},
})

const openEditor = (r: RecurringRule | null) => {
  editing.value = r
  editorError.value = ''
  form.item = r?.item ?? ''
  form.amount = r?.amount ?? null
  form.category = r?.category ?? categoryNames()[0] ?? ''
  form.day_of_month = r?.day_of_month ?? new Date().getDate()
  form.custom_data = { ...(r?.custom_data ?? {}) }
  editorVisible.value = true
}

const saveEditor = async () => {
  busy.value = true
  const draft = { item: form.item, amount: form.amount ?? 0, category: form.category, day_of_month: form.day_of_month, custom_data: form.custom_data }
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

.rem-overlay--editor {
  z-index: 400;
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

.rem-title--editor {
  margin-bottom: 16px;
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

/* 編輯表單（同 CustomFieldEditor） */
.rem-field {
  margin-bottom: 16px;
  min-width: 0;
}

.rem-field-row {
  display: flex;
  gap: 12px;
}

.rem-field-row .rem-field {
  flex: 1;
}

.rem-field label {
  display: block;
  font-size: var(--size-label);
  color: var(--text-soft);
  margin-bottom: 8px;
  letter-spacing: 0.05em;
}

.rem-input {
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

.rem-input:focus {
  border-color: var(--accent);
}

.rem-input--free {
  margin-top: 8px;
  padding: 8px 14px;
  border-style: dashed;
}

.rem-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rem-pill {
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

.rem-pill.active {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}

.rem-actions {
  display: flex;
  gap: 8px;
}

.rem-cancel,
.rem-confirm {
  flex: 1;
  padding: 10px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-body);
  cursor: pointer;
  transition: all 0.18s;
}

.rem-cancel {
  background: var(--border);
  color: var(--text);
}

.rem-confirm {
  background: var(--accent);
  color: white;
}

.rem-confirm:disabled {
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
