/**
 * 記帳算式與多筆切分（確定性，不經過 AI）
 * 規格：Skills/product/ai-prompt-builder.md 第三節 A「算式與多筆輸入」
 * - 金額一律由這裡的程式計算，AI 只負責抄出原文中的算式字串
 * - 支援 + - * /（含全形與 × ÷），先乘除後加減
 */

const FULL_WIDTH: Record<string, string> = { '＋': '+', '－': '-', '—': '-', '＊': '*', '×': '*', '／': '/', '÷': '/', '（': '(', '）': ')', '．': '.', '，': '，' }

/** 全形數字與運算符轉半形；數字中的千分位逗號移除（1,200 → 1200） */
export function normalizeEntry(text: string): string {
  return text
    .replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/[＋－—＊×／÷（）．]/g, c => FULL_WIDTH[c] ?? c)
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
}

/** 比對用：移除空白後的正規化字串 */
const compact = (s: string) => normalizeEntry(s).replace(/\s+/g, '')

/**
 * 安全算式求值（遞迴下降，不使用 eval）
 * 只接受數字、+ - * / 與括號；格式錯誤、除以零、結果非有限數時回傳 null
 */
export function evaluateExpression(expr: string): number | null {
  const s = compact(expr)
  if (!s || !/^[\d.+\-*/()]+$/.test(s)) return null
  let i = 0

  const parseNumber = (): number | null => {
    const m = s.slice(i).match(/^\d+(\.\d+)?/)
    if (!m) return null
    i += m[0].length
    return Number(m[0])
  }
  const parseFactor = (): number | null => {
    if (s[i] === '(') {
      i++
      const v = parseSum()
      if (v === null || s[i] !== ')') return null
      i++
      return v
    }
    return parseNumber()
  }
  const parseTerm = (): number | null => {
    let v = parseFactor()
    while (v !== null && (s[i] === '*' || s[i] === '/')) {
      const op = s[i++]
      const r = parseFactor()
      if (r === null || (op === '/' && r === 0)) return null
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  function parseSum(): number | null {
    let v = parseTerm()
    while (v !== null && (s[i] === '+' || s[i] === '-')) {
      const op = s[i++]
      const r = parseTerm()
      if (r === null) return null
      v = op === '+' ? v + r : v - r
    }
    return v
  }

  const result = parseSum()
  if (result === null || i !== s.length || !Number.isFinite(result)) return null
  return result
}

/** 金額欄位為整數：四捨五入；非正數視為無效 */
export function toAmount(expr: string): number | null {
  const v = evaluateExpression(expr)
  if (v === null) return null
  const n = Math.round(v)
  return n > 0 ? n : null
}

/** AI 抄出的算式必須真的出現在使用者輸入中（防止 AI 自行心算後回傳結果） */
export function isGroundedExpression(expr: string, input: string): boolean {
  const e = compact(expr)
  return !!e && /\d/.test(e) && compact(input).includes(e)
}

export interface EntrySegment {
  name: string
  expr: string
}

const NUM = '\\d+(?:\\.\\d+)?'
const EXPR = `${NUM}(?:\\s*[+\\-*/]\\s*${NUM})*`
const CURRENCY_AFTER = '(?:元|塊錢|塊|圓|dollars?)?'
// 品項＝不含數字與分隔符的文字；其後緊接算式（可有空白與貨幣字）
const SEGMENT_RE = new RegExp(`([^\\d\\s+\\-*/、，,；;\\n]+?)\\s*(?:NT\\$|\\$)?\\s*(${EXPR})\\s*${CURRENCY_AFTER}`, 'g')

/**
 * 確定性切分：「衣服120舒壓200」「菜市場45+120 雞腿80」→ [{ name, expr }]
 * 品項名稱含數字（如 7-11）時無法正確切分，僅作為 AI 結果的備援與校驗
 */
export function segmentEntries(text: string): EntrySegment[] {
  const s = normalizeEntry(text)
  const out: EntrySegment[] = []
  for (const m of s.matchAll(SEGMENT_RE)) {
    const name = m[1].replace(/^[\s:：$]+|[\s:：$]+$/g, '').trim()
    if (name) out.push({ name, expr: m[2].replace(/\s+/g, '') })
  }
  return out
}

export const MAX_ENTRIES = 20

export interface AiEntry {
  name?: unknown
  amount_expr?: unknown
  category?: unknown
  /** 自訂欄位值（key 為欄位名稱），由 customFields.extractCustomData 驗證 */
  custom?: unknown
}

export interface ResolvedEntry {
  name: string
  amount: number
  /** AI 判斷的類別（已驗證在可用清單內，否則為「其他」） */
  aiCategory: string
  /** 金額來源：ai_expr＝AI 抄出且經驗證的算式；segment＝AI 算式不可信，改用確定性切分；none＝找不到金額 */
  amountSource: 'ai_expr' | 'segment' | 'none'
  /** AI 輸出的自訂欄位原始值（未驗證） */
  aiCustom: unknown
}

/**
 * AI 拆解結果 → 最終紀錄（金額全部由程式計算）
 * 1. AI 抄出的算式須出現在原文中才採用（擋下 AI 自行心算的結果）
 * 2. 否則改用確定性切分中同名品項的算式
 * 3. AI 未回傳任何品項時，退回確定性切分結果
 */
export function resolveEntries(aiItems: AiEntry[], input: string, availableCategories: string[]): ResolvedEntry[] {
  const segments = segmentEntries(input)
  const usedSegments = new Set<number>()
  const validCategory = (c: unknown) => typeof c === 'string' && availableCategories.includes(c) ? c : '其他'

  const findSegment = (name: string) => {
    const n = compact(name)
    const idx = segments.findIndex((s, i) => !usedSegments.has(i) && (compact(s.name) === n || n.includes(compact(s.name)) || compact(s.name).includes(n)))
    if (idx === -1) return null
    usedSegments.add(idx)
    return segments[idx]
  }

  const items = aiItems.filter(it => typeof it?.name === 'string' && (it.name as string).trim()).slice(0, MAX_ENTRIES)
  if (!items.length) {
    return segments.slice(0, MAX_ENTRIES).map(s => ({ name: s.name, amount: toAmount(s.expr) ?? 0, aiCategory: '其他', amountSource: 'segment' as const, aiCustom: {} }))
  }

  return items.map((it) => {
    const name = (it.name as string).trim().slice(0, 30)
    const expr = typeof it.amount_expr === 'string' ? it.amount_expr : typeof it.amount_expr === 'number' ? String(it.amount_expr) : ''
    const fromAi = isGroundedExpression(expr, input) ? toAmount(expr) : null
    if (fromAi !== null) {
      findSegment(name) // 標記已使用，避免後續品項誤配
      return { name, amount: fromAi, aiCategory: validCategory(it.category), amountSource: 'ai_expr' as const, aiCustom: it.custom }
    }
    const seg = findSegment(name)
    const fromSeg = seg ? toAmount(seg.expr) : null
    return { name, amount: fromSeg ?? 0, aiCategory: validCategory(it.category), amountSource: fromSeg !== null ? 'segment' as const : 'none' as const, aiCustom: it.custom }
  })
}

// 降級（AI 不可用）時的關鍵字分類：只涵蓋內建類別的常見說法，對不到就是「其他」
const KEYWORD_CATEGORIES: [RegExp, string][] = [
  [/咖啡|拿鐵|美式|茶|奶茶|飲料|果汁|珍珠|可樂|沙士|汽水|雪碧|啤酒|豆漿|牛奶|養樂多|氣泡水|礦泉水|冰沙/, '飲料'],
  [/蛋糕|餅|糖|甜點|冰淇淋|布丁|點心|零食|雞排|鹹酥雞/, '點心'],
  [/飯|麵|餐|便當|早餐|午餐|晚餐|宵夜|火鍋|壽司|漢堡|披薩|水餃|小吃/, '餐飲'],
  [/房租|水電|瓦斯|管理費|洗髮|洗衣|沐浴|清潔|衛生紙|日用/, '居住'],
  [/捷運|公車|計程車|uber|加油|油錢|停車|高鐵|火車|機票|悠遊卡/i, '交通'],
  [/電影|遊戲|健身|旅遊|門票|演唱會|ktv/i, '休閒'],
  [/手機|網路|電話|電信|訂閱/, '通訊'],
]

/** 品項 → 類別（關鍵字）；使用者自建類別名稱出現在品項中時優先 */
export function guessCategoryByKeyword(name: string, availableCategories: string[]): string {
  const valid = new Set(availableCategories)
  const custom = availableCategories.filter(c => c !== '其他' && name.includes(c)).sort((a, b) => b.length - a.length)[0]
  if (custom) return custom
  const hit = KEYWORD_CATEGORIES.find(([re, cat]) => valid.has(cat) && re.test(name))
  return hit?.[1] ?? '其他'
}
