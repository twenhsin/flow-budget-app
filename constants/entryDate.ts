/**
 * 記帳的相對日期（前後端共用，確定性，不經過 AI）
 * - server：parse-entry 依時間詞換算每一筆的日期，並把時間詞從品項剝離
 * - client：確認頁與編輯面板顯示日期、把日期換回 created_at、紀錄列表依本地日期分組
 */

// 長的詞放前面，避免「大前天」被當成「前天」
const DATE_WORDS: [string, number][] = [
  ['大前天', 3],
  ['前天', 2],
  ['前日', 2],
  ['昨天', 1],
  ['昨日', 1],
  ['今天', 0],
  ['今日', 0],
]
const DATE_WORD_RE = new RegExp(DATE_WORDS.map(([w]) => w).join('|'), 'g')
const DATE_WORD_AT_HEAD = new RegExp(`^(?:${DATE_WORDS.map(([w]) => w).join('|')})[\\s,，、:：]*`)
const DATE_WORD_AT_TAIL = new RegExp(`[\\s,，、:：]*(?:${DATE_WORDS.map(([w]) => w).join('|')})$`)
const OFFSET: Record<string, number> = Object.fromEntries(DATE_WORDS)

const compact = (s: string) => s.replace(/\s+/g, '')
const pad = (n: number) => String(n).padStart(2, '0')

/** 品項頭尾的時間詞剝掉（「昨日咖啡」→「咖啡」）；整個品項只有時間詞時保留原樣 */
export function stripDateWords(name: string): string {
  let s = name.trim()
  for (let prev = ''; prev !== s;) {
    prev = s
    s = s.replace(DATE_WORD_AT_HEAD, '').replace(DATE_WORD_AT_TAIL, '').trim()
  }
  return s || name.trim()
}

interface DateSpan {
  /** 這一段在「去空白後的原文」中的起點 */
  start: number
  /** 往前推幾天（0＝今天） */
  offset: number
}

/**
 * 原文依時間詞切段：時間詞套用到它後面的消費，直到下一個時間詞
 * 時間詞後面沒有任何金額（「咖啡100 昨天」）時，改套用到前一段
 */
function dateSpans(text: string): DateSpan[] {
  const s = compact(text)
  const spans: { start: number; end: number; offset: number | null }[] = [{ start: 0, end: s.length, offset: null }]
  for (const m of s.matchAll(DATE_WORD_RE)) {
    spans[spans.length - 1].end = m.index!
    spans.push({ start: m.index! + m[0].length, end: s.length, offset: OFFSET[m[0]] })
  }
  for (let i = spans.length - 1; i > 0; i--) {
    const sp = spans[i]
    if (sp.offset !== null && spans[i - 1].offset === null && !/[\d０-９]/.test(s.slice(sp.start, sp.end))) spans[i - 1].offset = sp.offset
  }
  return spans.map(sp => ({ start: sp.start, offset: sp.offset ?? 0 }))
}

/**
 * 每一筆品項的日期偏移（依出現順序在原文中定位）
 * 找不到品項原文時，沿用前一筆的位置所屬的日期
 */
export function entryDateOffsets(text: string, names: string[]): number[] {
  const s = compact(text)
  const spans = dateSpans(text)
  const offsetAt = (pos: number) => [...spans].reverse().find(sp => sp.start <= pos)?.offset ?? 0
  let cursor = 0
  return names.map((name) => {
    const key = compact(stripDateWords(name))
    const idx = key ? s.indexOf(key, cursor) : -1
    if (idx !== -1) cursor = idx + key.length
    return offsetAt(idx !== -1 ? idx : cursor)
  })
}

/** YYYY-MM-DD 加減天數 */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** 裝置本地日期 YYYY-MM-DD（預設今天；傳入 ISO 時間則換成本地日期） */
export function localDateKey(value: string | Date = new Date()): string {
  const d = typeof value === 'string' ? new Date(value) : value
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 相對今天的說法：今天、昨天、前天、大前天、N 天前；未來日期回傳空字串 */
export function relativeDayLabel(date: string, today = localDateKey()): string {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000)
  if (days < 0 || Number.isNaN(days)) return ''
  return ['今天', '昨天', '前天', '大前天'][days] ?? `${days} 天前`
}

/** 顯示用：2026-12-29（昨天） */
export const formatEntryDate = (date: string, today = localDateKey()) => {
  const label = relativeDayLabel(date, today)
  return label ? `${date}（${label}）` : date
}

/**
 * 日期 → created_at（ISO）：日期取使用者選的那天，時分秒沿用 base（新紀錄為現在，編輯時為原本的時間），
 * 讓同一天內的先後順序不變
 */
export function dateToCreatedAt(date: string, base: Date = new Date()): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(base)
  t.setFullYear(y, m - 1, d)
  return t.toISOString()
}
