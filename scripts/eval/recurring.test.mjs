#!/usr/bin/env node
/**
 * 固定支出（週期性自動記帳）確定性測試：不連資料庫，以記憶體 store 模擬 expenses 唯一索引
 * 涵蓋：31 號遇小月對齊月底、同月防重複扣款（含多裝置、更新失敗重試）、新建規則已過扣款日不補扣、
 * 暫停與恢復、規則驗證、列表 ↻ 標記。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/recurring.test.mjs
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const imp = p => import(pathToFileURL(path.join(ROOT, p)).href)
const { chargeDate, skipMonthIfPast, dueCharges, runRecurringCharges, checkRecurringDraft, recurringSummary } = await imp('constants/recurring.ts')
const { recordSubtitle } = await imp('constants/customFields.ts')

const rule = (over = {}) => ({
  id: 'r1', item: 'Netflix', amount: 390, category: '休閒', day_of_month: 5,
  custom_data: {}, is_active: true, last_triggered_month: null, ...over,
})

/** 記憶體 store：expenses 以 (recurring_id, recurring_month) 唯一，比照 migration 005 的唯一索引 */
function memoryStore({ failMark = false } = {}) {
  const expenses = []
  const marks = []
  return {
    expenses,
    marks,
    async insertExpense(row) {
      if (expenses.some(e => e.recurring_id === row.recurring_id && e.recurring_month === row.recurring_month)) return 'duplicate'
      expenses.push(row)
      return 'ok'
    },
    async markTriggered(id, month) {
      if (failMark) return false
      marks.push([id, month])
      return true
    },
  }
}

const run = (rules, today, store, liveFieldIds) => runRecurringCharges({ rules, today, userId: 'u1', store, liveFieldIds })

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('扣款日對齊：31 號遇 2 月對齊 28／29 號，遇 4 月對齊 30 號；一般日期不變', () => {
  assert.equal(chargeDate('2027-02', 31), '2027-02-28')
  assert.equal(chargeDate('2028-02', 31), '2028-02-29', '閏年')
  assert.equal(chargeDate('2027-02', 29), '2027-02-28')
  assert.equal(chargeDate('2027-04', 31), '2027-04-30')
  assert.equal(chargeDate('2027-01', 31), '2027-01-31')
  assert.equal(chargeDate('2027-01', 5), '2027-01-05')
})

test('每月 31 號：2 月 28 號當天入帳（消費日期為 2/28），27 號還不到', async () => {
  const r = rule({ day_of_month: 31, last_triggered_month: '2027-01' })
  assert.deepEqual(dueCharges([r], '2027-02-27'), [])
  const store = memoryStore()
  const { charged } = await run([r], '2027-02-28', store)
  assert.deepEqual(charged.map(c => [c.month, c.date]), [['2027-02', '2027-02-28']])
  assert.equal(store.expenses[0].date, '2027-02-28')
  // 3 月照常在 31 號
  assert.deepEqual(dueCharges([r], '2027-03-30'), [])
  assert.equal(dueCharges([r], '2027-03-31')[0].date, '2027-03-31')
})

test('同月防重複：同一天執行兩次、扣款日之後再開 App，都只有一筆', async () => {
  const r = rule({ last_triggered_month: '2026-11' })
  const store = memoryStore()
  await run([r], '2026-12-05', store)
  await run([r], '2026-12-05', store)
  await run([r], '2026-12-20', store)
  assert.equal(store.expenses.length, 1)
  assert.equal(r.last_triggered_month, '2026-12')
  // 下個月再入帳一筆
  await run([r], '2027-01-05', store)
  assert.deepEqual(store.expenses.map(e => e.recurring_month), ['2026-12', '2027-01'])
})

test('同月防重複：兩台裝置各自讀到舊規則同時執行 → 資料庫唯一索引擋下第二筆', async () => {
  const store = memoryStore()
  const deviceA = rule({ last_triggered_month: '2026-11' })
  const deviceB = rule({ last_triggered_month: '2026-11' })
  const [a, b] = await Promise.all([run([deviceA], '2026-12-05', store), run([deviceB], '2026-12-05', store)])
  assert.equal(store.expenses.length, 1)
  assert.equal(a.charged.length + b.charged.length, 1, '只有一台回報新入帳')
  assert.equal(deviceB.last_triggered_month, '2026-12', '另一台也把規則標記為本月已處理')
})

test('同月防重複：寫入紀錄後更新規則失敗 → 下次執行不會再記一筆，並補上更新', async () => {
  const r = rule({ last_triggered_month: '2026-11' })
  const broken = memoryStore({ failMark: true })
  await run([r], '2026-12-05', broken)
  const fresh = rule({ last_triggered_month: '2026-11' }) // 重新從資料庫讀到的規則（更新失敗，仍是 11 月）
  const store = memoryStore()
  store.expenses.push(...broken.expenses)
  const { charged } = await run([fresh], '2026-12-06', store)
  assert.equal(charged.length, 0)
  assert.equal(store.expenses.length, 1)
  assert.deepEqual(store.marks, [['r1', '2026-12']])
})

test('寫入失敗（網路錯誤）→ 不標記本月，下次再試', async () => {
  const r = rule({ last_triggered_month: '2026-11' })
  const store = { ...memoryStore(), async insertExpense() { return 'error' } }
  const { charged, failed } = await run([r], '2026-12-05', store)
  assert.deepEqual([charged.length, failed.length], [0, 1])
  assert.equal(r.last_triggered_month, '2026-11')
})

test('新建規則：30 號建立「每月 5 號」→ 本月不補扣，下月 5 號才入帳', () => {
  const today = '2026-12-30'
  const r = rule({ last_triggered_month: skipMonthIfPast(5, today) })
  assert.equal(r.last_triggered_month, '2026-12')
  assert.deepEqual(dueCharges([r], today), [])
  assert.deepEqual(dueCharges([r], '2027-01-04'), [])
  assert.equal(dueCharges([r], '2027-01-05')[0].date, '2027-01-05')
})

test('新建規則：扣款日就是今天 → 立即入帳一筆；扣款日還沒到 → 到日入帳', async () => {
  const today = '2026-12-30'
  assert.equal(skipMonthIfPast(30, today), null)
  const store = memoryStore()
  const { charged } = await run([rule({ day_of_month: 30, last_triggered_month: skipMonthIfPast(30, today) })], today, store)
  assert.equal(charged[0].date, '2026-12-30')

  const later = rule({ id: 'r2', day_of_month: 31, last_triggered_month: skipMonthIfPast(31, today) })
  assert.equal(later.last_triggered_month, null)
  assert.deepEqual(dueCharges([later], today), [])
  assert.equal(dueCharges([later], '2026-12-31')[0].date, '2026-12-31')
})

test('暫停：扣款日到了也不入帳；本月扣款日前恢復 → 到日照常入帳', () => {
  const paused = rule({ is_active: false, last_triggered_month: '2026-11' })
  assert.deepEqual(dueCharges([paused], '2026-12-05'), [])
  // 12/3 恢復（5 號還沒到）
  const resumed = { ...paused, is_active: true, last_triggered_month: skipMonthIfPast(5, '2026-12-03') ?? paused.last_triggered_month }
  assert.equal(resumed.last_triggered_month, '2026-11')
  assert.equal(dueCharges([resumed], '2026-12-05')[0].date, '2026-12-05')
})

test('恢復：本月扣款日已過 → 本月不補扣，從下月起算；扣款日當天恢復則當天入帳', () => {
  const paused = rule({ is_active: false, last_triggered_month: '2026-10' })
  const resumed = { ...paused, is_active: true, last_triggered_month: skipMonthIfPast(5, '2026-12-20') ?? paused.last_triggered_month }
  assert.equal(resumed.last_triggered_month, '2026-12')
  assert.deepEqual(dueCharges([resumed], '2026-12-20'), [])
  assert.equal(dueCharges([resumed], '2027-01-05').length, 1)
  const sameDay = { ...paused, is_active: true, last_triggered_month: skipMonthIfPast(5, '2026-12-05') ?? paused.last_triggered_month }
  assert.equal(dueCharges([sameDay], '2026-12-05').length, 1)
})

test('入帳內容：品項、金額、類別、自訂欄位（已刪除欄位的預設值不寫入）與來源標記', async () => {
  const store = memoryStore()
  const r = rule({ custom_data: { 'f-pay': '刷卡', 'f-deleted': '舊值' }, last_triggered_month: '2026-11' })
  await run([r], '2026-12-05', store, ['f-pay'])
  assert.deepEqual(store.expenses[0], {
    name: 'Netflix', amount: 390, category: '休閒', user_id: 'u1',
    custom_data: { 'f-pay': '刷卡' }, recurring_id: 'r1', recurring_month: '2026-12', date: '2026-12-05',
  })
})

test('規則驗證：品項、正整數金額、1～31 號、類別須存在；空白欄位值移除', () => {
  const cats = ['休閒', '居住']
  assert.equal(checkRecurringDraft({ item: ' ', amount: 1, category: '休閒', day_of_month: 1 }, cats).ok, false)
  assert.equal(checkRecurringDraft({ item: '房租', amount: 0, category: '居住', day_of_month: 1 }, cats).ok, false)
  assert.equal(checkRecurringDraft({ item: '房租', amount: 12.5, category: '居住', day_of_month: 1 }, cats).ok, false)
  assert.equal(checkRecurringDraft({ item: '房租', amount: 18000, category: '居住', day_of_month: 32 }, cats).ok, false)
  assert.equal(checkRecurringDraft({ item: '房租', amount: 18000, category: '不存在', day_of_month: 1 }, cats).ok, false)
  const ok = checkRecurringDraft({ item: ' 房租 ', amount: 18000, category: '居住', day_of_month: 31, custom_data: { a: ' 轉帳 ', b: '' } }, cats)
  assert.deepEqual(ok, { ok: true, draft: { item: '房租', amount: 18000, category: '居住', day_of_month: 31, custom_data: { a: '轉帳' } } })
})

test('列表顯示：摘要「Netflix · $390 · 每月 5 號」；自動入帳紀錄第二行最後加 ↻', () => {
  assert.equal(recurringSummary(rule()), 'Netflix · $390 · 每月 5 號')
  assert.equal(recurringSummary(rule({ item: '房租', amount: 18000, day_of_month: 31 })), '房租 · $18,000 · 每月 31 號')
  const pay = { id: 'f-pay', name: '支付方式', field_type: 'select', options: ['刷卡'], is_visible: true, sort_order: 0 }
  assert.equal(recordSubtitle('娛樂', { 'f-pay': '刷卡' }, [pay], true), '娛樂 · 刷卡 · ↻')
  assert.equal(recordSubtitle('娛樂', {}, [pay], true), '娛樂 · ↻')
  assert.equal(recordSubtitle('娛樂', { 'f-pay': '刷卡' }, [pay]), '娛樂 · 刷卡')
})

let fail = 0
for (const t of tests) {
  try { await t.fn(); console.log(`✅ ${t.name}`) }
  catch (e) { fail++; console.log(`❌ ${t.name}\n   ${e.message}`) }
}
console.log(`\n${tests.length - fail}/${tests.length} 通過`)
process.exitCode = fail ? 1 : 0
