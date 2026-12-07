-- Etapa 8: plano de prova (ex.: meia maratona em 27 semanas).
--
-- training_plans: a configuração do plano. Os treinos dele continuam em planned_workouts
-- (plan_id), então a tela da semana, o treino do dia e o vínculo com o Garmin valem igual.
--   weeks  [{n, fase, tipo, obs}]                      uma entrada por semana
--   tests  {"5k": {semana, distancia_m, tempo_s}}      tempo_s: resultado digitado (senão vem da corrida)
--
-- planned_workouts.pace_kind: como ler o ritmo do treino
--   limite     ritmo mais rápido permitido (recovery, longão leve): mais lento é ok
--   alvo       ritmo a segurar (tempo run, pace de prova)
--   tiro       ritmo de cada tiro (intervalados)
--   maximo     teste no máximo, sem ritmo
--   ritmo_10k  ritmo de 10 km equivalente ao tempo alvo (teste de 10K)
-- pace_offset_s: segundos sobre o ritmo de prova. Mudar o tempo alvo recalcula os ritmos
-- dos treinos que ainda não aconteceram.

create table public.training_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  template text,
  race_distance_m double precision not null check (race_distance_m > 0),
  target_time_s integer not null check (target_time_s > 0),
  start_date date not null,
  race_date date not null,
  goal_id uuid references public.goals (id) on delete set null,
  weeks jsonb not null default '[]'::jsonb,
  tests jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (race_date > start_date)
);
create index training_plans_user_idx on public.training_plans (user_id, active);

alter table public.training_plans enable row level security;

create policy "training_plans: dono" on public.training_plans
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table public.planned_workouts add column plan_id uuid references public.training_plans (id) on delete cascade;
alter table public.planned_workouts add column plan_week integer check (plan_week > 0);
alter table public.planned_workouts add column pace_kind text
  check (pace_kind in ('limite', 'alvo', 'tiro', 'maximo', 'ritmo_10k'));
alter table public.planned_workouts add column pace_offset_s double precision;
create index planned_workouts_plan_idx on public.planned_workouts (plan_id);
