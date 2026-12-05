-- Etapa 4: uma conta Garmin pertence a um só usuário do app.
-- O webhook do Garmin (POST /webhooks/garmin) identifica o dono dos dados por garmin_user_id;
-- com dois usuários ligados à mesma conta, ele não saberia para quem gravar.
create unique index garmin_connections_garmin_user_key
  on public.garmin_connections (garmin_user_id)
  where garmin_user_id is not null;
