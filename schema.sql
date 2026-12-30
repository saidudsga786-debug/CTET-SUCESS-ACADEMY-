-- Run this in the Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text not null default 'student' check (role in ('student','admin')),
  premium_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.question_sets (
  id uuid primary key default gen_random_uuid(),
  year integer not null,
  session text not null,
  paper text not null check (paper in ('Paper I','Paper II')),
  set_code text not null,
  duration_minutes integer not null default 150 check (duration_minutes between 1 and 300),
  access text not null default 'free' check (access in ('free','paid')),
  question_paper_url text,
  official_key_url text,
  questions jsonb not null default '[]'::jsonb,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  provider_order_id text unique not null,
  provider_payment_id text unique,
  amount_paise integer not null,
  status text not null default 'created' check (status in ('created','paid','failed')),
  created_at timestamptz not null default now()
);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  question_set_id uuid not null references public.question_sets(id),
  score integer not null,
  total integer not null,
  correct integer not null,
  incorrect integer not null,
  unanswered integer not null,
  submitted_at timestamptz not null default now()
);

create index if not exists question_sets_catalog_idx
  on public.question_sets (year desc, session, paper, published);
create index if not exists attempts_user_idx on public.attempts(user_id, submitted_at desc);

alter table public.profiles enable row level security;
alter table public.question_sets enable row level security;
alter table public.payments enable row level security;
alter table public.attempts enable row level security;

-- The app server uses the service-role key for protected operations.
-- Students can read only their own profile and attempts.
create policy "profile owner can read" on public.profiles
  for select using (auth.uid() = id);
create policy "profile owner can update name" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "student reads own attempts" on public.attempts
  for select using (auth.uid() = user_id);

-- Create a profile automatically for each new signup.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name',''));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- IMPORTANT: After signing up with your own account, promote the intended
-- adult/organization administrator manually in SQL Editor:
-- update public.profiles set role='admin' where id='AUTH_USER_UUID';
