#!/usr/bin/env node
/**
 * query-expenses 新舊等價測試（不呼叫 OpenAI）
 * 以相同的模擬 GPT 回應與模擬資料，分別執行 baseline（git 指定版本）與目前的 handler，
 * 逐案比對回傳 JSON 是否一致。登入者須完全一致；訪客允許「僅排序不同」並另行標示。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/query-equivalence.mjs [baselineRef]
 *   baselineRef 預設 7303f07（重構前最後一版）
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient, mockOpenAI } from './harness/mock-db.mjs'
import { customCategories, expenses, guestExpenses, USER_ID } from './fixtures.mjs'
import { CASES } from './query-cases.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ref = process.argv[2] || '7303f07'

const baselineSrc = execFileSync('git', ['show', `${ref}:server/api/query-expenses.post.ts`], { cwd: ROOT, encoding: 'utf-8' })
const dir = path.join(tmpdir(), 'filo-eval')
mkdirSync(dir, { recursive: true })
const baselineFile = path.join(dir, `baseline-${ref}.ts`)
writeFileSync(baselineFile, baselineSrc)

// 固定「今天」為測試帳本的基準日（2026-12-26 台灣時間），新版路由的日期換算才可重現
const FIXED_NOW = Date.parse('2026-12-26T04:30:00Z')
Date.now = () => FIXED_NOW

const baseline = (await import(pathToFileURL(baselineFile).href)).default
const current = (await import(pathToFileURL(path.join(ROOT, 'server/api/query-expenses.post.ts')).href)).default

const silence = fn => async (...a) => {
  const log = console.log
  console.log = () => {}
  try { return await fn(...a) }
  finally { console.log = log }
}

const run = silence(async (handler, gptContents, question, guest) => {
  mockOpenAI(gptContents)
  const event = {
    body: { question, userCategories: customCategories, ...(guest && { guestExpenses: structuredClone(guestExpenses) }) },
    client: mockClient({ expenses: structuredClone(expenses), categories: customCategories.map(name => ({ user_id: USER_ID, name })) }, { id: USER_ID }),
    user: { id: USER_ID },
  }
  try { return await handler(event) }
  catch (e) { return { __error: e.statusCode, message: e.message } }
})

// 將含 id（紀錄）或 cat（類別變化）的物件陣列排序，用於判斷「僅排序不同」
const sortKey = x => x && typeof x === 'object' ? (x.id ?? x.cat) : undefined
const normalize = v => Array.isArray(v)
  ? (v.length && v.every(x => sortKey(x) !== undefined) ? [...v].sort((a, b) => sortKey(a).localeCompare(sortKey(b))) : v).map(normalize)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x)])) : v

let fail = 0
let orderOnly = 0
for (const c of CASES) {
  for (const guest of [false, true]) {
    const label = `${c.name}｜${guest ? '訪客' : '登入'}`
    const a = await run(baseline, [c.legacy], c.question, guest)
    const b = await run(current, c.current ?? [c.legacy], c.question, guest)
    // 比對時忽略 baseline 不存在的新增欄位（新增不取代）
    const bComparable = Object.fromEntries(Object.keys(a).map(k => [k, b[k]]))
    const same = JSON.stringify(a) === JSON.stringify(bComparable)
    if (same) { console.log(`✅ ${label}`); continue }
    if (guest && JSON.stringify(normalize(a)) === JSON.stringify(normalize(bComparable))) {
      orderOnly++
      console.log(`🔀 ${label}（僅排序不同：訪客結果改為與登入者相同的排序）`)
      continue
    }
    fail++
    console.log(`❌ ${label}`)
    for (const k of Object.keys(a)) {
      if (JSON.stringify(a[k]) !== JSON.stringify(bComparable[k])) {
        console.log(`   欄位 ${k}\n     baseline: ${JSON.stringify(a[k]).slice(0, 300)}\n     current : ${JSON.stringify(bComparable[k]).slice(0, 300)}`)
      }
    }
  }
}

console.log(`\n共 ${CASES.length * 2} 項｜不一致 ${fail}｜僅排序不同 ${orderOnly}（baseline：${ref}）`)
process.exitCode = fail ? 1 : 0
