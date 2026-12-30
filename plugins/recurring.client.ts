/**
 * App 啟動時執行固定支出自動入帳（登入狀態還原後才跑；同一帳號同一天只跑一次）
 * 進入紀錄頁時會再檢查一次並重新載入列表（pages/records.vue）
 */
export default defineNuxtPlugin(() => {
  const user = useSupabaseUser()
  const { runDue } = useRecurringExpenses()
  watch(() => user.value?.id, (id) => {
    if (id) runDue().catch(err => console.error('[recurring] 自動入帳失敗:', err))
  }, { immediate: true })
})
