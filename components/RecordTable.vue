<template>
  <div class="record-table">
    <div class="table-info">
      <!-- 整批都不是今天（「昨日咖啡100」）→ 資訊區改顯示該日期，讓使用者確認已套用 -->
      <span class="table-date" :class="{ 'table-date--past': headerIsPast }">{{ headerDate }}</span>
      <span class="table-total">支出：-{{ totalAmount }}</span>
    </div>
    <div class="table-rows">
      <div v-if="records.length === 0" class="table-empty">尚無紀錄</div>
      <div v-for="(record, i) in records" :key="i" class="table-row">
        <div class="cat-icon" :style="{ background: catColor(record.category) }">
          <CatIcon :category="record.category" :size="14" :stroke-width="1.8" />
        </div>
        <div class="row-info">
          <span class="row-name">{{ record.name }}</span>
          <span class="row-cat">{{ [record.category, ...fieldValues(record)].join(' · ') }}</span>
          <!-- 多筆日期不同時逐筆標示非今天的日期，點擊開啟編輯面板修改 -->
          <button v-if="showRowDate(record)" type="button" class="row-date" @click="$emit('edit', i)">
            {{ formatEntryDate(dateOf(record), today) }}
          </button>
        </div>
        <span class="row-amount">-{{ record.amount }}</span>
        <button class="row-edit-btn" @click="$emit('edit', i)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { BudgetRecord } from '~/types'
import { catColor as catColorBuiltin } from '~/constants/categories'
import { FIELD_INLINE_MAX, liveCustomData } from '~/constants/customFields'
import { formatEntryDate, localDateKey } from '~/constants/entryDate'
const { getCatColor } = useUserCategories()
const catColor = (name: string) => getCatColor(name) ?? catColorBuiltin(name)
// 確認頁顯示 AI 萃取到的自訂欄位值（依欄位順序，含列表隱藏的欄位；每個值超過 FIELD_INLINE_MAX 字截斷）
const { customFields, load: loadCustomFields } = useCustomFields()
onMounted(() => loadCustomFields())
const fieldValues = (r: BudgetRecord) => {
  const data = liveCustomData(r.custom_data, customFields.value)
  return customFields.value.filter(f => data[f.id]).map((f) => {
    const chars = [...data[f.id]]
    return chars.length > FIELD_INLINE_MAX ? `${chars.slice(0, FIELD_INLINE_MAX).join('')}…` : data[f.id]
  })
}

const props = defineProps<{ records: BudgetRecord[] }>()
defineEmits<{ edit: [index: number] }>()

const formattedDate = computed(() => {
  const d = new Date()
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
})
const totalAmount = computed(() => props.records.reduce((s, r) => s + r.amount, 0))

// 消費日期（解析出的時間詞，或在編輯面板改過的日期）；沒有日期就是今天
const today = localDateKey()
const dateOf = (r: BudgetRecord) => r.date ?? today
const sharedDate = computed(() => {
  const dates = new Set(props.records.map(dateOf))
  return dates.size === 1 ? [...dates][0] : null
})
const headerIsPast = computed(() => !!sharedDate.value && sharedDate.value !== today)
const headerDate = computed(() => headerIsPast.value ? formatEntryDate(sharedDate.value!, today) : formattedDate.value)
const showRowDate = (r: BudgetRecord) => !sharedDate.value && dateOf(r) !== today
</script>

<style scoped>
.record-table {
  background: var(--surface);
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: var(--shadow-card);
}

.table-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  font-size: var(--size-label);
  color: var(--text-soft);
  border-bottom: 1px solid var(--border);
}

.table-date--past {
  color: var(--accent);
  font-weight: 500;
}

.table-rows {
  min-height: 60px;
}

.table-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 8px 10px 14px;
  border-bottom: 1px solid var(--border);
  animation: rowIn 0.25s ease both;
}

.table-row:last-child {
  border-bottom: none;
}

@keyframes rowIn {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

.cat-icon {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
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
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-cat {
  font-size: var(--size-label);
  color: var(--text-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-date {
  align-self: flex-start;
  padding: 0;
  border: none;
  background: transparent;
  font-family: 'Noto Sans TC', sans-serif;
  font-size: var(--size-label);
  color: var(--accent);
  cursor: pointer;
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

.table-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: var(--size-label);
  color: var(--text-soft);
}
</style>
