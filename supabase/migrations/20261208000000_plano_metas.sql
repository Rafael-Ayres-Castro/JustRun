-- Etapa 7: metas de evolução além do tempo de prova e do volume semanal.
--
-- Tipos de meta (goals.kind):
--   race_time        tempo numa distância (race_distance_m + target_time_s)
--   weekly_distance  km por semana (weekly_km), pela média das últimas 4 semanas
--   pace             ritmo médio dos treinos, sem intervalados (target_pace_s, s/km)
--   long_run         correr uma distância numa corrida só (race_distance_m)
--
-- achieved_at: quando a meta foi batida pela primeira vez (o backend grava ao calcular o progresso).

alter table public.goals drop constraint goals_kind_check;
alter table public.goals add constraint goals_kind_check
  check (kind in ('race_time', 'weekly_distance', 'pace', 'long_run'));

alter table public.goals add column target_pace_s double precision check (target_pace_s > 0);
alter table public.goals add column achieved_at timestamptz;
