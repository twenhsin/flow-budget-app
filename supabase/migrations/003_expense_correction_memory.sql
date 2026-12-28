-- 003：記帳類別修正記憶（Skills/product/ai-prompt-builder.md 第二節第 2 點）
-- 2026-12-26 已於 Supabase SQL Editor 執行（Success. No rows returned）
alter table expenses
  add column if not exists ai_category       text,
  add column if not exists is_user_corrected boolean not null default false,
  add column if not exists corrected_at      timestamptz;

comment on column expenses.ai_category       is 'AI 解析當下建議的類別（手動新增則為 null）';
comment on column expenses.is_user_corrected is '使用者曾手動把類別改成與 AI 建議不同';
comment on column expenses.corrected_at      is '最近一次手動修正類別的時間（修正記憶依此排序）';

-- 撈 Top 30 修正範例用
create index if not exists expenses_user_corrected_idx
  on expenses (user_id, corrected_at desc)
  where is_user_corrected;

-- 撈 90 天高頻詞彙、近期歷史用
create index if not exists expenses_user_created_idx
  on expenses (user_id, created_at desc);

-- Rollback（需要時手動執行）
-- drop index if exists expenses_user_corrected_idx;
-- drop index if exists expenses_user_created_idx;
-- alter table expenses drop column if exists corrected_at,
--   drop column if exists is_user_corrected, drop column if exists ai_category;
