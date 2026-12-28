/**
 * 查帳日期工具（台灣時區）
 * 相對時間一律由 server 端以 JS 推算，不信任 GPT 輸出的日期（CLAUDE.md 4.4）。
 */

export const TW_MS = 8 * 60 * 60 * 1000

const pad = (n: number) => String(n).padStart(2, '0')

// 建立純 UTC 日期物件 & 格式化（與 twRef 系列搭配使用）
export const mkDate = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d))
export const fmtDate = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`

/** YYYY-MM-DD 加減天數 */
export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return fmtDate(d)
}

export interface TwCalendar {
  twY: number
  twM: number // 0-indexed
  twD: number
  today: string
  yesterday: Date
  thisWeekMonday: Date
  lastWeekMonday: Date
  lastWeekSunday: Date
  thisMonthFirst: Date
  lastMonthFirst: Date
  lastMonthLast: Date
}

/** 以台灣時區 (UTC+8) 計算日期，避免伺服器 UTC 與台灣時間跨日造成週次計算錯誤 */
export function getTwCalendar(now = Date.now()): TwCalendar {
  const twRef = new Date(now + TW_MS) // 台灣當下時間（以 UTC 方法讀取）
  const twY = twRef.getUTCFullYear()
  const twM = twRef.getUTCMonth()
  const twD = twRef.getUTCDate()

  // 本週一：以台灣 getUTCDay() 往回推算到週一（Mon–Sun 為一週）
  const twDow = twRef.getUTCDay() // 0=Sun, 1=Mon, ..., 6=Sat（台灣星期）
  const daysFromMonday = twDow === 0 ? 6 : twDow - 1

  return {
    twY,
    twM,
    twD,
    today: `${twY}-${pad(twM + 1)}-${pad(twD)}`,
    yesterday: mkDate(twY, twM, twD - 1),
    thisWeekMonday: mkDate(twY, twM, twD - daysFromMonday),
    // 上週一（本週一 -7 天）& 上週日（上週一 +6 天，共 Mon–Sun 7 天）
    lastWeekMonday: mkDate(twY, twM, twD - daysFromMonday - 7),
    lastWeekSunday: mkDate(twY, twM, twD - daysFromMonday - 7 + 6),
    // 本月第一天 & 上月第一天/最後一天
    thisMonthFirst: mkDate(twY, twM, 1),
    lastMonthFirst: mkDate(twY, twM - 1, 1),
    lastMonthLast: mkDate(twY, twM, 0), // day=0 → 上月最後一天
  }
}

// ─── 時間代號 → 日期區間（新版路由使用：AI 只輸出代號，日期由此計算） ───────────

export const TIME_PRESETS = [
  'today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month',
  'this_year', 'last_7_days', 'last_30_days', 'last_3_months', 'custom',
] as const
export type TimePreset = typeof TIME_PRESETS[number]

export interface TimeRange {
  dateFrom: string // 含
  dateTo: string // 含
  compareFrom: string // 前一個同等期間（含）
  compareTo: string // 含
  currentLabel: string
  previousLabel: string
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 依時間代號計算本期與前一期區間。
 * custom 僅接受使用者明確指定的日期（YYYY-MM-DD），格式不合或顛倒時退回本月。
 */
export function resolveTimeRange(preset: string, cal: TwCalendar, custom?: { dateFrom?: string; dateTo?: string }): TimeRange {
  const { twY, twM, twD, today } = cal
  const f = fmtDate
  switch (preset) {
    case 'today':
      return { dateFrom: today, dateTo: today, compareFrom: f(cal.yesterday), compareTo: f(cal.yesterday), currentLabel: '今天', previousLabel: '昨天' }
    case 'yesterday': {
      const y = f(cal.yesterday)
      return { dateFrom: y, dateTo: y, compareFrom: addDays(y, -1), compareTo: addDays(y, -1), currentLabel: '昨天', previousLabel: '前天' }
    }
    case 'this_week':
      return { dateFrom: f(cal.thisWeekMonday), dateTo: today, compareFrom: f(cal.lastWeekMonday), compareTo: f(cal.lastWeekSunday), currentLabel: '本週', previousLabel: '上週' }
    case 'last_week': {
      const from = f(cal.lastWeekMonday)
      return { dateFrom: from, dateTo: f(cal.lastWeekSunday), compareFrom: addDays(from, -7), compareTo: addDays(from, -1), currentLabel: '上週', previousLabel: '上上週' }
    }
    case 'last_month':
      return { dateFrom: f(cal.lastMonthFirst), dateTo: f(cal.lastMonthLast), compareFrom: f(mkDate(twY, twM - 2, 1)), compareTo: f(mkDate(twY, twM - 1, 0)), currentLabel: '上月', previousLabel: '上上月' }
    case 'this_year':
      return { dateFrom: `${twY}-01-01`, dateTo: today, compareFrom: `${twY - 1}-01-01`, compareTo: `${twY - 1}-12-31`, currentLabel: '今年', previousLabel: '去年' }
    case 'last_7_days':
    case 'last_30_days': {
      const days = preset === 'last_7_days' ? 7 : 30
      const from = addDays(today, -(days - 1))
      return { dateFrom: from, dateTo: today, compareFrom: addDays(from, -days), compareTo: addDays(from, -1), currentLabel: `近${days}天`, previousLabel: `前${days}天` }
    }
    case 'last_3_months': {
      const from = f(mkDate(twY, twM - 3, twD))
      return { dateFrom: from, dateTo: today, compareFrom: f(mkDate(twY, twM - 6, twD)), compareTo: addDays(from, -1), currentLabel: '近三個月', previousLabel: '前三個月' }
    }
    case 'custom': {
      const { dateFrom, dateTo } = custom ?? {}
      if (dateFrom && dateTo && DATE_RE.test(dateFrom) && DATE_RE.test(dateTo) && dateFrom <= dateTo) {
        const days = Math.round((new Date(dateTo).getTime() - new Date(dateFrom).getTime()) / 864e5) + 1
        return { dateFrom, dateTo, compareFrom: addDays(dateFrom, -days), compareTo: addDays(dateFrom, -1), currentLabel: '本期', previousLabel: '上期' }
      }
      return resolveTimeRange('this_month', cal)
    }
    default: // this_month 與無法辨識的代號
      return { dateFrom: f(cal.thisMonthFirst), dateTo: today, compareFrom: f(cal.lastMonthFirst), compareTo: f(cal.lastMonthLast), currentLabel: '本月', previousLabel: '上月' }
  }
}
