/**
 * 中文輸入法（IME）組字／選字中按下的 Enter：只是確認選字，不能當成送出
 * keyCode 229 為部分瀏覽器（Safari、舊版 Chrome）組字期間的 keydown 代碼
 */
export function isComposingEnter(e: KeyboardEvent | { isComposing?: boolean; keyCode?: number }): boolean {
  return !!e.isComposing || e.keyCode === 229
}
