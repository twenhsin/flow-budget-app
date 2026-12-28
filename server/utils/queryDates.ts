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

/** 給 GPT 的相對日期對照表 */
export function buildDateHints(cal: TwCalendar): string {
  const { twY, twM, twD, today, yesterday, thisWeekMonday, lastWeekMonday, lastWeekSunday, thisMonthFirst, lastMonthFirst, lastMonthLast } = cal
  return `
相對日期對照表（基於今天 ${today}）：
- 今天：dateFrom=${today}, dateTo=${today}
- 昨天：dateFrom=${fmtDate(yesterday)}, dateTo=${fmtDate(yesterday)}
- 本週：dateFrom=${fmtDate(thisWeekMonday)}, dateTo=${today}
- 上週：dateFrom=${fmtDate(lastWeekMonday)}, dateTo=${fmtDate(lastWeekSunday)}
- 本月：dateFrom=${fmtDate(thisMonthFirst)}, dateTo=${today}
- 上個月：dateFrom=${fmtDate(lastMonthFirst)}, dateTo=${fmtDate(lastMonthLast)}
- 今年：dateFrom=${twY}-01-01, dateTo=${today}
- 近7天：dateFrom=${fmtDate(mkDate(twY, twM, twD - 6))}, dateTo=${today}
- 近30天：dateFrom=${fmtDate(mkDate(twY, twM, twD - 29))}, dateTo=${today}
- 近三個月：dateFrom=${fmtDate(mkDate(twY, twM - 3, twD))}, dateTo=${today}
請嚴格依此對照表設定日期，不要自行推算。`
}
