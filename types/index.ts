export interface BudgetRecord {
  id?: string
  name: string
  amount: number
  category: string
  created_at?: string
  user_id?: string
  /** AI 解析當下建議的類別；存檔時與最終類別比對，判斷是否為使用者修正 */
  aiCategory?: string
  /** 解析當下的建議類別（AI 或降級規則）；確認頁存檔時與最終類別比對，判斷是否為使用者修正 */
  suggestedCategory?: string
  /** 自訂欄位值，key 為欄位 id（constants/customFields.ts） */
  custom_data?: Record<string, string>
  /** 消費日期 YYYY-MM-DD（確認頁與編輯面板用；存檔時換成 created_at，constants/entryDate.ts） */
  date?: string
  /** 固定支出自動入帳的月份（YYYY-MM）；有值時列表顯示 ↻ */
  recurring_month?: string | null
}

export type { CustomField, CustomFieldDraft, CustomFieldType } from '~/constants/customFields'

export type EntryMode = 'voice' | 'text' | 'camera'
export type HomeTab = 'record' | 'query'

export const CATEGORIES = ['餐飲', '飲料', '點心', '居住', '休閒', '交通', '通訊', '其他']
export type Category = string
