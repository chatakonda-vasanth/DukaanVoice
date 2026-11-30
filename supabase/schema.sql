-- Optional Supabase sync for Dukaan Voice.
--
-- 1. Supabase dashboard → Authentication → Sign In / Providers → enable
--    "Anonymous sign-ins" (each shopkeeper device gets its own auth.uid()).
-- 2. Run this file in the SQL editor.
-- 3. Put the project URL and anon key in the app's .env:
--      VITE_SUPABASE_URL="https://xxxx.supabase.co"
--      VITE_SUPABASE_ANON_KEY="eyJhbGciOi..."
--    The anon key is public; the policies below are what protect the data.
--
-- Every row is owned by a user_id that defaults to auth.uid(), so the client
-- never has to send it and cannot send someone else's. Reads and writes are
-- both restricted to the signed-in user: one device can never see another
-- shop's ledger.

create table if not exists public.customers (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  name text not null check (char_length(name) between 1 and 60),
  phone text not null default '' check (char_length(phone) <= 20),
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.transactions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  customer_id text not null,
  items jsonb not null default '[]'::jsonb,
  amount integer not null check (amount >= 0),
  type text not null check (type in ('credit', 'cash', 'upi', 'payment')),
  occurred_at bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, customer_id) references public.customers (user_id, id) on delete cascade
);

create index if not exists customers_user_idx on public.customers (user_id);
create index if not exists transactions_user_idx on public.transactions (user_id, occurred_at desc);

alter table public.customers enable row level security;
alter table public.customers force row level security;
alter table public.transactions enable row level security;
alter table public.transactions force row level security;

-- The anon role gets table privileges but every row is still filtered by RLS.
grant select, insert, update, delete on public.customers to authenticated;
grant select, insert, update, delete on public.transactions to authenticated;

drop policy if exists "own customers" on public.customers;
create policy "own customers" on public.customers
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "own transactions" on public.transactions;
create policy "own transactions" on public.transactions
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
