-- Etapa 10: só quatro tipos de treino.
--
--   recovery    rodagem leve e regenerativo (antes: regenerativo, leve)
--   longao      longão
--   velocidade  tiros e intervalados (antes: intervalado; o teste de 5K do plano também)
--   tempo       tempo run (antes: tempo; provas e os testes de 10K e 15K do plano também)
--
-- O tipo "prova" marcava os testes do plano de prova. Agora quem marca é test_key:
-- a chave do teste em training_plans.tests ("5k", "10k", "15k") ou "prova" (a própria prova).

alter table public.runs drop constraint runs_run_type_check;
alter table public.planned_workouts drop constraint planned_workouts_run_type_check;

alter table public.planned_workouts add column test_key text;

update public.planned_workouts pw
set test_key = coalesce(
  (select t.key from public.training_plans tp, jsonb_each(tp.tests) t
    where tp.id = pw.plan_id and (t.value->>'semana')::int = pw.plan_week
    limit 1),
  (select 'prova' from public.training_plans tp
    where tp.id = pw.plan_id and pw.plan_week = jsonb_array_length(tp.weeks)))
where pw.run_type = 'prova' and pw.plan_id is not null;

update public.runs set run_type = case run_type
  when 'regenerativo' then 'recovery'
  when 'leve' then 'recovery'
  when 'intervalado' then 'velocidade'
  when 'prova' then 'tempo'
  else run_type end;

update public.planned_workouts set run_type = case
  when run_type in ('regenerativo', 'leve') then 'recovery'
  when run_type = 'intervalado' then 'velocidade'
  when run_type = 'prova' and pace_kind = 'maximo' then 'velocidade'
  when run_type = 'prova' then 'tempo'
  else run_type end;

alter table public.runs alter column run_type set default 'recovery';
alter table public.planned_workouts alter column run_type set default 'recovery';

alter table public.runs add constraint runs_run_type_check
  check (run_type in ('recovery', 'longao', 'velocidade', 'tempo'));
alter table public.planned_workouts add constraint planned_workouts_run_type_check
  check (run_type in ('recovery', 'longao', 'velocidade', 'tempo'));
