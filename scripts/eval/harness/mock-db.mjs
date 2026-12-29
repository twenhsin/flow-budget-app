// 模擬 supabase-js 查詢建構器（支援本專案用到的 select/eq/gte/lt/or(ilike)/order/range/limit）
// timestamptz 與 'YYYY-MM-DD' 比較時，比照 Postgres（session TimeZone=UTC）以 UTC 午夜計
const toTime = v => new Date(v).getTime()

export function mockClient(tables, user) {
  return {
    auth: { getUser: async () => ({ data: { user } }) },
    from(table) {
      let rows = [...(tables[table] ?? [])]
      let cols = null
      const q = {
        select(c) { cols = c === '*' ? null : c.split(',').map(s => s.trim()); return q },
        eq(k, v) { rows = rows.filter(r => r[k] === v); return q },
        gte(k, v) { rows = rows.filter(r => (k === 'created_at' ? toTime(r[k]) >= toTime(v) : r[k] >= v)); return q },
        lt(k, v) { rows = rows.filter(r => (k === 'created_at' ? toTime(r[k]) < toTime(v) : r[k] < v)); return q },
        or(expr) {
          const kws = expr.split(',').map(s => s.match(/^name\.ilike\.%(.*)%$/)?.[1]).filter(Boolean)
          rows = rows.filter(r => kws.some(kw => r.name.toLowerCase().includes(kw.toLowerCase())))
          return q
        },
        order(k, { ascending }) {
          rows.sort((a, b) => {
            const av = k === 'created_at' ? toTime(a[k]) : a[k]
            const bv = k === 'created_at' ? toTime(b[k]) : b[k]
            return (av > bv ? 1 : av < bv ? -1 : 0) * (ascending ? 1 : -1)
          })
          return q
        },
        range(a, b) { rows = rows.slice(a, b + 1); return q },
        limit(n) { rows = rows.slice(0, n); return q },
        then(resolve) {
          const data = cols ? rows.map(r => Object.fromEntries(cols.map(c => [c, r[c]]))) : rows
          resolve({ data, error: null })
        },
      }
      return q
    },
  }
}

/**
 * 模擬 OpenAI chat completions：依序回傳指定的 JSON 內容；請求內容記錄於 mockOpenAI.requests
 * 傳入 mockOpenAI.error(429, 'insufficient_quota') 可模擬 API 錯誤（例如額度用完）
 */
export function mockOpenAI(contents) {
  const queue = [...contents]
  mockOpenAI.requests = []
  globalThis.fetch = async (_url, init) => {
    mockOpenAI.requests.push(JSON.parse(init?.body ?? '{}'))
    const next = queue.shift()
    if (next?.[MOCK_ERROR]) {
      return { ok: false, status: next.status, text: async () => JSON.stringify({ error: { code: next.code } }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(next) } }] }) }
  }
}
const MOCK_ERROR = Symbol('mockOpenAIError')
mockOpenAI.error = (status, code = '') => ({ [MOCK_ERROR]: true, status, code })
