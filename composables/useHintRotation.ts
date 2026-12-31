import type { Ref } from 'vue'

/**
 * 輸入框輪播提示（首頁與紀錄頁共用；樣式規格見 Skills/dev/design-system.md 第三節第 6 點）
 * 每 3.5 秒切換一句；聚焦、已有文字、輸入法組字中或 paused 為 true 時停止，避免干擾打字
 * 提示清單變動（切換 Tab、增刪自訂欄位）時從第一句重新開始
 */
export const HINT_INTERVAL_MS = 3500

export function useHintRotation(hints: Ref<string[]>, inputValue: Ref<string>, paused: Ref<boolean> = ref(false)) {
  const isFocused = ref(false)
  const isComposing = ref(false)
  const index = ref(0)
  const hintText = computed(() => hints.value.length ? hints.value[index.value % hints.value.length] : '')
  const showHint = computed(() => !inputValue.value && !isComposing.value)
  const stopped = computed(() => isFocused.value || inputValue.value.trim().length > 0 || isComposing.value || paused.value)
  let timer: ReturnType<typeof setInterval> | undefined

  const restart = () => {
    clearInterval(timer)
    timer = undefined
    if (stopped.value) return
    timer = setInterval(() => { index.value = (index.value + 1) % Math.max(hints.value.length, 1) }, HINT_INTERVAL_MS)
  }

  watch(() => hints.value.join('\n'), () => {
    index.value = 0
    restart()
  })
  watch(stopped, restart)
  onMounted(restart)
  onUnmounted(() => clearInterval(timer))

  /** 綁在 input 上的事件 */
  const inputEvents = {
    focus: () => { isFocused.value = true },
    blur: () => { isFocused.value = false },
    compositionstart: () => { isComposing.value = true },
    compositionend: () => { isComposing.value = false },
  }

  return { hintText, showHint, inputEvents }
}
