-- 005：固定支出（週期性自動記帳，Phase 1）
-- 規則邏輯：constants/recurring.ts；自動入帳：composables/useRecurringExpenses.ts
-- 需於 Supabase SQL Editor 手動執行；未執行前前端會略過固定支出（讀取失敗視為沒有規則）
create table if not exists recurring_expenses (
  id                   uuid        primary key default gen_random_uuid(),
  user_id              uuid        not null references auth.users(id) on delete cascade,
  item                 text        not null check (char_length(btrim(item)) between 1 and 30),
  amount               integer     not null check (amount > 0),
  category             text        not null,
  day_of_month         smallint    not null check (day_of_month between 1 and 31),
  custom_data          jsonb       not null default '{}'::jsonb check (jsonb_typeof(custom_data) = 'object'),
  is_active            boolean     not null default true,
  -- 最後一次處理的月份（YYYY-MM）：已入帳，或建立／恢復時扣款日已過而略過的月份；同月不會再入帳
  last_triggered_month text        check (last_triggered_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at           timestamptz not null default now()
);

create index if not exists recurring_expenses_user_idx on recurring_expenses (user_id);

alter table recurring_expenses enable row level security;
create policy "recurring_select_own" on recurring_expenses for select using (auth.uid() = user_id);
create policy "recurring_insert_own" on recurring_expenses for insert with check (auth.uid() = user_id);
create policy "recurring_update_own" on recurring_expenses for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "recurring_delete_own" on recurring_expenses for delete using (auth.uid() = user_id);

-- 消費紀錄標記固定支出來源
-- recurring_month：入帳月份（YYYY-MM），也是列表 ↻ 標記的依據（刪除規則後仍保留）
-- recurring_id：來源規則；刪除規則時清空，過去的紀錄保留
alter table expenses
  add column if not exists recurring_id uuid references recurring_expenses(id) on delete set null,
  add column if not exists recurring_month text;

-- 防重複入帳的最後保險：同一規則同一月份只能有一筆（多裝置同時開啟也不會重複）
create unique index if not exists expenses_recurring_once
  on expenses (recurring_id, recurring_month)
  where recurring_id is not null;

comment on table  recurring_expenses           is '固定支出規則（每月固定日自動入帳）';
comment on column expenses.recurring_month     is '固定支出自動入帳的月份（YYYY-MM）；一般紀錄為 null';

-- Rollback（需要時手動執行）
-- drop index if exists expenses_recurring_once;
-- alter table expenses drop column if exists recurring_month;
-- alter table expenses drop column if exists recurring_id;
-- drop table if exists recurring_expenses;
