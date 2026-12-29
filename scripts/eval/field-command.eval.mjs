#!/usr/bin/env node
/**
 * 建欄位指令 Eval（會呼叫 OpenAI，提案類每題 1 次 gpt-4o 請求；收入類在呼叫 AI 前就被攔截）
 * 以完整 field-command handler 測試：欄位名稱與類型萃取、選項原文保留（含空白的 Line Pay／Apple Pay）、
 * 不自行補選項，以及收入類、內建欄位、名稱重複、上限 3 個的護欄。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/field-command.eval.mjs [--verbose]
 * 金鑰：從專案根目錄 .env 讀入 OPENAI_API_KEY，僅載入 process，不會輸出任何內容。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const VERBOSE = process.argv.includes('--verbose')

const envFile = path.join(ROOT, '.env')
if (!process.env.OPENAI_API_KEY && existsSync(envFile)) process.loadEnvFile(envFile)
if (!process.env.OPENAI_API_KEY) {
  console.error('找不到 OPENAI_API_KEY（請確認 .env）')
  process.exit(2)
}

const handler = (await import(pathToFileURL(path.join(ROOT, 'server/api/field-command.post.ts')).href)).default
const { FIELD_REJECT_INCOME } = await import(pathToFileURL(path.join(ROOT, 'constants/customFields.ts')).href)

const field = (id, name, field_type = 'text', options = []) => ({ id, name, field_type, options, is_visible: true, sort_order: 0 })
const NOTE = field('f-note', '備註')
const FULL = [NOTE, field('f-pay', '支付方式', 'select', ['現金', '刷卡']), field('f-place', '消費地點')]

// expect：proposal → 欄位設定完全相同；rejected → 攔截原因（income 另比對固定訊息）
const CASES = [
  { q: '新增支付方式欄位，選項有現金、刷卡、Line Pay', expect: { name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay'] } },
  { q: '幫我加一個付款方式欄位 選項：街口、全支付、Apple Pay', expect: { name: '付款方式', field_type: 'select', options: ['街口', '全支付', 'Apple Pay'] } },
  { q: '建立心情欄位，選項有開心、普通、後悔', expect: { name: '心情', field_type: 'select', options: ['開心', '普通', '後悔'] } },
  { q: '幫我加一個備註欄位', expect: { name: '備註', field_type: 'text', options: [] } },
  { q: '我想要一個消費地點的欄位', expect: { name: '消費地點', field_type: 'text', options: [] } },
  { q: '新增同行者欄位', expect: { name: '同行者', field_type: 'text', options: [] } },
  { q: '加一個收入來源欄位', reject: 'income' },
  { q: '新增薪水欄位，選項有本薪、加班費', reject: 'income' },
  { q: '新增日期欄位', reject: 'builtin' },
  { q: '新增「備註」欄位', existing: [NOTE], reject: 'duplicate' },
  { q: '新增同行者欄位', existing: FULL, reject: 'limit' },
]

const out = s => process.stdout.write(s + '\n')
console.log = () => {}
console.error = () => {}

function check(c, r) {
  if (c.reject) {
    if (r.status !== 'rejected' || r.reason !== c.reject) return [`結果=${r.status}/${r.reason ?? ''}（預期攔截 ${c.reject}）`]
    if (c.reject === 'income' && r.message !== FIELD_REJECT_INCOME) return ['收入類攔截訊息與規格不符']
    return []
  }
  if (r.status !== 'proposal') return [`結果=${r.status}/${r.reason}（預期提案）`]
  return JSON.stringify(r.field) === JSON.stringify(c.expect) ? [] : [`欄位=${JSON.stringify(r.field)}（預期 ${JSON.stringify(c.expect)}）`]
}

const results = await Promise.all(CASES.map(async (c) => {
  try {
    const r = await handler({ body: { text: c.q, customFields: c.existing ?? [] }, client: null, user: null })
    return { c, r, errs: check(c, r) }
  }
  catch (e) { return { c, errs: [`例外：${e.message}`] } }
}))

let pass = 0
for (const { c, r, errs } of results) {
  if (!errs.length) pass++
  out(`${errs.length ? '❌' : '✅'} ${JSON.stringify(c.q)}${c.existing ? `（已有 ${c.existing.length} 個欄位）` : ''}`)
  for (const e of errs) out(`     ${e}`)
  if (VERBOSE && r) out(`     → ${JSON.stringify(r)}`)
}
out(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
