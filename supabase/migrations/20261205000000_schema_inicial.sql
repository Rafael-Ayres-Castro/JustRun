-- JustRun: esquema inicial
-- Fonte de verdade das tabelas. O modo local (SQLite) espelha estas colunas em
-- backend/app/db/schema.py, e o teste tests/test_schema_parity.py garante que os dois não divergem.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- profiles: 1 linha por usuário do Supabase Auth
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  birth_year integer check (birth_year between 1900 and 2100),
  max_hr integer check (max_hr between 100 and 240),
  resting_hr integer check (resting_hr between 25 and 120),
  weekly_goal_km double precision check (weekly_goal_km >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- shoes: km acumulado = initial_km + soma das corridas anotadas com o tênis
-- ---------------------------------------------------------------------------
create table public.shoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  initial_km double precision not null default 0 check (initial_km >= 0),
  limit_km double precision not null default 700 check (limit_km > 0),
  retired boolean not null default false,
  created_at timestamptz not null default now()
);
create index shoes_user_idx on public.shoes (user_id);

-- ---------------------------------------------------------------------------
-- runs
-- ---------------------------------------------------------------------------
create table public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null,
  title text,
  run_type text not null default 'leve'
    check (run_type in ('regenerativo', 'leve', 'longao', 'tempo', 'intervalado', 'prova')),
  distance_m double precision not null check (distance_m >= 0),
  duration_s integer not null check (duration_s >= 0),
  elapsed_s integer check (elapsed_s >= 0),
  avg_pace_s_per_km double precision check (avg_pace_s_per_km > 0),
  avg_hr integer check (avg_hr between 20 and 250),
  max_hr integer check (max_hr between 20 and 250),
  avg_cadence integer check (avg_cadence between 0 and 300),
  elevation_gain_m double precision,
  calories integer check (calories >= 0),
  route_polyline text,
  hr_zone_seconds jsonb,
  source text not null default 'manual' check (source in ('manual', 'gps', 'garmin')),
  garmin_activity_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, garmin_activity_id)
);
create index runs_user_started_idx on public.runs (user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- run_splits: parciais por km (a última pode ser fracionada)
-- ---------------------------------------------------------------------------
create table public.run_splits (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  split_index integer not null check (split_index >= 1),
  distance_m double precision not null check (distance_m > 0),
  duration_s double precision not null check (duration_s > 0),
  avg_hr integer,
  elevation_change_m double precision,
  unique (run_id, split_index)
);
create index run_splits_user_idx on public.run_splits (user_id);

-- ---------------------------------------------------------------------------
-- run_notes: 1 anotação por corrida
-- ---------------------------------------------------------------------------
create table public.run_notes (
  run_id uuid primary key references public.runs (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  effort integer check (effort between 1 and 10),
  feel_tags jsonb not null default '[]'::jsonb,
  sleep_hours double precision check (sleep_hours between 0 and 24),
  weight_kg double precision check (weight_kg between 20 and 300),
  temperature_c double precision,
  notes text,
  shoe_id uuid references public.shoes (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index run_notes_user_idx on public.run_notes (user_id);
create index run_notes_shoe_idx on public.run_notes (shoe_id);

-- ---------------------------------------------------------------------------
-- goals
-- ---------------------------------------------------------------------------
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('race_time', 'weekly_distance')),
  title text,
  race_distance_m double precision check (race_distance_m > 0),
  target_time_s integer check (target_time_s > 0),
  weekly_km double precision check (weekly_km > 0),
  target_date date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index goals_user_idx on public.goals (user_id);

-- ---------------------------------------------------------------------------
-- planned_workouts
-- ---------------------------------------------------------------------------
create table public.planned_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  scheduled_for timestamptz not null,
  run_type text not null default 'leve'
    check (run_type in ('regenerativo', 'leve', 'longao', 'tempo', 'intervalado', 'prova')),
  title text not null,
  target_distance_m double precision check (target_distance_m > 0),
  target_pace_min_s double precision check (target_pace_min_s > 0),
  target_pace_max_s double precision check (target_pace_max_s > 0),
  location text,
  notes text,
  completed_run_id uuid references public.runs (id) on delete set null,
  sent_to_watch_at timestamptz,
  created_at timestamptz not null default now()
);
create index planned_workouts_user_idx on public.planned_workouts (user_id, scheduled_for);

-- ---------------------------------------------------------------------------
-- garmin_connections: tokens criptografados no backend (Fernet) antes de gravar
-- ---------------------------------------------------------------------------
create table public.garmin_connections (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  method text not null check (method in ('personal_api', 'oauth', 'file')),
  api_key_enc text,
  access_token_enc text,
  refresh_token_enc text,
  token_expires_at timestamptz,
  garmin_user_id text,
  device_name text,
  settings jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  last_sync_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- health_metrics: 1 linha por dia
-- ---------------------------------------------------------------------------
create table public.health_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day date not null,
  vo2max double precision,
  hrv_ms double precision,
  sleep_seconds integer check (sleep_seconds >= 0),
  sleep_score integer,
  resting_hr integer,
  training_status text,
  acute_load double precision,
  recovery_hours double precision,
  race_predictions jsonb,
  source text not null default 'garmin',
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);

-- ---------------------------------------------------------------------------
-- RLS: cada usuário só enxerga e altera as próprias linhas
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.shoes enable row level security;
alter table public.runs enable row level security;
alter table public.run_splits enable row level security;
alter table public.run_notes enable row level security;
alter table public.goals enable row level security;
alter table public.planned_workouts enable row level security;
alter table public.garmin_connections enable row level security;
alter table public.health_metrics enable row level security;

create policy "profiles: dono" on public.profiles
  for all to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "shoes: dono" on public.shoes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "runs: dono" on public.runs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "run_splits: dono" on public.run_splits
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
  );

create policy "run_notes: dono" on public.run_notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
    and (shoe_id is null or exists (select 1 from public.shoes s where s.id = shoe_id and s.user_id = (select auth.uid())))
  );

create policy "goals: dono" on public.goals
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "planned_workouts: dono" on public.planned_workouts
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "garmin_connections: dono" on public.garmin_connections
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "health_metrics: dono" on public.health_metrics
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Visitantes sem login não acessam nada
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------------
-- Cria o profile automaticamente no cadastro
-- ---------------------------------------------------------------------------
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
