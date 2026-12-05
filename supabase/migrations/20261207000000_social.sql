-- Etapa 6: perfil público, seguir pessoas, curtidas, comentários e visibilidade das corridas.
--
-- O feed cruza usuários (corridas de quem você segue). Essas leituras passam pelo backend, que
-- abre uma system_transaction e confere a visibilidade em app/repo/social.py. As policies abaixo
-- valem para o acesso direto (PostgREST com a anon key): por lá ninguém lê corridas de outra
-- pessoa, e um pedido para seguir só nasce "pending".

-- ---------------------------------------------------------------------------
-- public_profiles: o que os outros veem de você
-- ---------------------------------------------------------------------------
create table public.public_profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_.]{3,24}$'),
  display_name text check (char_length(display_name) <= 60),
  bio text check (char_length(bio) <= 160),
  city text check (char_length(city) <= 60),
  default_visibility text not null default 'followers'
    check (default_visibility in ('public', 'followers', 'private')),
  approve_followers boolean not null default true,
  hide_route_ends boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- follows: quem segue quem. "pending" até o dono aceitar (se ele aprova seguidores)
-- ---------------------------------------------------------------------------
create table public.follows (
  follower_id uuid not null references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee_idx on public.follows (followee_id, status);

-- ---------------------------------------------------------------------------
-- kudos: uma curtida por pessoa em cada corrida
-- ---------------------------------------------------------------------------
create table public.kudos (
  run_id uuid not null references public.runs (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (run_id, user_id)
);
create index kudos_user_idx on public.kudos (user_id);

-- ---------------------------------------------------------------------------
-- comments
-- ---------------------------------------------------------------------------
create table public.comments (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.runs (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index comments_run_idx on public.comments (run_id, created_at);

-- Visibilidade de cada corrida; nula = a padrão do perfil público
alter table public.runs add column visibility text
  check (visibility is null or visibility in ('public', 'followers', 'private'));

-- Até quando as notificações já foram vistas (o resto aparece como novo)
alter table public.profiles add column notifications_seen_at timestamptz;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.public_profiles enable row level security;
alter table public.follows enable row level security;
alter table public.kudos enable row level security;
alter table public.comments enable row level security;

create policy "public_profiles: todos leem" on public.public_profiles
  for select to authenticated using (true);
create policy "public_profiles: dono cria" on public.public_profiles
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "public_profiles: dono altera" on public.public_profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "public_profiles: dono apaga" on public.public_profiles
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "follows: envolvidos leem" on public.follows
  for select to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));
create policy "follows: pedir para seguir" on public.follows
  for insert to authenticated
  with check (follower_id = (select auth.uid()) and status = 'pending');
create policy "follows: dono aceita" on public.follows
  for update to authenticated
  using (followee_id = (select auth.uid()))
  with check (followee_id = (select auth.uid()));
create policy "follows: envolvidos desfazem" on public.follows
  for delete to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));

create policy "kudos: quem curtiu e o dono da corrida leem" on public.kudos
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
  );
create policy "kudos: curtir" on public.kudos
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "kudos: descurtir" on public.kudos
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "comments: autor e dono da corrida leem" on public.comments
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
  );
create policy "comments: comentar" on public.comments
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "comments: autor ou dono da corrida apagam" on public.comments
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
  );
