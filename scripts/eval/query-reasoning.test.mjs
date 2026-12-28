#!/usr/bin/env node
/**
 * 慢車道推理：確定性測試（模擬 GPT，不呼叫 OpenAI）
 * 驗證金額全由 server 依 id 計算、代號防護、總結數字來源、降級行為與筆數分配。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/query-reasoning.test.mjs
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient, mockOpenAI } from './harness/mock-db.mjs'
import { customCategories, expenses, guestExpenses, USER_ID } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
Date.now = () => Date.parse('2026-12-26T04:30:00Z')
const imp = p => import(pathToFileURL(path.join(ROOT, p)).href)
const handler = (await imp('server/api/query-expenses.post.ts')).default
const { allocateLines } = await imp('server/utils/queryReasoner.ts')

const route = (extra = {}) => ({ action: 'reasoning_analysis', time: 'this_month', dateFrom: null, dateTo: null, filters: [], view: 'list', n: null, title: '本月額外消費', reason: '', ...extra })

async function run(gpt, { guest = false, question = '這個月哪一筆是額外消費' } = {}) {
  mockOpenAI(gpt)
  const log = console.log
  const err = console.error
  console.log = () => {}
  console.error = () => {}
  try {
    return await handler({
      body: { question, userCategories: customCategories, ...(guest && { guestExpenses: structuredClone(guestExpenses) }) },
      client: mockClient({ expenses: structuredClone(expenses), categories: customCategories.map(name => ({ user_id: USER_ID, name })) }, { id: USER_ID }),
      user: { id: USER_ID },
    })
  }
  finally { console.log = log; console.error = err }
}

// 本月（12/01–12/26）本人紀錄，由新到舊 → T1=e01 … T15=e15
const dec = expenses.filter(e => e.user_id === USER_ID && e.created_at >= '2026-12-01' && e.created_at < '2026-12-27')
  .sort((a, b) => b.created_at.localeCompare(a.created_at))
const decTotal = dec.reduce((s, e) => s + e.amount, 0)
const byId = Object.fromEntries(expenses.map(e => [e.id, e]))
const code = id => `T${dec.findIndex(e => e.id === id) + 1}`

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('include：命中項目與金額由 server 依 id 加總', async () => {
  const r = await run([route(), { mode: 'include', ids: [code('e09'), code('e14')], reasons: { [code('e09')]: '一次性大型家具' }, summary: '本月有兩筆明顯高於日常的一次性支出' }])
  assert.equal(r.action, 'reasoning_analysis')
  assert.equal(r.queryType, 'list')
  assert.deepEqual(r.items.map(i => i.id).sort(), ['e09', 'e14'])
  assert.equal(r.total, byId.e09.amount + byId.e14.amount)
  assert.deepEqual(r.matched.map(m => m.id).sort(), ['e09', 'e14'])
  assert.equal(r.matched.find(m => m.id === 'e09').reason, '一次性大型家具')
  assert.deepEqual(r.excluded, [])
  assert.ok(r.summary_text.includes('$30,990'), r.summary_text)
  assert.equal(r.reasoning_meta.mode, 'include')
})

test('exclude：總額＝本期總額 − 排除項目（server 計算）', async () => {
  const r = await run([route({ title: '本月常規消費' }), { mode: 'exclude', ids: [code('e09')], reasons: {}, summary: '已排除一次性大型支出' }], { question: '撇除本月額外消費，這月花多少' })
  assert.equal(r.queryType, 'total')
  assert.equal(r.total, decTotal - 25000)
  assert.equal(r.total, r.items.reduce((s, i) => s + i.amount, 0), '明細加總須等於 total')
  assert.ok(!r.items.some(i => i.id === 'e09'))
  assert.deepEqual(r.excluded.map(e => e.id), ['e09'])
  assert.ok(r.summary_text.includes('已為您排除：沙發（$25,000）'), r.summary_text)
})

test('代號防護：前期代號、不存在代號、真實 uuid、重複代號皆剔除', async () => {
  const r = await run([route(), { mode: 'include', ids: ['P1', 'T999', 'e09', code('e04'), code('e04')], reasons: {}, summary: '' }])
  assert.deepEqual(r.matched.map(m => m.id), ['e04'])
  assert.equal(r.total, 3500)
})

test('AI 總結含數字即捨棄，金額只來自 server', async () => {
  const r = await run([route(), { mode: 'include', ids: [code('e09')], reasons: {}, summary: '沙發花了 30000 元' }])
  assert.ok(!r.summary_text.includes('30000'), r.summary_text)
  assert.ok(r.summary_text.includes('$25,000'), r.summary_text)
})

test('送給 AI 的明細：短代號、無 uuid、MM/DD、前期僅作基準', async () => {
  await run([route(), { mode: 'include', ids: [], reasons: {}, summary: '沒有明顯的額外消費' }])
  const prompt = mockOpenAI.requests[1].messages[0].content
  assert.ok(prompt.includes('T1 | 12/26 | 池上便當 | 餐飲 | $110'), '本期第一筆格式')
  // 日期以台灣時區顯示：2026-11-30T23:30Z＝台灣 12/01 07:30（區間篩選沿用既有的 UTC 日期邊界，見 CHANGELOG 已知問題）
  assert.ok(prompt.includes('P1 | 12/01 | 捷運 | 交通 | $40'), '前期第一筆格式')
  assert.ok(!/e\d\d/.test(prompt.split('[本期明細')[1]), '明細不含真實 id')
  assert.ok(!prompt.includes('999999'), '不含他人資料')
})

test('篩選條件：問「餐飲」只送餐飲明細', async () => {
  const r = await run([route({ filters: [{ type: 'category', value: '餐飲', matchedItems: [] }] }), { mode: 'include', ids: [], reasons: {}, summary: '餐飲沒有異常' }], { question: '本月餐飲有沒有異常的花費' })
  const lines = mockOpenAI.requests[1].messages[0].content.split('\n').filter(l => /^[TP]\d+ \|/.test(l))
  assert.ok(lines.length > 0 && lines.every(l => l.includes('| 餐飲 |')), lines.join('\n'))
  assert.ok(r.summary_text.includes('沒有找到符合條件的消費'))
})

test('沒有符合項目：include 顯示空清單、exclude 顯示全額', async () => {
  const inc = await run([route(), { mode: 'include', ids: [], reasons: {}, summary: '' }])
  assert.equal(inc.total, 0)
  assert.equal(inc.items.length, 0)
  const exc = await run([route(), { mode: 'exclude', ids: [], reasons: {}, summary: '' }])
  assert.equal(exc.total, decTotal)
})

for (const [label, bad] of [['非物件', 'not json at all'], ['缺 mode', { ids: ['T1'] }], ['ids 非陣列', { mode: 'include', ids: 'T1' }]]) {
  test(`推理 GPT 回傳壞掉（${label}）：不報錯，退回列出期間明細`, async () => {
    const r = await run([route(), bad])
    assert.equal(r.action, 'reasoning_analysis')
    assert.equal(r.queryType, 'list')
    assert.equal(r.total, decTotal)
    assert.ok(r.summary_text.includes('暫時無法完成'))
    assert.equal(r.reasoning_meta, null)
  })
}

test('訪客模式：同樣依 id 計算', async () => {
  const r = await run([route(), { mode: 'exclude', ids: [code('e09')], reasons: {}, summary: '' }], { guest: true, question: '撇除本月額外消費，這月花多少' })
  assert.equal(r.total, decTotal - 25000)
})

test('筆數分配：上限 150、前期最多 50、用不完互相讓', () => {
  assert.deepEqual(allocateLines(30, 20), { cur: 30, prev: 20 })
  assert.deepEqual(allocateLines(200, 80), { cur: 100, prev: 50 })
  assert.deepEqual(allocateLines(200, 10), { cur: 140, prev: 10 })
  assert.deepEqual(allocateLines(40, 300), { cur: 40, prev: 110 })
})

test('超過 150 筆：exclude 仍從整個本期扣除，並標示僅分析部分', async () => {
  const many = Array.from({ length: 180 }, (_, i) => ({ id: `m${i}`, user_id: USER_ID, name: `便當${i}`, amount: 100, category: '餐飲', created_at: new Date(Date.UTC(2026, 11, 2) + i * 3600e3).toISOString() }))
  mockOpenAI([route(), { mode: 'exclude', ids: ['T1'], reasons: {}, summary: '' }])
  const log = console.log
  console.log = () => {}
  const r = await handler({ body: { question: '撇除額外消費這月花多少', userCategories: [] }, client: mockClient({ expenses: many, categories: [] }, { id: USER_ID }), user: { id: USER_ID } })
  console.log = log
  assert.equal(r.total, 180 * 100 - 100)
  assert.equal(r.reasoning_meta.truncated, true)
  assert.equal(r.reasoning_meta.analyzed, 150)
  assert.ok(r.summary_text.includes('僅分析最近 150 筆，共 180 筆'), r.summary_text)
})

// ─── 否定詞排除（撇除舒壓…） ─────────────────────────────────────────────────
const { applyNegationGuard } = await imp('server/utils/queryRouter.ts')
const relax = dec.filter(e => e.category === '舒壓')
const relaxTotal = relax.reduce((s, e) => s + e.amount, 0)
const R0 = { action: 'reasoning_analysis', time: 'this_month', filters: [], view: 'total', n: null, title: '', reason: '', clarification: null }
const cats = ['餐飲', '交通', '居住', '寵物', '舒壓', '額外消費']
const items = [{ name: '房租', category: '居住' }, { name: '泰式按摩', category: '休閒' }, { name: '按摩', category: '休閒' }]

test('保險：AI 漏列被否定的類別 → 自動補上排除條件', () => {
  const r = applyNegationGuard(R0, '撇除舒壓，額外消費多少錢', cats, items)
  assert.deepEqual(r.filters.map(f => [f.value, f.negate]), [['舒壓', true]])
  assert.equal(r.action, 'reasoning_analysis', '有主觀詞「額外」維持推理')
})

test('保險：AI 把被否定的類別當正向篩選 → 翻轉為排除', () => {
  const r = applyNegationGuard({ ...R0, filters: [{ type: 'category', value: '舒壓', matchedItems: [], negate: false }] }, '除了舒壓以外這個月花了多少', cats, items)
  assert.equal(r.filters[0].negate, true)
  assert.equal(r.action, 'structured_query', '無主觀詞 → 改走快車道')
})

test('保險：否定詞與品項間隔修飾語（扣掉每個月的房租）仍判為排除', () => {
  const r = applyNegationGuard({ ...R0, action: 'structured_query' }, '扣掉每個月的房租，上個月花多少', cats, items)
  assert.deepEqual(r.filters.map(f => [f.value, f.negate]), [['房租', true]])
})

test('保險：已列長詞時不重複補短詞（泰式按摩 vs 按摩）', () => {
  const r = applyNegationGuard({ ...R0, action: 'structured_query' }, '撇除泰式按摩本月花多少', cats, items)
  assert.deepEqual(r.filters.map(f => f.value), ['泰式按摩'])
})

test('保險：否定範圍不跨標點（撇除舒壓，額外消費 → 只排除舒壓）', () => {
  const r = applyNegationGuard({ ...R0, filters: [{ type: 'category', value: '額外消費', matchedItems: [], negate: false }] }, '撇除舒壓，額外消費多少錢', cats, items)
  assert.deepEqual(r.filters.map(f => [f.value, f.negate]).sort(), [['舒壓', true], ['額外消費', false]])
})

test('保險：一個否定詞可涵蓋並列項目（撇除舒壓和寵物）', () => {
  const r = applyNegationGuard({ ...R0, action: 'structured_query' }, '撇除舒壓和寵物本月花多少', cats, items)
  assert.deepEqual(r.filters.map(f => [f.value, f.negate]).sort(), [['寵物', true], ['舒壓', true]])
})

test('保險：沒有否定詞、或否定詞在類別之後，都不改動', () => {
  const pos = { ...R0, action: 'structured_query', filters: [{ type: 'category', value: '舒壓', matchedItems: [], negate: false }] }
  assert.equal(applyNegationGuard(pos, '本月舒壓花多少', cats, items).filters[0].negate, false)
  assert.equal(applyNegationGuard(pos, '舒壓花多少，不算今天', cats, items).filters[0].negate, false)
})

test('保險：使用者自建「額外消費」類別時，「撇除額外消費」走快車道精準扣除', () => {
  const r = applyNegationGuard(R0, '撇除額外消費這個月花多少', cats, items)
  assert.deepEqual(r.filters.map(f => [f.value, f.negate]), [['額外消費', true]])
  assert.equal(r.action, 'structured_query')
})

test('主觀詞不能當排除條件：「撇除本月額外消費」維持推理模式', async () => {
  const { normalizeRouterOutput } = await imp('server/utils/queryRouter.ts')
  const raw = { action: 'reasoning_analysis', time: 'this_month', view: 'total', filters: [{ type: 'keyword', value: '額外消費', matchedItems: [], negate: true }] }
  const n = normalizeRouterOutput(raw, ['餐飲', '舒壓'], items)
  assert.deepEqual(n.filters, [], '帳本比對不到的主觀詞應被移除')
  assert.equal(applyNegationGuard(n, '撇除本月額外消費，這月花多少', ['餐飲', '舒壓'], items).action, 'reasoning_analysis')
  // 真實品項仍保留排除
  const kept = normalizeRouterOutput({ ...raw, filters: [{ type: 'keyword', value: '房租', matchedItems: [], negate: true }] }, ['餐飲'], items)
  assert.deepEqual(kept.filters.map(f => [f.value, f.negate]), [['房租', true]])
})

test('推理訊息：移除已處理的排除語句，保留真正要回答的問題', async () => {
  const { reasoningUserMessage } = await imp('server/utils/queryReasoner.ts')
  assert.ok(reasoningUserMessage('撇除舒壓，額外消費多少錢', ['舒壓']).endsWith('依這個問題判斷 mode 與挑選：額外消費多少錢）'))
  assert.ok(reasoningUserMessage('除了舒壓以外，這個月有什麼不必要的開銷', ['舒壓']).endsWith('：這個月有什麼不必要的開銷）'))
  assert.equal(reasoningUserMessage('這個月哪一筆是額外消費', []), '使用者問題：這個月哪一筆是額外消費')
})

const negRoute = (extra = {}) => route({ filters: [{ type: 'category', value: '舒壓', matchedItems: [], negate: true }], ...extra })

test('推理＋排除：舒壓不送給 AI，summary 說明先排除了什麼', async () => {
  // 先排除舒壓後，T 代號只對應非舒壓紀錄
  const nonRelax = dec.filter(e => e.category !== '舒壓')
  const r = await run([negRoute(), { mode: 'include', ids: [`T${nonRelax.findIndex(e => e.id === 'e09') + 1}`], reasons: {}, summary: '' }], { question: '撇除舒壓，額外消費多少錢' })
  const lines = mockOpenAI.requests[1].messages[0].content.split('\n').filter(l => /^[TP]\d+ \|/.test(l))
  assert.ok(!lines.some(l => l.includes('| 舒壓 |')), '明細不應含舒壓')
  assert.ok(mockOpenAI.requests[1].messages[0].content.includes('使用者要求排除的「舒壓」已由系統從明細中移除'))
  assert.equal(r.total, 25000)
  assert.ok(r.summary_text.startsWith(`已先排除舒壓（${relax.length} 筆，$${relaxTotal.toLocaleString('en-US')}）。`), r.summary_text)
  assert.deepEqual(r.reasoning_meta.preExcluded, { labels: ['舒壓'], count: relax.length, amount: relaxTotal })
})

test('推理＋排除（exclude mode）：總額＝本期 − 舒壓 − AI 排除項目', async () => {
  // 先排除舒壓後，T 代號只對應非舒壓紀錄
  const nonRelax = dec.filter(e => e.category !== '舒壓')
  const t = id => `T${nonRelax.findIndex(e => e.id === id) + 1}`
  const r = await run([negRoute(), { mode: 'exclude', ids: [t('e09')], reasons: {}, summary: '' }], { question: '撇除舒壓後，再扣掉額外消費，這月花多少' })
  assert.equal(r.total, decTotal - relaxTotal - 25000)
  assert.ok(!r.items.some(i => i.category === '舒壓'))
})

test('快車道排除：撇除舒壓本月花多少 → 程式直接扣除並說明', async () => {
  const r = await run([negRoute({ action: 'structured_query', view: 'total' })], { question: '撇除舒壓，本月花多少' })
  assert.equal(r.action, 'structured_query')
  assert.equal(r.total, decTotal - relaxTotal)
  assert.ok(!r.items.some(i => i.category === '舒壓'))
  assert.equal(r.summary_text, `已排除舒壓（${relax.length} 筆，$${relaxTotal.toLocaleString('en-US')}），以下為其餘消費。`)
  assert.equal(mockOpenAI.requests.length, 1, '快車道不應呼叫推理')
})

let fail = 0
for (const t of tests) {
  try { await t.fn(); console.log(`✅ ${t.name}`) }
  catch (e) { fail++; console.log(`❌ ${t.name}\n   ${e.message}`) }
}
console.log(`\n${tests.length - fail}/${tests.length} 通過`)
process.exitCode = fail ? 1 : 0
