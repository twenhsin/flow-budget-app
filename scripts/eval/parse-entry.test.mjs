#!/usr/bin/env node
/**
 * 記帳解析：算式與多筆輸入的確定性測試（模擬 GPT，不呼叫 OpenAI）
 * 驗證金額全由程式計算（含擋下 AI 心算）、多筆切分、每筆各自套用個人修正記憶、舊版欄位相容、時間詞換算日期與品項剝離。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/parse-entry.test.mjs
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient, mockOpenAI } from './harness/mock-db.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const imp = p => import(pathToFileURL(path.join(ROOT, p)).href)
const { evaluateExpression, toAmount, segmentEntries, isGroundedExpression, resolveEntries } = await imp('server/utils/entryMath.ts')
const handler = (await imp('server/api/parse-entry.post.ts')).default
const { getTwCalendar } = await imp('server/utils/queryDates.ts')
const { stripDateWords, entryDateOffsets, shiftDate, relativeDayLabel, formatEntryDate, dateToCreatedAt, localDateKey } = await imp('constants/entryDate.ts')

const USER = 'u1'
// 個人修正記憶：貓咪看診 → 寵物（AI 常誤判為醫療／其他）
const corrections = [
  { id: 'c1', user_id: USER, name: '貓咪看診', category: '寵物', is_user_corrected: true, corrected_at: '2026-12-20T00:00:00Z', created_at: '2026-12-20T00:00:00Z' },
]

async function parse(text, aiItems) {
  mockOpenAI([aiItems === null ? mockOpenAI.error(429, 'insufficient_quota') : { items: aiItems }])
  const log = console.log
  const err = console.error
  console.log = () => {}
  console.error = () => {}
  try {
    return await handler({
      body: { text, userCategories: [] },
      client: mockClient({ expenses: corrections, categories: [{ user_id: USER, name: '寵物' }, { user_id: USER, name: '舒壓' }] }, { id: USER }),
      user: { id: USER },
    })
  }
  finally { console.log = log; console.error = err }
}

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('安全算式：加減乘除、先乘除後加減、括號、全形', () => {
  assert.equal(evaluateExpression('45+120+60'), 225)
  assert.equal(evaluateExpression('100-20*2'), 60)
  assert.equal(evaluateExpression('(10+5)*2'), 30)
  assert.equal(evaluateExpression('１２０＋８０'), 200)
  assert.equal(evaluateExpression('3×4÷2'), 6)
  assert.equal(evaluateExpression('1,200+300'), 1500)
})

test('安全算式：不合法輸入一律 null（不使用 eval）', () => {
  for (const bad of ['10/0', '5+', '', 'abc', '2**3', 'alert(1)', '1+1;process.exit()']) assert.equal(evaluateExpression(bad), null, bad)
})

test('金額：四捨五入為整數，非正數無效', () => {
  assert.equal(toAmount('100/3'), 33)
  assert.equal(toAmount('50-80'), null)
  assert.equal(toAmount('0'), null)
})

test('確定性切分：無空格多筆、算式、混合、分隔符、貨幣字', () => {
  const names = t => segmentEntries(t).map(s => `${s.name}:${s.expr}`)
  assert.deepEqual(names('衣服120舒壓200雞腿80牛奶90'), ['衣服:120', '舒壓:200', '雞腿:80', '牛奶:90'])
  assert.deepEqual(names('菜市場45+120+60'), ['菜市場:45+120+60'])
  assert.deepEqual(names('菜市場45+120 雞腿80'), ['菜市場:45+120', '雞腿:80'])
  assert.deepEqual(names('衣服 120、舒壓 200\n雞腿 80'), ['衣服:120', '舒壓:200', '雞腿:80'])
  assert.deepEqual(names('午餐100元'), ['午餐:100'])
})

test('算式來源驗證：AI 抄出的算式須在原文中，心算結果不採用', () => {
  assert.equal(isGroundedExpression('45+120+60', '菜市場45 + 120 + 60'), true)
  assert.equal(isGroundedExpression('225', '菜市場45+120+60'), false)
})

test('單筆算式：菜市場45+120+60 → 225', async () => {
  const r = await parse('菜市場45+120+60', [{ name: '菜市場', amount_expr: '45+120+60', category: '餐飲' }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount]), [['菜市場', 225]])
})

test('擋下 AI 心算：AI 回 225（且即使算錯回 230）→ 仍以原文算式計算', async () => {
  for (const wrong of ['225', '230', 230]) {
    const r = await parse('菜市場45+120+60', [{ name: '菜市場', amount_expr: wrong, category: '餐飲' }])
    assert.equal(r.expenses[0].amount, 225, `AI 回 ${wrong}`)
  }
})

test('無空格多筆：衣服120舒壓200雞腿80牛奶90 → 4 筆', async () => {
  const r = await parse('衣服120舒壓200雞腿80牛奶90', [
    { name: '衣服', amount_expr: '120', category: '其他' },
    { name: '舒壓', amount_expr: '200', category: '舒壓' },
    { name: '雞腿', amount_expr: '80', category: '餐飲' },
    { name: '牛奶', amount_expr: '90', category: '飲料' },
  ])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.category]), [['衣服', 120, '其他'], ['舒壓', 200, '舒壓'], ['雞腿', 80, '餐飲'], ['牛奶', 90, '飲料']])
  assert.ok(r.expenses.every(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date)))
})

test('算式＋多筆混合：菜市場45+120 雞腿80 → 165、80', async () => {
  const r = await parse('菜市場45+120 雞腿80', [
    { name: '菜市場', amount_expr: '45+120', category: '餐飲' },
    { name: '雞腿', amount_expr: '80', category: '餐飲' },
  ])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount]), [['菜市場', 165], ['雞腿', 80]])
})

test('個人記憶鎖定：多筆中的「貓咪看診」AI 判其他 → Exact Match 改為寵物，其他筆不受影響', async () => {
  const r = await parse('貓咪看診800雞腿80', [
    { name: '貓咪看診', amount_expr: '800', category: '其他' },
    { name: '雞腿', amount_expr: '80', category: '餐飲' },
  ])
  assert.deepEqual(r.expenses.map(e => [e.item, e.category]), [['貓咪看診', '寵物'], ['雞腿', '餐飲']])
  const prompt = mockOpenAI.requests[0].messages[0].content
  assert.ok(prompt.includes('「貓咪看診」 → 寵物'), '修正記憶需進入 prompt（Few-Shot）')
  assert.ok(prompt.includes('不要自己計算'), 'prompt 需要求 AI 不得心算')
})

test('品項名稱含數字：7-11咖啡50 → 名稱保留 7-11、金額 50', async () => {
  const r = await parse('7-11咖啡50', [{ name: '7-11咖啡', amount_expr: '50', category: '飲料' }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount]), [['7-11咖啡', 50]])
})

test('AI 類別不在清單內 → 其他；AI 沒給品項 → 退回確定性切分', async () => {
  const bad = await parse('雞腿80', [{ name: '雞腿', amount_expr: '80', category: '炸物' }])
  assert.equal(bad.expenses[0].category, '其他')
  const empty = await parse('衣服120舒壓200', [])
  assert.deepEqual(empty.expenses.map(e => [e.item, e.amount]), [['衣服', 120], ['舒壓', 200]])
})

test('舊版欄位相容：保留第一筆的 name／amount／category', async () => {
  const r = await parse('衣服120舒壓200', [{ name: '衣服', amount_expr: '120', category: '其他' }, { name: '舒壓', amount_expr: '200', category: '舒壓' }])
  assert.deepEqual([r.name, r.amount, r.category], ['衣服', 120, '其他'])
})

test('resolveEntries：AI 漏抄算式時，依品項名稱對回確定性切分', () => {
  const out = resolveEntries([{ name: '菜市場', amount_expr: '', category: '餐飲' }, { name: '雞腿', category: '餐飲' }], '菜市場45+120 雞腿80', ['餐飲'])
  assert.deepEqual(out.map(e => [e.name, e.amount, e.amountSource]), [['菜市場', 165, 'segment'], ['雞腿', 80, 'segment']])
})

test('時間詞剝離：頭尾的今天／昨日／前天／大前天移除，品項中間與只有時間詞時保留', () => {
  assert.equal(stripDateWords('昨日咖啡'), '咖啡')
  assert.equal(stripDateWords('前天 晚餐'), '晚餐')
  assert.equal(stripDateWords('大前天計程車'), '計程車')
  assert.equal(stripDateWords('咖啡 昨天'), '咖啡')
  assert.equal(stripDateWords('午餐吃今天的特價'), '午餐吃今天的特價')
  assert.equal(stripDateWords('昨天'), '昨天')
})

test('日期偏移：有無空格都換算；時間詞管到下一個時間詞；句尾時間詞套用到前面', () => {
  assert.deepEqual(entryDateOffsets('昨日咖啡100', ['咖啡']), [1])
  assert.deepEqual(entryDateOffsets('前天晚餐 250', ['晚餐']), [2])
  assert.deepEqual(entryDateOffsets('大前天計程車300', ['計程車']), [3], '大前天不可被當成前天')
  assert.deepEqual(entryDateOffsets('前日早餐60', ['早餐']), [2])
  assert.deepEqual(entryDateOffsets('昨天咖啡100 今天午餐120 晚餐200', ['咖啡', '午餐', '晚餐']), [1, 0, 0])
  assert.deepEqual(entryDateOffsets('早餐60 昨天晚餐200', ['早餐', '晚餐']), [0, 1])
  assert.deepEqual(entryDateOffsets('咖啡100 昨天', ['咖啡']), [1])
  assert.deepEqual(entryDateOffsets('午餐 120', ['午餐']), [0])
  assert.deepEqual(entryDateOffsets('昨天 咖啡 100', ['昨天咖啡']), [1], 'AI 把時間詞留在品項時也要能定位')
})

test('日期顯示與存檔：相對說法、格式、created_at 保留原本時間', () => {
  assert.equal(shiftDate('2027-01-01', -1), '2026-12-31')
  assert.equal(relativeDayLabel('2026-12-29', '2026-12-30'), '昨天')
  assert.equal(relativeDayLabel('2026-12-27', '2026-12-30'), '大前天')
  assert.equal(relativeDayLabel('2026-12-20', '2026-12-30'), '10 天前')
  assert.equal(formatEntryDate('2026-12-29', '2026-12-30'), '2026-12-29（昨天）')
  const base = new Date(2026, 11, 30, 21, 15)
  const moved = new Date(dateToCreatedAt('2026-12-28', base))
  assert.equal(localDateKey(moved), '2026-12-28')
  assert.deepEqual([moved.getHours(), moved.getMinutes()], [21, 15])
})

test('「昨日咖啡100」→ 品項「咖啡」、日期為昨天（AI 把時間詞留在品項也一樣）', async () => {
  const today = getTwCalendar().today
  const r = await parse('昨日咖啡100', [{ name: '昨日咖啡', amount_expr: '100', category: '飲料' }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.date]), [['咖啡', 100, shiftDate(today, -1)]])
  const r2 = await parse('昨日咖啡100', [{ name: '咖啡', amount_expr: '100', category: '飲料' }])
  assert.deepEqual(r2.expenses.map(e => [e.item, e.date]), [['咖啡', shiftDate(today, -1)]])
})

test('「前天晚餐 250」→ 品項「晚餐」、日期為前天；AI 不可用的降級解析也一樣', async () => {
  const today = getTwCalendar().today
  const r = await parse('前天晚餐 250', [{ name: '晚餐', amount_expr: '250', category: '餐飲' }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.date]), [['晚餐', 250, shiftDate(today, -2)]])
  const degraded = await parse('前天晚餐 250', null)
  assert.equal(degraded.degraded, true)
  assert.deepEqual(degraded.expenses.map(e => [e.item, e.amount, e.category, e.date]), [['晚餐', 250, '餐飲', shiftDate(today, -2)]])
})

test('多筆各自換算日期；沒有時間詞一律今天', async () => {
  const today = getTwCalendar().today
  const r = await parse('昨天咖啡100 今天午餐120', [{ name: '咖啡', amount_expr: '100', category: '飲料' }, { name: '午餐', amount_expr: '120', category: '餐飲' }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.date]), [['咖啡', shiftDate(today, -1)], ['午餐', today]])
  const plain = await parse('午餐100元', [{ name: '午餐', amount_expr: '100', category: '餐飲' }])
  assert.equal(plain.expenses[0].date, today)
})

test('固定支出「每月 5 號 Netflix 390」→ 去掉週期後解析，回傳提案（扣款日 5 號）', async () => {
  const r = await parse('每月 5 號 Netflix 390', [{ name: 'Netflix', amount_expr: '390', category: '休閒' }])
  assert.deepEqual(r.recurring, { status: 'proposal', day_of_month: 5, day_missing: false })
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.category]), [['Netflix', 390, '休閒']])
  assert.equal(mockOpenAI.requests[0].messages[1].content, '輸入：「Netflix 390」', 'AI 只看到去掉週期與扣款日的句子')
})

test('固定支出「每月worldgym 1299」→ 提案標記缺扣款日；AI 不可用時同樣認得', async () => {
  const r = await parse('每月worldgym 1299', [{ name: 'worldgym', amount_expr: '1299', category: '休閒' }])
  assert.deepEqual(r.recurring, { status: 'proposal', day_of_month: null, day_missing: true })
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount]), [['worldgym', 1299]])
  const degraded = await parse('每個月 1 號房租 15000', null)
  assert.equal(degraded.degraded, true)
  assert.deepEqual(degraded.recurring, { status: 'proposal', day_of_month: 1, day_missing: false })
  assert.deepEqual(degraded.expenses.map(e => [e.item, e.amount, e.category]), [['房租', 15000, '居住']])
})

test('「每年 12 月 google drive 3600」→ 直接攔截，不呼叫 AI、不產生消費', async () => {
  const r = await parse('每年 12 月 google drive 3600', [])
  assert.equal(r.recurring.status, 'rejected')
  assert.ok(r.recurring.message.includes('只支援「每月」'))
  assert.deepEqual(r.expenses, [])
  assert.equal(mockOpenAI.requests.length, 0)
})

test('一般記帳不帶 recurring', async () => {
  const r = await parse('午餐100元', [{ name: '午餐', amount_expr: '100', category: '餐飲' }])
  assert.equal('recurring' in r, false)
})

let fail = 0
for (const t of tests) {
  try { await t.fn(); console.log(`✅ ${t.name}`) }
  catch (e) { fail++; console.log(`❌ ${t.name}\n   ${e.message}`) }
}
console.log(`\n${tests.length - fail}/${tests.length} 通過`)
process.exitCode = fail ? 1 : 0
