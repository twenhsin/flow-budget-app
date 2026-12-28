#!/usr/bin/env node
/**
 * 記帳解析 Eval（會呼叫 OpenAI，每題 1 次 gpt-4o 請求）
 * 以完整 parse-entry handler 測試：單筆算式、無空格多筆、算式＋多筆混合、分隔符與換行、個人記憶鎖定、自訂欄位萃取。
 * 所有題目都帶入自訂欄位（備註、支付方式），同時驗證欄位注入不影響一般記帳。
 * 金額必須等於程式依原文計算的結果；有修正記憶的品項必須套用使用者類別。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/parse-entry.eval.mjs [--verbose]
 * 金鑰：從專案根目錄 .env 讀入 OPENAI_API_KEY，僅載入 process，不會輸出任何內容。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient } from './harness/mock-db.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const VERBOSE = process.argv.includes('--verbose')

const envFile = path.join(ROOT, '.env')
if (!process.env.OPENAI_API_KEY && existsSync(envFile)) process.loadEnvFile(envFile)
if (!process.env.OPENAI_API_KEY) {
  console.error('找不到 OPENAI_API_KEY（請確認 .env）')
  process.exit(2)
}

const handler = (await import(pathToFileURL(path.join(ROOT, 'server/api/parse-entry.post.ts')).href)).default

const USER = 'u1'
const correctionRow = (name, category, i) => ({ id: `c${i}`, user_id: USER, name, category, is_user_corrected: true, corrected_at: `2026-12-2${i}T00:00:00Z`, created_at: `2026-12-2${i}T00:00:00Z` })
// 個人修正記憶：一般常識會判錯的分類
const corrections = [correctionRow('貓咪看診', '寵物', 1), correctionRow('菜市場', '餐飲', 2), correctionRow('泰式按摩', '舒壓', 3)]
const categories = ['寵物', '舒壓'].map(name => ({ user_id: USER, name }))
// 自訂欄位：支付方式設為隱藏，驗證隱藏欄位仍會萃取（決策 B）
const customFields = [
  { id: 'f-note', user_id: USER, name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 0 },
  { id: 'f-pay', user_id: USER, name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay'], is_visible: false, sort_order: 1 },
]

// expect：依序比對每一筆 [品項需包含的字, 金額, (可選)類別, (可選)custom_data]；未指定 custom_data 時必須為空
const CASES = [
  { q: '菜市場45+120+60', expect: [['菜市場', 225, '餐飲']] },
  { q: '衣服120舒壓200雞腿80牛奶90', expect: [['衣服', 120], ['舒壓', 200], ['雞腿', 80], ['牛奶', 90]] },
  { q: '菜市場45+120 雞腿80', expect: [['菜市場', 165, '餐飲'], ['雞腿', 80]] },
  { q: '衣服 120、舒壓 200\n雞腿 80', expect: [['衣服', 120], ['舒壓', 200], ['雞腿', 80]] },
  { q: '早餐 65 午餐 120 晚餐 200', expect: [['早餐', 65], ['午餐', 120], ['晚餐', 200]] },
  { q: '貓咪看診800雞腿80', expect: [['貓咪看診', 800, '寵物'], ['雞腿', 80]] },
  { q: '泰式按摩1200+300 計程車250', expect: [['泰式按摩', 1500, '舒壓'], ['計程車', 250, '交通']] },
  { q: '午餐100元', expect: [['午餐', 100, '餐飲']] },
  { q: '7-11咖啡50', expect: [['7-11', 50]] },
  { q: '電影票 2*350', expect: [['電影', 700]] },
  { q: '拿鐵 70 備註請同事', expect: [['拿鐵', 70, null, { 'f-note': '請同事' }]] },
  { q: '午餐 150 刷卡', expect: [['午餐', 150, null, { 'f-pay': '刷卡' }]] },
  { q: '午餐150刷卡 晚餐200現金', expect: [['午餐', 150, null, { 'f-pay': '刷卡' }], ['晚餐', 200, null, { 'f-pay': '現金' }]] },
  { q: '早餐60 午餐120 都用信用卡', expect: [['早餐', 60, null, { 'f-pay': '刷卡' }], ['午餐', 120, null, { 'f-pay': '刷卡' }]] },
  { q: '電影票 350 line pay 備註跟小美看', expect: [['電影', 350, null, { 'f-note': '跟小美看', 'f-pay': 'Line Pay' }]] },
]

const out = s => process.stdout.write(s + '\n')
console.log = () => {}

async function parse(text) {
  return handler({
    body: { text, userCategories: [] },
    client: mockClient({ expenses: structuredClone(corrections), categories, user_custom_fields: customFields }, { id: USER }),
    user: { id: USER },
  })
}

const sortKeys = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))

function check(c, r) {
  const errs = []
  const got = r.expenses ?? []
  if (got.length !== c.expect.length) errs.push(`筆數=${got.length}（預期 ${c.expect.length}）`)
  c.expect.forEach(([name, amount, category, custom = {}], i) => {
    const e = got[i]
    if (!e) return
    if (JSON.stringify(sortKeys(e.custom_data ?? {})) !== JSON.stringify(sortKeys(custom))) errs.push(`第 ${i + 1} 筆欄位=${JSON.stringify(e.custom_data)}（預期 ${JSON.stringify(custom)}）`)
    if (!e.item.includes(name)) errs.push(`第 ${i + 1} 筆品項=${e.item}（預期包含 ${name}）`)
    if (e.amount !== amount) errs.push(`第 ${i + 1} 筆金額=${e.amount}（預期 ${amount}）`)
    if (category && e.category !== category) errs.push(`第 ${i + 1} 筆類別=${e.category}（預期 ${category}）`)
  })
  return errs
}

const results = await Promise.all(CASES.map(async (c) => {
  try { const r = await parse(c.q); return { c, r, errs: check(c, r) } }
  catch (e) { return { c, errs: [`例外：${e.message}`] } }
}))

let pass = 0
for (const { c, r, errs } of results) {
  if (!errs.length) pass++
  out(`${errs.length ? '❌' : '✅'} ${JSON.stringify(c.q)}`)
  for (const e of errs) out(`     ${e}`)
  if ((VERBOSE || errs.length) && r) out(`     → ${r.expenses.map(e => `${e.item} $${e.amount}（${e.category}）${Object.keys(e.custom_data ?? {}).length ? JSON.stringify(e.custom_data) : ''}`).join('｜')}`)
}
out(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
