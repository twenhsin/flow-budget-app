-- 004：動態欄位系統（Phase 2，Skills/product/ai-prompt-builder.md 第二節第 5 點）
-- 2026-12-28 已於 Supabase SQL Editor 執行（Success. No rows returned）
create table if not exists user_custom_fields (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  name        text        not null check (char_length(btrim(name)) between 1 and 10),
  field_type  text        not null check (field_type in ('text', 'select')),
  options     jsonb       not null default '[]'::jsonb,
  is_visible  boolean     not null default true,
  sort_order  smallint    not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint user_custom_fields_options_chk check (
    jsonb_typeof(options) = 'array' and (
      case when field_type = 'select' then jsonb_array_length(options) between 1 and 10
           else jsonb_array_length(options) = 0 end))
);

-- 同一帳號欄位名稱不可重複（忽略前後空白與大小寫）
create unique index if not exists user_custom_fields_user_name_uq
  on user_custom_fields (user_id, lower(btrim(name)));

-- 每人上限 3 個（資料庫層保險，前端與 API 也會先擋）
create or replace function enforce_custom_field_limit() returns trigger
language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  if (select count(*) from user_custom_fields where user_id = new.user_id) >= 3 then
    raise exception 'custom_field_limit' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists user_custom_fields_limit on user_custom_fields;
create trigger user_custom_fields_limit
  before insert on user_custom_fields
  for each row execute function enforce_custom_field_limit();

create or replace function touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists user_custom_fields_touch on user_custom_fields;
create trigger user_custom_fields_touch
  before update on user_custom_fields
  for each row execute function touch_updated_at();

-- RLS：只能存取自己的欄位
alter table user_custom_fields enable row level security;
create policy "custom_fields_select_own" on user_custom_fields for select using (auth.uid() = user_id);
create policy "custom_fields_insert_own" on user_custom_fields for insert with check (auth.uid() = user_id);
create policy "custom_fields_update_own" on user_custom_fields for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "custom_fields_delete_own" on user_custom_fields for delete using (auth.uid() = user_id);

-- 消費紀錄擴充：key 為欄位 id，value 為字串，例如 {"<欄位uuid>": "刷卡"}
-- 刪除欄位時不清除舊值；畫面與 AI 一律依現存欄位過濾（決策 C）
alter table expenses
  add column if not exists custom_data jsonb not null default '{}'::jsonb;
alter table expenses drop constraint if exists expenses_custom_data_object_chk;
alter table expenses
  add constraint expenses_custom_data_object_chk check (jsonb_typeof(custom_data) = 'object');

comment on table  user_custom_fields   is '使用者自訂消費屬性欄位（上限 3 個；僅限消費附加屬性）';
comment on column expenses.custom_data is '自訂欄位值，key = user_custom_fields.id';

-- Rollback（需要時手動執行）
-- alter table expenses drop constraint if exists expenses_custom_data_object_chk;
-- alter table expenses drop column if exists custom_data;
-- drop table if exists user_custom_fields;
-- drop function if exists enforce_custom_field_limit(); drop function if exists touch_updated_at();
