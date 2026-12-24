-- =====================================================================
-- TripSpend Supabase Schema (isolated ts_* tables + trip-bills bucket)
-- Safe to run alongside ProgressShelf and Money Flow tables.
-- =====================================================================

-- 1. Trips table
create table if not exists public.ts_trips (
  id text primary key,
  trip_code text not null unique,
  name text not null,
  start_date text default '',
  end_date text default '',
  budget numeric default 0,
  stops jsonb not null default '[]'::jsonb,
  categories jsonb not null default '[]'::jsonb,
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false
);

-- 2. Expenses table
create table if not exists public.ts_expenses (
  id text primary key,
  trip_id text not null,
  trip_code text not null,
  amount numeric not null,
  category_id text not null,
  category_name text not null,
  category_icon text not null,
  payment_mode text not null default 'UPI',
  stop text default '',
  note text default '',
  date text not null,
  time text not null,
  timestamp bigint not null,
  has_photo boolean not null default false,
  photo_path text,
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false
);

create index if not exists idx_ts_expenses_trip_code on public.ts_expenses(trip_code);
create index if not exists idx_ts_expenses_updated_at on public.ts_expenses(updated_at);

-- 3. Enable Row Level Security (no-login Trip Code sync)
-- NOTE: Anyone with a trip_code can read/write that trip's rows.
-- When you later add family logins, tighten these policies with auth.uid().
alter table public.ts_trips enable row level security;
alter table public.ts_expenses enable row level security;

grant select, insert, update, delete on public.ts_trips to anon, authenticated;
grant select, insert, update, delete on public.ts_expenses to anon, authenticated;

drop policy if exists "ts_trips_all" on public.ts_trips;
create policy "ts_trips_all" on public.ts_trips
  for all to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "ts_expenses_all" on public.ts_expenses;
create policy "ts_expenses_all" on public.ts_expenses
  for all to anon, authenticated
  using (true)
  with check (true);

-- 4. Storage bucket for compressed bill photos
insert into storage.buckets (id, name, public)
values ('trip-bills', 'trip-bills', true)
on conflict (id) do nothing;

drop policy if exists "trip_bills_select" on storage.objects;
create policy "trip_bills_select" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'trip-bills');

drop policy if exists "trip_bills_insert" on storage.objects;
create policy "trip_bills_insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'trip-bills');

drop policy if exists "trip_bills_update" on storage.objects;
create policy "trip_bills_update" on storage.objects
  for update to anon, authenticated
  using (bucket_id = 'trip-bills');
