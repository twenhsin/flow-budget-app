#!/usr/bin/env node
/**
 * 慢車道推理與否定詞排除 Eval（會呼叫 OpenAI：推理題每題 2 次、快車道題 1 次 gpt-4o 請求）
 * 以測試帳本（scripts/eval/fixtures.mjs）跑完整 query-expenses handler，驗證：
 * - 路由判為 reasoning_analysis、include／exclude 判斷正確
 * - 明顯的一次性支出被挑出、固定支出不被誤判
 * - total 與 summary_text 裡的每個金額都能由 server 依 id 重算得到（AI 不心算）
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/query-reasoning.eval.mjs [--verbose]
 * 金鑰：從專案根目錄 .env 讀入 OPENAI_API_KEY，僅載入 process，不會輸出任何內容。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient } from './harness/mock-db.mjs'
import { customCategories, expenses, USER_ID } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const VERBOSE = process.argv.includes('--verbose')

const envFile = path.join(ROOT, '.env')
if (!process.env.OPENAI_API_KEY && existsSync(envFile)) process.loadEnvFile(envFile)
if (!process.env.OPENAI_API_KEY) {
  console.error('找不到 OPENAI_API_KEY（請確認 .env）')
  process.exit(2)
}

Date.now = () => Date.parse('2026-12-26T04:30:00Z')
const handler = (await import(pathToFileURL(path.join(ROOT, 'server/api/query-expenses.post.ts')).href)).default

// 自訂欄位：帳本附上備註與支付方式（支付方式為列表隱藏，推理與查帳仍須使用，決策 B）
const customFields = [
  { id: 'f-note', user_id: USER_ID, name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 0 },
  { id: 'f-pay', user_id: USER_ID, name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay', '街口支付'], is_visible: false, sort_order: 1 },
  // 常用選項＋自由輸入：全家、7-11、萊爾富、悠遊卡都是自由值
  { id: 'f-place', user_id: USER_ID, name: '消費地點', field_type: 'select', options: ['momo', '蝦皮', '菜市場'], is_visible: true, sort_order: 2 },
]
const CUSTOM = {
  e01: { 'f-pay': '刷卡' },
  e02: { 'f-pay': '現金', 'f-note': '請同事' },
  e05: { 'f-note': '自己喝', 'f-place': '全家', 'f-pay': '悠遊卡' },
  e07: { 'f-place': '7-11' },
  e08: { 'f-pay': '街口支付' },
  e13: { 'f-place': '全家', 'f-pay': '街口支付' },
  e03: { 'f-place': '萊爾富' },
  e06: { 'f-pay': '刷卡', 'f-note': '請客戶' },
  e09: { 'f-pay': '刷卡' },
  e14: { 'f-pay': 'Line Pay' },
}
const ledger = expenses.map(e => ({ ...e, custom_data: CUSTOM[e.id] ?? {} }))
const mine = expenses.filter(e => e.user_id === USER_ID)
const byId = Object.fromEntries(mine.map(e => [e.id, e]))
const inRange = (from, to) => mine.filter(e => e.created_at >= from && e.created_at < to).map(e => e.id)
const DEC = inRange('2026-12-01', '2026-12-27')
const NOV = inRange('2026-11-01', '2026-12-01')
const sumIds = ids => ids.reduce((s, id) => s + byId[id].amount, 0)
const CARD_DEC = ['e01', 'e06', 'e09']
const STORE_DEC = ['e05', 'e07', 'e13', 'e03'] // 全家、7-11、全家、萊爾富

// 固定／日常支出：任何「額外」「不必要」「非固定」判斷都不應挑到
const REGULAR_DEC = ['e15', 'e12', 'e01', 'e13', 'e03', 'e02'] // 房租、電信費、池上便當×2、捷運、星巴克拿鐵
const REGULAR_NOV = ['e25', 'e23', 'e19', 'e16'] // 房租、電信費、池上便當、捷運

const CASES = [
  { q: '這個月哪一筆是額外消費？', mode: 'include', period: DEC, mustPick: ['e09'], mustNotPick: REGULAR_DEC },
  { q: '撇除本月額外消費，這月花多少', mode: 'exclude', period: DEC, mustPick: ['e09'], mustNotPick: REGULAR_DEC },
  { q: '上個月有什麼不必要的開銷？', mode: 'include', period: NOV, mustNotPick: REGULAR_NOV },
  { q: '這個月扣掉非固定支出後花了多少', mode: 'exclude', period: DEC, mustNotPick: ['e15', 'e12'] },
  { q: '本月餐飲有沒有異常的花費', mode: 'include', period: DEC, onlyCategory: '餐飲' },
  // 否定詞＋真實類別：先排除舒壓，再判斷額外消費
  { q: '撇除舒壓，額外消費多少錢', mode: 'include', period: DEC, preExclude: '舒壓', mustPick: ['e09'], mustNotPick: REGULAR_DEC },
  // 否定詞但無主觀詞：快車道由程式直接扣除，不需推理
  { q: '撇除舒壓，本月花多少', structured: true, period: DEC, preExclude: '舒壓' },
  // 自訂欄位：依備註判斷請客；支付方式由程式精準加總或扣除
  { q: '這個月哪些是我請客的消費', mode: 'include', period: DEC, mustPick: ['e02', 'e06'], mustNotPick: ['e05', 'e01', 'e09', 'e15'] },
  { q: '這個月刷卡花多少', fieldTotal: sumIds(CARD_DEC) },
  { q: '扣掉刷卡本月花多少', fieldTotal: sumIds(DEC) - sumIds(CARD_DEC), note: `已排除刷卡（3 筆，$${sumIds(CARD_DEC).toLocaleString('en-US')}）` },
  // 自由值、多值聯集、場所集合：完整 handler 端到端加總
  { q: '街口本月消費多少', fieldTotal: sumIds(['e08', 'e13']) },
  { q: '全家本月我消費多少', fieldTotal: sumIds(['e05', 'e13']) },
  { q: '超商我本月消費多少', fieldTotal: sumIds(STORE_DEC) },
  { q: '本月信用卡與悠遊卡消費多少', fieldTotal: sumIds([...CARD_DEC, 'e05']) },
  // 複合條件取交集：屬性（地點、支付方式）∩ 品項
  { q: '本月超商咖啡消費', fieldTotal: sumIds(['e05']) },
  { q: '本月街口全家消費', fieldTotal: sumIds(['e13']) },
  // 推理也套用集合篩選：只能從超商的消費裡挑
  { q: '這個月超商的消費有哪些是不必要的', mode: 'include', period: DEC, onlyIds: STORE_DEC },
]

// 同時執行多題，於整個執行期間關閉 server log（逐題切換 console.log 會互相覆蓋）
const out = s => process.stdout.write(s + '\n')
console.log = () => {}
console.error = () => {}

async function ask(question) {
  {
    return await handler({
      body: { question, userCategories: customCategories },
      client: mockClient({ expenses: structuredClone(ledger), categories: customCategories.map(name => ({ user_id: USER_ID, name })), user_custom_fields: customFields }, { id: USER_ID }),
      user: { id: USER_ID },
    })
  }
}

function check(c, r) {
  const errs = []
  const excludedIds = c.preExclude ? c.period.filter(id => byId[id].category === c.preExclude) : []
  const preNote = c.preExclude ? `排除${c.preExclude}（${excludedIds.length} 筆，$${sumIds(excludedIds).toLocaleString('en-US')}）` : ''

  if ('fieldTotal' in c) {
    if (r.action !== 'structured_query') return [`action=${r.action}（預期 structured_query）`]
    if (r.total !== c.fieldTotal) errs.push(`total=${r.total}（預期 ${c.fieldTotal}）`)
    if (c.note && !r.summary_text?.includes(c.note)) errs.push(`summary_text 應說明「${c.note}」，實得：${r.summary_text}`)
    return errs
  }

  if (c.structured) {
    if (r.action !== 'structured_query') return [`action=${r.action}（預期 structured_query）`]
    const expect = sumIds(c.period) - sumIds(excludedIds)
    if (r.total !== expect) errs.push(`total=${r.total}，應為本期 ${sumIds(c.period)} − ${c.preExclude} ${sumIds(excludedIds)} = ${expect}`)
    if (r.items.some(i => excludedIds.includes(i.id))) errs.push(`明細仍含${c.preExclude}`)
    if (!r.summary_text?.includes(preNote)) errs.push(`summary_text 應說明「${preNote}」，實得：${r.summary_text}`)
    return errs
  }

  if (r.action !== 'reasoning_analysis') return [`action=${r.action}（預期 reasoning_analysis）`]
  if (!r.reasoning_meta) return ['推理未完成（走了降級流程）']
  if (r.reasoning_meta.mode !== c.mode) errs.push(`mode=${r.reasoning_meta.mode}（預期 ${c.mode}）`)
  const picked = (c.mode === 'include' ? r.matched : r.excluded).map(p => p.id)
  for (const id of picked) if (!c.period.includes(id)) errs.push(`挑到期間外的紀錄 ${id}（${byId[id]?.name}）`)
  for (const id of picked) if (excludedIds.includes(id)) errs.push(`挑到使用者要求排除的${c.preExclude}：${byId[id].name}`)
  if (c.preExclude && !r.summary_text?.includes(preNote)) errs.push(`summary_text 應說明「已先${preNote}」，實得：${r.summary_text}`)
  for (const id of c.mustPick ?? []) if (!picked.includes(id)) errs.push(`應挑出 ${byId[id].name}（${id}）`)
  for (const id of c.mustNotPick ?? []) if (picked.includes(id)) errs.push(`不應挑出固定／日常支出 ${byId[id].name}（${id}）`)
  if (c.onlyCategory) for (const id of picked) if (byId[id].category !== c.onlyCategory) errs.push(`挑到非${c.onlyCategory}：${byId[id].name}`)
  if (c.onlyIds) for (const id of picked) if (!c.onlyIds.includes(id)) errs.push(`挑到篩選範圍外的紀錄：${byId[id].name}`)

  // 金額全部由 server 計算：依 id 重算
  const base = c.period.filter(id => (!c.onlyCategory || byId[id].category === c.onlyCategory) && (!c.onlyIds || c.onlyIds.includes(id)) && !excludedIds.includes(id))
  const expectTotal = c.mode === 'include' ? sumIds(picked) : sumIds(base) - sumIds(picked)
  if (r.total !== expectTotal) errs.push(`total=${r.total}，依 id 重算應為 ${expectTotal}`)
  if (r.items.reduce((s, i) => s + i.amount, 0) !== r.total) errs.push('明細加總與 total 不一致')
  const allowed = new Set([r.total, sumIds(picked), sumIds(excludedIds), ...picked.map(id => byId[id].amount)].map(n => `$${n.toLocaleString('en-US')}`))
  for (const amt of r.summary_text?.match(/\$[\d,]+/g) ?? []) if (!allowed.has(amt)) errs.push(`summary_text 出現無法由 id 重算的金額 ${amt}`)
  return errs
}

const results = await Promise.all(CASES.map(async c => {
  try { const r = await ask(c.q); return { c, r, errs: check(c, r) } }
  catch (e) { return { c, errs: [`例外：${e.message}`] } }
}))

let pass = 0
for (const { c, r, errs } of results) {
  if (!errs.length) pass++
  out(`${errs.length ? '❌' : '✅'} ${c.q}`)
  for (const e of errs) out(`     ${e}`)
  if ((VERBOSE || errs.length) && r) {
    const picked = [...(r.matched ?? []), ...(r.excluded ?? [])].map(p => `${byId[p.id]?.name}「${p.reason}」`).join('、') || '（無）'
    out(`     → mode=${r.reasoning_meta?.mode} 挑出：${picked}\n       total=${r.total}｜${r.summary_text}`)
  }
}
out(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
