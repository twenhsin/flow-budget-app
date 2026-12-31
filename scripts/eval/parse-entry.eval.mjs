#!/usr/bin/env node
/**
 * 記帳解析 Eval（會呼叫 OpenAI，每題 1 次 gpt-4o 請求）
 * 以完整 parse-entry handler 測試：單筆算式、無空格多筆、算式＋多筆混合、分隔符與換行、個人記憶鎖定、自訂欄位萃取。
 * 所有題目都帶入自訂欄位（備註、支付方式），同時驗證欄位注入不影響一般記帳。
 * 金額必須等於程式依原文計算的結果；有修正記憶的品項必須套用使用者類別。
 * 每一筆的日期都要比對：沒有時間詞為今天，有時間詞（昨天、前天…）依 days 換算，且時間詞不可留在品項。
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
const { getTwCalendar } = await import(pathToFileURL(path.join(ROOT, 'server/utils/queryDates.ts')).href)
const { shiftDate } = await import(pathToFileURL(path.join(ROOT, 'constants/entryDate.ts')).href)

const USER = 'u1'
const correctionRow = (name, category, i) => ({ id: `c${i}`, user_id: USER, name, category, is_user_corrected: true, corrected_at: `2026-12-2${i}T00:00:00Z`, created_at: `2026-12-2${i}T00:00:00Z` })
// 個人修正記憶：一般常識會判錯的分類
const corrections = [correctionRow('貓咪看診', '寵物', 1), correctionRow('菜市場', '餐飲', 2), correctionRow('泰式按摩', '舒壓', 3)]
const categories = ['寵物', '舒壓'].map(name => ({ user_id: USER, name }))
// 自訂欄位：支付方式設為隱藏，驗證隱藏欄位仍會萃取（決策 B）
const customFields = [
  { id: 'f-note', user_id: USER, name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 0 },
  { id: 'f-pay', user_id: USER, name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay', '街口支付'], is_visible: false, sort_order: 1 },
  // 消費地點為「常用選項＋自由輸入」：命中選項存選項原文，選項外但原文有寫的地點照抄（全聯、家樂福、全家）
  { id: 'f-place', user_id: USER, name: '消費地點', field_type: 'select', options: ['momo', '蝦皮', '菜市場'], is_visible: true, sort_order: 2 },
]

// expect：依序比對每一筆 [品項需包含的字, 金額, (可選)類別, (可選)custom_data]；未指定 custom_data 時必須為空
// exactItem：品項必須完全相等（驗證殘留字詞清洗）
// days：每一筆往前推幾天（未指定為今天）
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
  { q: '在momo購買掃地機器人11112', exactItem: true, expect: [['掃地機器人', 11112, null, { 'f-place': 'momo' }]] },
  // 與 prompt 範例不同的寫法，確認不是只背範例
  { q: '去全聯買衛生紙 199', exactItem: true, expect: [['衛生紙', 199, null, { 'f-place': '全聯' }]] },
  { q: '於蝦皮購入手機殼250', exactItem: true, expect: [['手機殼', 250, null, { 'f-place': '蝦皮' }]] },
  { q: '在家樂福買了洗衣精 320 刷卡', exactItem: true, expect: [['洗衣精', 320, null, { 'f-place': '家樂福', 'f-pay': '刷卡' }]] },
  // 對照組：「到府」不是地點，品項不可被清洗
  { q: '到府清潔 1500', exactItem: true, expect: [['到府清潔', 1500]] },
  // 無空格連寫支付簡稱（選項為「街口支付」）
  { q: '沙士街口49', exactItem: true, expect: [['沙士', 49, '飲料', { 'f-pay': '街口支付' }]] },
  { q: '可樂街口49', exactItem: true, expect: [['可樂', 49, '飲料', { 'f-pay': '街口支付' }]] },
  { q: '牛肉麵LinePay180', exactItem: true, expect: [['牛肉麵', 180, '餐飲', { 'f-pay': 'Line Pay' }]] },
  // 單選欄位選項外的值：原文有寫就保留，且不可把支付方式當成地點
  { q: '咖啡45街口', exactItem: true, expect: [['咖啡', 45, '飲料', { 'f-pay': '街口支付' }]] },
  { q: '咖啡50街口全家', exactItem: true, expect: [['咖啡', 50, '飲料', { 'f-pay': '街口支付', 'f-place': '全家' }]] },
  { q: '便當 120 在菜市場', exactItem: true, expect: [['便當', 120, '餐飲', { 'f-place': '菜市場' }]] },
  // 時間詞：換算日期並從品項剝離（含無空格寫法）
  { q: '昨日咖啡100', exactItem: true, days: [1], expect: [['咖啡', 100, '飲料']] },
  { q: '前天晚餐 250', exactItem: true, days: [2], expect: [['晚餐', 250, '餐飲']] },
  { q: '大前天 計程車 300', exactItem: true, days: [3], expect: [['計程車', 300, '交通']] },
  { q: '今日早餐60', exactItem: true, days: [0], expect: [['早餐', 60, '餐飲']] },
  { q: '昨天咖啡100 今天午餐120', exactItem: true, days: [1, 0], expect: [['咖啡', 100, '飲料'], ['午餐', 120, '餐飲']] },
  { q: '昨天晚餐吃火鍋 680', days: [1], expect: [['火鍋', 680, '餐飲']] },
  // 固定支出：每月語句回傳提案（扣款日由程式判斷），每年／每週直接攔截
  { q: '每月 5 號 Netflix 390', recurring: { day: 5 }, expect: [['Netflix', 390, '休閒']] },
  { q: '每個月 1 號房租 15000 轉帳', exactItem: true, recurring: { day: 1 }, expect: [['房租', 15000, '居住', { 'f-pay': '轉帳' }]] },
  { q: '每月worldgym 1299', recurring: { day: null }, expect: [['worldgym', 1299]] },
  // 與 prompt 範例不同的支付方式自由值（不在選項中）
  { q: '午餐 120 悠遊卡', exactItem: true, expect: [['午餐', 120, '餐飲', { 'f-pay': '悠遊卡' }]] },
  { q: '每年 12 月 google drive 3600', rejected: true, expect: [] },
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

const today = getTwCalendar().today
const DATE_WORD_RE = /大前天|前天|前日|昨天|昨日|今天|今日/

function check(c, r) {
  const errs = []
  if (c.rejected) {
    if (r.recurring?.status !== 'rejected') errs.push(`應攔截不支援的週期，實得 ${JSON.stringify(r.recurring)}`)
  }
  else if (c.recurring) {
    const want = { status: 'proposal', day_of_month: c.recurring.day, day_missing: c.recurring.day === null }
    if (JSON.stringify(r.recurring) !== JSON.stringify(want)) errs.push(`recurring=${JSON.stringify(r.recurring)}（預期 ${JSON.stringify(want)}）`)
  }
  else if (r.recurring) errs.push(`一般記帳不應帶 recurring：${JSON.stringify(r.recurring)}`)
  const got = r.expenses ?? []
  if (got.length !== c.expect.length) errs.push(`筆數=${got.length}（預期 ${c.expect.length}）`)
  c.expect.forEach(([name, amount, category, custom = {}], i) => {
    const e = got[i]
    if (!e) return
    if (JSON.stringify(sortKeys(e.custom_data ?? {})) !== JSON.stringify(sortKeys(custom))) errs.push(`第 ${i + 1} 筆欄位=${JSON.stringify(e.custom_data)}（預期 ${JSON.stringify(custom)}）`)
    if (c.exactItem ? e.item !== name : !e.item.toLowerCase().includes(name.toLowerCase())) errs.push(`第 ${i + 1} 筆品項=${e.item}（預期${c.exactItem ? '' : '包含 '}${name}）`)
    if (e.amount !== amount) errs.push(`第 ${i + 1} 筆金額=${e.amount}（預期 ${amount}）`)
    if (category && e.category !== category) errs.push(`第 ${i + 1} 筆類別=${e.category}（預期 ${category}）`)
    const date = shiftDate(today, -(c.days?.[i] ?? 0))
    if (e.date !== date) errs.push(`第 ${i + 1} 筆日期=${e.date}（預期 ${date}）`)
    if (DATE_WORD_RE.test(e.item)) errs.push(`第 ${i + 1} 筆品項殘留時間詞：${e.item}`)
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
  if ((VERBOSE || errs.length) && r) out(`     → ${r.expenses.map(e => `${e.item} $${e.amount}（${e.category}，${e.date}）${Object.keys(e.custom_data ?? {}).length ? JSON.stringify(e.custom_data) : ''}`).join('｜')}`)
}
out(`\n通過 ${pass}/${CASES.length}`)
process.exitCode = pass === CASES.length ? 0 : 1
