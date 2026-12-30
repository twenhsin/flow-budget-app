import { isNoteField, MAX_CUSTOM_FIELDS, type CustomField } from './customFields'
import type { HomeTab } from '../types'

/**
 * 首頁輸入框的輪播提示（pages/index.vue）
 * 固定句示範記帳與查帳能力，再依使用者現存的自訂欄位動態補句；欄位增刪後由呼叫端重新組裝。
 */

const RECORD_BASE = [
  '輸入消費，例如：午餐 50',
  '試試累計：菜市場 50+85+24+100',
  '試試多筆：咖啡 100 早餐 35 飲料 45',
  '試試補記：昨天晚餐吃火鍋 680',
]

const QUERY_BASE = [
  '問問看：這個月花了多少？',
  '試試：上週餐飲的總花費',
]

const LOCATION_NAME_RE = /地點|店家|店名|地方|通路|商店|門市/

// 能力引導句建議的欄位名稱：挑使用者還沒有的
const SUGGESTED_FIELDS = ['消費地點', '支付方式', '備註']

/** 單一自訂欄位的記帳示範句 */
function fieldRecordHint(f: CustomField): string {
  if (f.field_type === 'select') return f.options.length ? `試試：沙士 49 ${f.options[0]}` : ''
  if (LOCATION_NAME_RE.test(f.name)) return '試試：咖啡 85 便利商店'
  if (isNoteField(f)) return `試試：拿鐵 70 ${f.name}請同事`
  return `試試在消費後補上${f.name}`
}

export function buildInputHints(tab: HomeTab, fields: CustomField[]): string[] {
  if (tab === 'query') {
    const select = fields.find(f => f.field_type === 'select' && f.options.length)
    return select ? [...QUERY_BASE, `試試：這個月用${select.options[0]}花了多少？`] : [...QUERY_BASE]
  }
  const hints = [...RECORD_BASE, ...fields.map(fieldRecordHint).filter(Boolean)]
  if (fields.length < MAX_CUSTOM_FIELDS) {
    const name = SUGGESTED_FIELDS.find(n => !fields.some(f => f.name === n))
    if (name) hints.push(`想多記一項？試試「幫我加一個${name}欄位」`)
  }
  return hints
}
