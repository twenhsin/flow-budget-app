#!/usr/bin/env node
/**
 * 記帳解析 Eval（會呼叫 OpenAI，每題 1 次 gpt-4o 請求）
 * 以完整 parse-entry handler 測試：單筆算式、無空格多筆、算式＋多筆混合、分隔符與換行、個人記憶鎖定。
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

// expect：依序比對每一筆 [品項需包含的字, 金額, (可選)類別]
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
]

const out = s => process.stdout.write(s + '\n')
console.log = () => {}

async function parse(text) {
  return handler({
    body: { text, userCategories: [] },
    client: mockClient({ expenses: structuredClone(corrections), categories }, { id: USER }),
    user: { id: USER },
  })
}

function check(c, r) {
  const errs = []
  const got = r.expenses ?? []
  if (got.length !== c.expect.length) errs.push(`筆數=${got.length}（預期 ${c.expect.length}）`)
  c.expect.forEach(([name, amount, category], i) => {
    const e = got[i]
    if (!e) return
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
  if ((VERBOSE || errs.length) && r) out(`     → ${r.expenses.map(e => `${e.item} $${e.amount}（${e.category}）`).join('｜')}`)
}
out(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
