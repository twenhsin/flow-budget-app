#!/usr/bin/env node
/**
 * 動態欄位系統的確定性測試（模擬 GPT，不呼叫 OpenAI）
 * 驗證建欄位指令偵測、領域護欄（收入類／內建／上限／重複）、欄位值驗證、記帳解析注入與逐筆 custom_data。
 *
 * 用法：TZ=UTC node --import ./scripts/eval/harness/register.mjs scripts/eval/custom-fields.test.mjs
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mockClient, mockOpenAI } from './harness/mock-db.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const imp = p => import(pathToFileURL(path.join(ROOT, p)).href)
const { detectFieldCommand, detectFieldIntent, checkFieldDraft, liveCustomData, listFieldValues, matchOption, findOptionAtEdge, FIELD_REJECT_INCOME } = await imp('constants/customFields.ts')
const { extractCustomData, extractFieldDraft, fillOptionsFromName, normalizeMemoryNames, parseFieldCommand, stripFieldText } = await imp('server/utils/customFields.ts')
const { guessCategoryByKeyword } = await imp('server/utils/entryMath.ts')
const { isComposingEnter } = await imp('utils/keyboard.ts')
const { buildInputHints } = await imp('constants/inputHints.ts')
const parseHandler = (await imp('server/api/parse-entry.post.ts')).default
const commandHandler = (await imp('server/api/field-command.post.ts')).default
const { isBillableQueryAction } = await imp('composables/useQuota.ts')

const USER = 'u1'
const F_NOTE = { id: 'f-note', user_id: USER, name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 0 }
const F_PAY = { id: 'f-pay', user_id: USER, name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay'], is_visible: false, sort_order: 1 }
const F_PLACE = { id: 'f-place', user_id: USER, name: '消費地點', field_type: 'text', options: [], is_visible: true, sort_order: 2 }
const FIELDS = [F_NOTE, F_PAY]

const quiet = async (fn) => {
  const log = console.log
  const err = console.error
  console.log = () => {}
  console.error = () => {}
  try { return await fn() }
  finally { console.log = log; console.error = err }
}

async function parse(text, aiItems, { fields = FIELDS, guest = false, expenses = [] } = {}) {
  mockOpenAI([Array.isArray(aiItems) ? { items: aiItems } : aiItems])
  return quiet(() => parseHandler(guest
    ? { body: { text, userCategories: [], customFields: fields }, client: null, user: null }
    : {
        body: { text, userCategories: [] },
        client: mockClient({ expenses: structuredClone(expenses), categories: [], user_custom_fields: fields }, { id: USER }),
        user: { id: USER },
      }))
}

// 「街口支付」選項：使用者常簡寫成「街口」
const F_PAY2 = { ...F_PAY, options: ['現金', '刷卡', '街口支付', 'Line Pay'] }
const memoryRow = (name, category) => ({ id: `m-${name}`, user_id: USER, name, category, is_user_corrected: true, corrected_at: '2026-12-29T10:00:00Z', created_at: '2026-12-29T10:00:00Z' })

const tests = []
const test = (name, fn) => tests.push({ name, fn })

test('建欄位指令偵測：明確指令才算，一般記帳與查帳不誤判', () => {
  for (const t of ['幫我加一個備註欄位', '新增支付方式欄位，選項有現金、刷卡', '建立消費地點欄位', '我想要一個付款方式的欄位']) assert.equal(detectFieldCommand(t), true, t)
  for (const t of ['午餐 150 刷卡', '拿鐵 70 備註請同事', '這個月刷卡花多少', '刷卡欄位這個月花多少', '刪除備註欄位', '備註欄位有哪些']) assert.equal(detectFieldCommand(t), false, t)
})

test('護欄：收入／資產類欄位一律攔截（名稱或選項）', () => {
  for (const name of ['收入', '薪水', '進帳來源', '存款', '帳戶餘額']) {
    const r = checkFieldDraft({ name, field_type: 'text', options: [] }, [])
    assert.deepEqual([r.ok, r.reason, r.message], [false, 'income', FIELD_REJECT_INCOME], name)
  }
  assert.equal(checkFieldDraft({ name: '來源', field_type: 'select', options: ['薪水', '獎金'] }, []).reason, 'income')
})

test('護欄：內建欄位、名稱重複、上限 3 個', () => {
  for (const name of ['金額', '品項', '類別', '日期']) assert.equal(checkFieldDraft({ name, field_type: 'text' }, []).reason, 'builtin', name)
  assert.equal(checkFieldDraft({ name: '備註', field_type: 'text' }, FIELDS).reason, 'duplicate')
  assert.equal(checkFieldDraft({ name: '同行者', field_type: 'text' }, [F_NOTE, F_PAY, F_PLACE]).reason, 'limit')
})

test('欄位名稱上限 6 字（列表與氣泡在 375px 不換行）', () => {
  assert.equal(checkFieldDraft({ name: '常去的消費地點', field_type: 'text' }, []).reason, 'invalid')
  assert.equal(checkFieldDraft({ name: '常去消費地點', field_type: 'text' }, []).ok, true)
})

test('模糊意圖（首頁紀錄 Tab）：沒有金額的「新增／增加／建立＋屬性詞」才問', () => {
  const cases = { 增加消費地點: '消費地點', 新增支付方式: '支付方式', 幫我建立同行者: '同行者', '新增一個「心情」': '心情' }
  for (const [t, name] of Object.entries(cases)) assert.equal(detectFieldIntent(t), name, t)
  for (const t of ['加油', '新增午餐100', '增加消費地點欄位', '今天新增了很多花費', '午餐 150 刷卡', '增加']) assert.equal(detectFieldIntent(t), null, t)
})

test('紀錄列表：單選欄位依序接在類別後（超過 10 字截斷），文字欄位一律不顯示', () => {
  const pay = { ...F_PAY, options: ['現金', '街口支付'], is_visible: true }
  const store = { id: 'f-store', user_id: 'u1', name: '店家', field_type: 'select', options: ['全家', '7-11 統一超商信義門市店'], is_visible: true, sort_order: 3 }
  const fields = [F_NOTE, pay, { ...F_PLACE, is_visible: true }, store]
  assert.deepEqual(listFieldValues({ 'f-pay': '街口支付', 'f-store': '全家', 'f-place': 'momo', 'f-note': '送媽媽的生日禮物', 'f-deleted': 'x' }, fields), ['街口支付', '全家'])
  assert.deepEqual(listFieldValues({ 'f-store': '7-11 統一超商信義門市店' }, fields), ['7-11 統一超商信…'])
  // 文字欄位不論名稱（備註、說明、備忘錄、其他）都不顯示
  for (const name of ['備註', '說明', '備忘錄', '同行者']) {
    assert.deepEqual(listFieldValues({ 'f-t': '內容' }, [{ ...F_NOTE, id: 'f-t', name, is_visible: true }]), [], name)
  }
  assert.deepEqual(listFieldValues({ 'f-pay': '   ' }, fields), [], '空白值不顯示')
})

test('紀錄列表：列表隱藏的單選欄位不顯示（決策 B），重新開啟後即顯示', () => {
  const hidden = { ...F_PAY, options: ['街口支付'], is_visible: false }
  assert.deepEqual(listFieldValues({ 'f-pay': '街口支付' }, [hidden]), [])
  assert.deepEqual(listFieldValues({ 'f-pay': '街口支付' }, [{ ...hidden, is_visible: true }]), ['街口支付'])
})

test('「街口」→ 存成選項原文「街口支付」，紀錄列表顯示「飲料 · 街口支付」', async () => {
  const pay = { ...F_PAY, options: ['現金', '街口支付'], is_visible: true }
  const custom = extractCustomData({ 支付方式: '街口' }, '沙士 49 街口', [pay])
  assert.deepEqual(custom, { 'f-pay': '街口支付' })
  assert.equal(['飲料', ...listFieldValues(custom, [pay])].join(' · '), '飲料 · 街口支付')
})

test('欄位提案清理：去掉「欄位」字尾、單選無選項改為文字、選項去重', () => {
  assert.deepEqual(checkFieldDraft({ name: '「備註」欄位', field_type: 'text', options: [] }, []).field, { name: '備註', field_type: 'text', options: [] })
  assert.deepEqual(checkFieldDraft({ name: '支付方式', field_type: 'select', options: [] }, []).field, { name: '支付方式', field_type: 'text', options: [] })
  assert.deepEqual(checkFieldDraft({ name: '支付方式', field_type: 'select', options: ['現金', ' 現金', '刷卡'] }, []).field.options, ['現金', '刷卡'])
})

test('單選選項上限 8 個（街口、全支付、Apple Pay…）', () => {
  const opts = ['現金', '刷卡', 'Line Pay', '街口', '全支付', 'Apple Pay', '悠遊卡', '一卡通', '台灣Pay', '轉帳']
  assert.deepEqual(checkFieldDraft({ name: '支付方式', field_type: 'select', options: opts }, []).field.options, opts.slice(0, 8))
})

test('額度：建欄位提案與護欄攔截不扣，一般查詢照扣', () => {
  for (const a of ['create_custom_field', 'field_rejected', 'needs_clarification', 'out_of_scope']) assert.equal(isBillableQueryAction(a), false, a)
  for (const a of ['structured_query', 'reasoning_analysis', undefined]) assert.equal(isBillableQueryAction(a), true, String(a))
})

test('確定性萃取（GPT 失敗備援）', () => {
  assert.deepEqual(extractFieldDraft('幫我加一個備註欄位'), { name: '備註', field_type: 'text', options: [] })
  assert.deepEqual(extractFieldDraft('新增支付方式欄位，選項有現金、刷卡、Line Pay'), { name: '支付方式', field_type: 'select', options: ['現金', '刷卡', 'Line Pay'] })
  assert.deepEqual(extractFieldDraft('建立消費地點欄位'), { name: '消費地點', field_type: 'text', options: [] })
})

test('建欄位指令：收入類直接攔截，不呼叫 AI', async () => {
  mockOpenAI([])
  const r = await quiet(() => parseFieldCommand({ text: '幫我加一個收入欄位', apiKey: 'k', existing: [] }))
  assert.deepEqual([r.status, r.reason, r.message], ['rejected', 'income', FIELD_REJECT_INCOME])
  assert.equal(mockOpenAI.requests.length, 0)
})

test('建欄位指令：AI 萃取 → 提案；AI 回傳收入類名稱仍被護欄攔下', async () => {
  mockOpenAI([{ name: '支付方式', field_type: 'select', options: ['現金', '刷卡'] }])
  const ok = await quiet(() => parseFieldCommand({ text: '新增支付方式欄位，選項有現金、刷卡', apiKey: 'k', existing: [] }))
  assert.deepEqual(ok, { status: 'proposal', field: { name: '支付方式', field_type: 'select', options: ['現金', '刷卡'] } })
  mockOpenAI([{ name: '日期', field_type: 'text', options: [] }])
  const builtin = await quiet(() => parseFieldCommand({ text: '幫我加一個日期欄位', apiKey: 'k', existing: [] }))
  assert.equal(builtin.reason, 'builtin')
})

test('建欄位指令：AI 失敗時改用確定性萃取', async () => {
  mockOpenAI([undefined])
  const r = await quiet(() => parseFieldCommand({ text: '幫我加一個備註欄位', apiKey: 'k', existing: [] }))
  assert.deepEqual(r, { status: 'proposal', field: { name: '備註', field_type: 'text', options: [] } })
})

test('field-command API：非指令回 400；訪客已滿 3 個 → 上限提示', async () => {
  process.env.OPENAI_API_KEY ||= 'test-key'
  await assert.rejects(() => quiet(() => commandHandler({ body: { text: '午餐 150' }, client: null, user: null })), /not_field_command/)
  mockOpenAI([{ name: '同行者', field_type: 'text', options: [] }])
  const r = await quiet(() => commandHandler({ body: { text: '新增同行者欄位', customFields: [F_NOTE, F_PAY, F_PLACE] }, client: null, user: null }))
  assert.equal(r.reason, 'limit')
})

test('欄位值驗證：單選優先對齊選項、選項外須出現在原文；文字須出現在原文；欄位名稱前綴去除', () => {
  assert.deepEqual(extractCustomData({ 支付方式: 'line pay' }, '午餐 150 line pay', FIELDS), { 'f-pay': 'Line Pay' })
  assert.deepEqual(extractCustomData({ 支付方式: '信用卡' }, '午餐 150 信用卡', FIELDS), { 'f-pay': '刷卡' }, '常用簡稱對齊選項')
  assert.deepEqual(extractCustomData({ 支付方式: '悠遊卡' }, '午餐 150 悠遊卡', FIELDS), { 'f-pay': '悠遊卡' }, '選項外但原文有寫 → 保留原文')
  assert.deepEqual(extractCustomData({ 支付方式: '悠遊卡' }, '午餐 150', FIELDS), {}, '原文沒寫 → AI 編造，丟棄')
  assert.deepEqual(extractCustomData({ 備註: '請客' }, '拿鐵 70 備註請同事', FIELDS), {})
  assert.deepEqual(extractCustomData({ 備註: '備註：請同事' }, '拿鐵 70 備註請同事', FIELDS), { 'f-note': '請同事' })
  assert.deepEqual(extractCustomData({ 不存在: 'x' }, 'x', FIELDS), {})
})

test('品項名稱不夾帶欄位內容', () => {
  assert.equal(stripFieldText('午餐刷卡', { 'f-pay': '刷卡' }, FIELDS), '午餐')
  assert.equal(stripFieldText('拿鐵 備註請同事', { 'f-note': '請同事' }, FIELDS), '拿鐵')
  assert.equal(stripFieldText('刷卡', { 'f-pay': '刷卡' }, FIELDS), '刷卡')
})

test('品項清洗：移除地點後清掉句首介系詞與購買動詞，不誤傷一般品項', () => {
  const fields = [...FIELDS, F_PLACE]
  assert.equal(stripFieldText('在momo購買掃地機器人', { 'f-place': 'momo' }, fields), '掃地機器人')
  assert.equal(stripFieldText('購買掃地機器人', { 'f-place': 'momo' }, fields), '掃地機器人', 'AI 已拿掉地點時仍清購買動詞')
  assert.equal(stripFieldText('於全聯買衛生紙', { 'f-place': '全聯' }, fields), '衛生紙')
  assert.equal(stripFieldText('在全聯買菜', { 'f-place': '全聯' }, fields), '買菜', '「買菜」本身是品項')
  assert.equal(stripFieldText('到府清潔', { 'f-pay': '刷卡' }, fields), '到府清潔', '介系詞不在欄位值前面時不動')
  assert.equal(stripFieldText('購買掃地機器人', {}, fields), '購買掃地機器人', '沒有萃取到欄位時不動')
})

test('記帳解析：「拿鐵 70 備註請同事」→ custom_data 以欄位 id 為 key', async () => {
  const r = await parse('拿鐵 70 備註請同事', [{ name: '拿鐵', amount_expr: '70', category: '飲料', custom: { 備註: '請同事' } }])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.custom_data]), [['拿鐵', 70, { 'f-note': '請同事' }]])
  const prompt = mockOpenAI.requests[0].messages[0].content
  assert.ok(prompt.includes('[使用者自訂欄位]'))
  // 決策 B：隱藏欄位（支付方式 is_visible=false）照常注入萃取
  assert.ok(prompt.includes('支付方式（單選，常用選項：現金、刷卡、Line Pay）'))
})

test('記帳解析：多筆各自萃取；AI 把欄位值混進品項名稱時清掉；選項外的值原文有寫就保留', async () => {
  const r = await parse('午餐150刷卡 晚餐200現金 宵夜80悠遊卡', [
    { name: '午餐刷卡', amount_expr: '150', category: '餐飲', custom: { 支付方式: '刷卡' } },
    { name: '晚餐', amount_expr: '200', category: '餐飲', custom: { 支付方式: '現金' } },
    { name: '宵夜', amount_expr: '80', category: '餐飲', custom: { 支付方式: '悠遊卡' } },
  ])
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.custom_data]), [
    ['午餐', 150, { 'f-pay': '刷卡' }],
    ['晚餐', 200, { 'f-pay': '現金' }],
    ['宵夜', 80, { 'f-pay': '悠遊卡' }],
  ])
})

test('記帳解析：訪客由前端帶入欄位定義；沒有欄位時 prompt 不含欄位段落', async () => {
  const g = await parse('午餐 150 刷卡', [{ name: '午餐', amount_expr: '150', category: '餐飲', custom: { 支付方式: '刷卡' } }], { guest: true })
  assert.deepEqual(g.expenses[0].custom_data, { 'f-pay': '刷卡' })
  const none = await parse('午餐 150', [{ name: '午餐', amount_expr: '150', category: '餐飲' }], { fields: [] })
  assert.deepEqual(none.expenses[0].custom_data, {})
  assert.ok(!mockOpenAI.requests[0].messages[0].content.includes('[使用者自訂欄位]'))
})

test('決策 C：只保留現存欄位的值（刪除欄位的舊值忽略）', () => {
  assert.deepEqual(liveCustomData({ 'f-note': '請同事', 'f-deleted': 'x', 'f-pay': '' }, FIELDS), { 'f-note': '請同事' })
  assert.deepEqual(liveCustomData(null, FIELDS), {})
})

test('單選簡稱對齊：街口↔街口支付、信用卡↔刷卡、LinePay↔Line Pay；對不到不硬塞', () => {
  const O = F_PAY2.options
  assert.equal(matchOption('街口', O), '街口支付')
  assert.equal(matchOption('信用卡', O), '刷卡')
  assert.equal(matchOption('LinePay', O), 'Line Pay')
  assert.equal(matchOption('line pay', O), 'Line Pay')
  assert.equal(matchOption('悠遊卡', O), null)
  assert.equal(matchOption('卡', O), null)
  assert.deepEqual(extractCustomData({ 支付方式: '街口' }, '沙士街口49', [F_PAY2]), { 'f-pay': '街口支付' })
})

test('品項頭尾連寫選項：「沙士街口」「街口沙士」→ 沙士；剝離後不足 2 字或在中間不拆', () => {
  const O = F_PAY2.options
  assert.deepEqual(findOptionAtEdge('沙士街口', O), { option: '街口支付', rest: '沙士' })
  assert.deepEqual(findOptionAtEdge('街口沙士', O), { option: '街口支付', rest: '沙士' })
  assert.deepEqual(findOptionAtEdge('可樂 LinePay', O), { option: 'Line Pay', rest: '可樂' })
  assert.equal(findOptionAtEdge('現金卡', O), null)
  assert.equal(findOptionAtEdge('街口', O), null)
  assert.deepEqual(fillOptionsFromName('可樂街口', {}, [F_PAY2]), { name: '可樂', custom_data: { 'f-pay': '街口支付' } })
  // AI 已填值（存的是「街口支付」）但品項寫「沙士街口」：剝離時也要認得簡稱
  assert.equal(stripFieldText('沙士街口', { 'f-pay': '街口支付' }, [F_PAY2]), '沙士')
  assert.equal(stripFieldText('午餐信用卡', { 'f-pay': '刷卡' }, [F_PAY2]), '午餐')
})

test('修正記憶名稱正規化：舊紀錄「沙士街口 → 飲料」可命中「沙士」', () => {
  assert.deepEqual(normalizeMemoryNames([{ name: '沙士街口', category: '飲料' }, { name: '拿鐵', category: '飲料' }], [F_PAY2]),
    [{ name: '沙士', category: '飲料' }, { name: '拿鐵', category: '飲料' }])
})

test('記帳解析：「沙士街口49」AI 沒填欄位 → 程式補「街口支付」、品項清成「沙士」、套用修正記憶', async () => {
  const r = await parse('沙士街口49', [{ name: '沙士街口', amount_expr: '49', category: '其他' }], { fields: [F_PAY2], expenses: [memoryRow('沙士街口', '飲料')] })
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.category, e.custom_data]), [['沙士', 49, '飲料', { 'f-pay': '街口支付' }]])
  assert.ok(mockOpenAI.requests[0].messages[0].content.includes('「沙士」 → 飲料'), 'prompt 的修正範例也用清洗後的名稱')
})

test('記帳解析：修正過「沙士 → 飲料」後再輸入「沙士 49」→ Exact Match 套用，不信任 AI 的「其他」', async () => {
  const r = await parse('沙士 49', [{ name: '沙士', amount_expr: '49', category: '其他' }], { expenses: [memoryRow('沙士', '飲料')] })
  assert.deepEqual(r.expenses.map(e => [e.item, e.category]), [['沙士', '飲料']])
})

test('GPT 失敗（額度用完 429）→ 不報錯，改用確定性解析：修正記憶、選項剝離、關鍵字分類照常', async () => {
  const r = await parse('沙士街口49 可樂街口49 雜物30', mockOpenAI.error(429, 'insufficient_quota'), { fields: [F_PAY2], expenses: [memoryRow('沙士街口', '點心')] })
  assert.equal(r.degraded, true)
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.category, e.custom_data]), [
    ['沙士', 49, '點心', { 'f-pay': '街口支付' }], // 修正記憶優先於關鍵字
    ['可樂', 49, '飲料', { 'f-pay': '街口支付' }], // 關鍵字分類
    ['雜物', 30, '其他', {}],
  ])
  const ok = await parse('沙士 49', [{ name: '沙士', amount_expr: '49', category: '飲料' }])
  assert.equal(ok.degraded, undefined, '正常回應不帶 degraded')
})

test('關鍵字分類：自建類別名稱優先，對不到為其他', () => {
  assert.equal(guessCategoryByKeyword('沙士', ['飲料', '其他']), '飲料')
  assert.equal(guessCategoryByKeyword('貓咪看診', ['飲料', '寵物', '其他']), '其他')
  assert.equal(guessCategoryByKeyword('寵物飼料', ['飲料', '寵物', '其他']), '寵物')
})

test('IME 組字中的 Enter 不送出', () => {
  assert.equal(isComposingEnter({ isComposing: true, keyCode: 13 }), true)
  assert.equal(isComposingEnter({ isComposing: false, keyCode: 229 }), true)
  assert.equal(isComposingEnter({ isComposing: false, keyCode: 13 }), false)
})

test('首頁輪播提示：依現存欄位動態組裝，欄位滿 3 個不再引導新增', () => {
  const base = ['輸入消費，例如：午餐 50', '試試累計：菜市場 50+85+24+100', '試試多筆：咖啡 100 早餐 35 飲料 45', '試試補記：昨天晚餐吃火鍋 680', '試試固定支出：每月 5 號 Netflix 390']
  assert.deepEqual(buildInputHints('record', []), [...base, '想多記一項？試試「幫我加一個消費地點欄位」'])
  assert.deepEqual(buildInputHints('query', []), ['問問看：這個月花了多少？', '試試：上週餐飲的總花費'])

  const pay = { id: 'f-pay', name: '支付方式', field_type: 'select', options: ['街口支付', '現金'], is_visible: false, sort_order: 0 }
  const place = { id: 'f-place', name: '消費地點', field_type: 'text', options: [], is_visible: true, sort_order: 1 }
  const note = { id: 'f-note', name: '備註', field_type: 'text', options: [], is_visible: true, sort_order: 2 }
  const two = buildInputHints('record', [pay, place])
  assert.deepEqual(two.slice(5), ['試試：沙士 49 街口支付', '試試：咖啡 85 便利商店', '想多記一項？試試「幫我加一個備註欄位」'], '引導句要建議使用者還沒有的欄位；隱藏欄位照樣示範（決策 B）')
  const full = buildInputHints('record', [pay, place, note])
  assert.equal(full.length, 8)
  assert.ok(!full.some(h => h.startsWith('想多記一項')), '已達 3 個上限不顯示引導句')
  assert.equal(full[7], '試試：午餐 150 客戶聚餐')
  assert.equal(buildInputHints('query', [place, pay]).at(-1), '試試：這個月用街口支付花了多少？')
  assert.equal(buildInputHints('record', [{ ...place, id: 'f-x', name: '同行者' }])[5], '試試：午餐 150 客戶聚餐')
})

test('單選自由值護欄：是其他單選欄位的選項、等於品項、純數字時丟棄', () => {
  const pay = { ...F_PAY, options: ['現金', '街口支付'] }
  const place = { id: 'f-place', user_id: USER, name: '消費地點', field_type: 'select', options: ['momo', '蝦皮', '菜市場'], is_visible: true, sort_order: 2 }
  const fields = [pay, place]
  assert.deepEqual(extractCustomData({ 支付方式: '街口', 消費地點: '全家' }, '咖啡50街口全家', fields, '咖啡'), { 'f-pay': '街口支付', 'f-place': '全家' })
  assert.deepEqual(extractCustomData({ 消費地點: '街口' }, '咖啡50街口全家', fields, '咖啡'), {}, '「街口」是支付方式的選項，不可當地點')
  assert.deepEqual(extractCustomData({ 消費地點: '咖啡' }, '咖啡50街口全家', fields, '咖啡'), {}, '品項本身不是地點')
  assert.deepEqual(extractCustomData({ 消費地點: '50' }, '咖啡50街口全家', fields, '咖啡'), {}, '金額不是地點')
  assert.deepEqual(extractCustomData({ 消費地點: '蝦皮購物' }, '在蝦皮購物買手機殼', fields, '手機殼'), { 'f-place': '蝦皮購物' }, '原文寫法保留')
  assert.deepEqual(extractCustomData({ 消費地點: 'MOMO' }, '在MOMO買', fields), { 'f-place': 'momo' }, '命中選項時存選項原文')
})

test('記帳解析：「咖啡50街口全家」→ 咖啡｜支付方式 街口支付｜消費地點 全家（地點選項沒有全家）', async () => {
  const pay = { ...F_PAY, options: ['現金', '街口支付'], is_visible: true }
  const place = { id: 'f-place', user_id: USER, name: '消費地點', field_type: 'select', options: ['momo', '蝦皮', '菜市場'], is_visible: true, sort_order: 2 }
  const r = await parse('咖啡50街口全家', [{ name: '咖啡街口全家', amount_expr: '50', category: '飲料', custom: { 支付方式: '街口', 消費地點: '全家' } }], { fields: [pay, place] })
  assert.deepEqual(r.expenses.map(e => [e.item, e.amount, e.custom_data]), [['咖啡', 50, { 'f-pay': '街口支付', 'f-place': '全家' }]])
  assert.equal(['飲料', ...listFieldValues(r.expenses[0].custom_data, [pay, place])].join(' · '), '飲料 · 街口支付 · 全家')
})

let fail = 0
for (const t of tests) {
  try { await t.fn(); console.log(`✅ ${t.name}`) }
  catch (e) { fail++; console.log(`❌ ${t.name}\n   ${e.message}`) }
}
console.log(`\n${tests.length - fail}/${tests.length} 通過`)
process.exitCode = fail ? 1 : 0
