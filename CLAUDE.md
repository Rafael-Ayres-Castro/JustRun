# JustRun

## Git: commit e push automáticos

Depois de concluir qualquer alteração em arquivos deste projeto, faça o commit e o push para `origin` sem pedir confirmação.

1. Rode `git status` e `git diff` para revisar o que mudou.
2. Adicione os arquivos pelo nome (não use `git add -A` nem `git add .`).
3. Faça o commit na branch atual, inclusive na `main`, com uma mensagem curta em português que descreva a mudança.
4. Rode `git push` e informe o hash do commit.

### Autoria

- Os commits usam somente o autor já configurado no git do usuário.
- Nunca adicione `Co-Authored-By`, "Generated with Claude Code" ou qualquer outra menção ao Claude em mensagens de commit ou em pull requests.
- Não altere `user.name` nem `user.email`.

### Quando parar e perguntar

O repositório é público. Não faça commit nem push, e avise o usuário, se:

- houver API key, token, senha ou outro segredo nos arquivos a enviar;
- houver dados pessoais, como trajetos GPS (`trajetos/`, `*.gpx`, `*.fit`, `*.tcx`), o banco local (`*.db`, `backend/data/`) ou dados de saúde;
- o push for rejeitado ou houver conflito. Nunca use `--force`.

## O projeto

App pessoal de corrida para iPhone, como PWA.

- **Frontend:** HTML, CSS e JS puros (sem framework), mobile-first.
- **Backend:** Python + FastAPI.
- **Dados e login:** Supabase online; SQLite local para testes no terminal.
- **Mapas:** Leaflet com tiles do OpenStreetMap.
- **Gráficos:** SVG próprio.
- **Idioma:** textos da interface em pt-BR.

Trabalhe por etapas. Ao fim de cada uma:
- mostre o resultado ao usuário e peça confirmação antes de seguir;
- atualize a seção "Andamento" abaixo e o checklist do README.

## Design (seguir à risca)

- As 7 telas de referência estão em `design/`: Main (Hoje), Corrida, Treino, Registrar, Historico, Evolucao, Garmin. Todas com 390px de largura.
- Ignore a sintaxe interna (`<x-dc>`, `{{ }}`, `sc-for`, `sc-if`, `sc-camel-*`). O bloco `<script type="text/x-dc">` no fim de cada arquivo tem o estado e os dados mock da tela.
- **Tokens** (já em `frontend/css/app.css`):
  - Fundo `#F5F8FE`; cards brancos com borda `#E6ECF7` e raio 20px.
  - Primário `#2563EB`; texto `#1A2233`; texto secundário `#5B6475`.
- **Curvas:**
  - ease-out `cubic-bezier(0.23,1,0.32,1)`
  - ease-in-out `cubic-bezier(0.77,0,0.175,1)`
  - drawer `cubic-bezier(0.32,0.72,0,1)`
- **Animações do design:**
  - `.press` escala para 0.97 ao tocar;
  - `.rise` (entrada com stagger de 40ms);
  - `.bar` cresce com scaleY;
  - `.route` desenha com stroke-dashoffset;
  - `.fill` usa scaleX;
  - `.split` nas parciais;
  - `.dot` (pop) no calendário;
  - folha que sobe ao finalizar a corrida;
  - segurar 1,5 s para finalizar, com clip-path linear.
- Respeitar `prefers-reduced-motion`, `prefers-reduced-transparency` e `prefers-contrast`.
- **Acessibilidade:** botões de verdade, `aria-label` em botões só com ícone, alvos de toque com pelo menos 44px.
- Inputs com 16px de fonte (evita o zoom do iOS) e safe areas com `env(safe-area-inset-*)`.

## Decisões já tomadas

1. **Banco em dois modos** (`JUSTRUN_MODE` no `.env`):
   - `local` (padrão): SQLite em `backend/data/justrun.db`, que o git ignora. Não há login; usa o usuário fixo `00000000-0000-4000-8000-000000000001`.
   - `supabase`: Postgres via transaction pooler. Cada requisição roda `set local role authenticated` com `request.jwt.claims` do JWT, então o RLS vale também pelo backend.
   - O modo local recusa uma URL de Postgres.
2. **Esquema:**
   - A fonte de verdade é `supabase/migrations/`.
   - `backend/app/db/schema.py` (SQLAlchemy Core) espelha as colunas para o SQLite.
   - `tests/test_schema_parity.py` falha se os dois divergirem. Toda migration nova precisa ser espelhada no `schema.py`.
3. **Tabelas:**
   - `profiles`, `shoes`, `runs`, `run_splits`, `run_notes`, `goals`, `planned_workouts`, `garmin_connections`, `health_metrics`.
   - O km acumulado do tênis não é coluna: é `initial_km` + soma das corridas anotadas com ele.
   - `runs`: `unique(user_id, garmin_activity_id)`; `run_type` em regenerativo, leve, longao, tempo, intervalado, prova; `source` em manual, gps, garmin.
   - Todas as consultas no backend filtram por `user_id` explicitamente, porque o SQLite não tem RLS.
4. **Login:**
   - Código OTP de 6 dígitos digitado no app, além do magic link. No iPhone, o PWA instalado tem armazenamento separado do Safari.
   - O supabase-js é carregado do CDN jsdelivr e só no modo supabase.
   - O backend valida o JWT por HS256 (`SUPABASE_JWT_SECRET`) ou, sem ele, por JWKS.
5. **Garmin:**
   - Usar `fitdecode` (não `fitparse`). GPX via gpxpy; TCX via XML.
   - Além do upload de arquivos, usar a "Personal API" da Garmin, que já funciona no `getGarminData.py`.
     - Endpoints a partir de `https://personal.connectapi.garmin.com`:
       - troca de chave por token: POST `/personalapitoken-service/personal-api/personal-api-key/token` com o header `Authorization: ApiKey <chave>`. A resposta é o token em texto puro.
       - lista de atividades: `/activitylist-service/activities/search/activities`
       - resumo diário: `/usersummary-service/usersummary/daily`
       - FIT da atividade: `/download-service/files/activity/{id}`. Devolve um ZIP e exige `Accept: */*`.
     - A chave fica em `GARMIN_API_KEY` no `.env`. Nunca commitar o valor.
   - Tokens e chaves gravados no banco são criptografados com Fernet (`TOKEN_ENCRYPTION_KEY`).
6. **Fonte:** a Plus Jakarta Sans é servida localmente (`frontend/fonts/`, variável de 200 a 800, com `OFL.txt`).

## Andamento

### Etapa 1: CONCLUÍDA (commit eeef7f9)

- **Backend** em `backend/app`:
  - `config.py`: pydantic-settings lendo o `.env` da raiz e validando o modo.
  - `db/schema.py` e `db/engine.py` (`user_transaction`).
  - `auth.py` (`get_current_user`) e `deps.py` (`get_conn`).
  - `repo/profiles.py`.
  - `routers/system.py`, com `/api/health`, `/api/config` e `/api/me`.
  - `main.py`: a API serve `frontend/` quando `SERVE_FRONTEND=true`.
  - `cli.py`: `python -m app.cli status|reset`.
- **Testes:** 15 testes `pytest` (paridade de esquema, RLS presente em todas as tabelas, autenticação nos dois modos). Rodar com `cd backend && ../.venv/bin/pytest`.
- **Frontend:**
  - `index.html` com a tab bar do design.
  - `css/app.css` com tokens e componentes base.
  - JS:
    - `app.js` (boot e roteador por hash: `#/hoje`, `#/treinos`, `#/corrida`, `#/evolucao`, `#/garmin`);
    - `api.js`, `auth.js`, `config.js` (`API_BASE`);
    - `icons.js`, `util.js` (`esc`, `dataLonga`, `saudacao`);
    - `views/login.js` (e-mail e depois código);
    - `views/tabs.js` (as abas ainda são placeholders).
- **Também entraram:** README com as instruções de execução, Supabase e deploy; `.env.example` completo.
- **Supabase:** o projeto ainda NÃO foi criado. A migration só teve a sintaxe validada (pglast); o RLS nunca rodou num Postgres real.
- **Para rodar:** `.venv/bin/uvicorn app.main:app --app-dir backend --reload` e abrir http://127.0.0.1:8000.

### Etapa 2: CONCLUÍDA

- **As 7 telas** em `frontend/js/views/`, uma por arquivo: `hoje`, `treinos`, `treino` (`#/treino/:id`), `anotar` (`#/anotar/:id` e `#/anotar/novo` para treino manual), `corrida`, `evolucao`, `garmin`. Pedaços comuns em `partes.js`. O `tabs.js` da etapa 1 saiu.
- **Roteador** (`app.js`): rotas com parâmetro; cada view pode devolver uma função de limpeza (mapas, timers). Pilha própria de navegação: `ctx.voltar(destino)` volta no histórico ou, se a tela foi aberta direto, vai ao destino sem sair do app; `ctx.trocar(hash)` substitui a entrada atual.
- **Dados mock** em `js/mock.js`:
  - datas relativas a hoje e nomes de colunas do banco;
  - cada função devolve o payload da tela (`hoje()`, `treinos()`, `treino(id)`, `evolucao(periodo)`, `garmin()`…);
  - na etapa 3 as views trocam essas chamadas por `api()`, e os cálculos provisórios (totais, parciais, zonas, comparação) vão para o backend.
- **Trajetos mock** em `js/mock-rotas.js`: polylines codificadas (Lagoa, Aterro, Aterro → Leme, Ipanema), geradas pelo roteador a pé do OSM. São fictícias, não são GPS do usuário. Decodificação e miniaturas SVG em `js/polyline.js`.
- **Mapas:** Leaflet 1.9.4 servido localmente em `frontend/vendor/leaflet/` (com `LICENSE`), helpers em `js/mapa.js`. O traço é animado por WAAPI em `js/anim.js` (`getTotalLength`, não `pathLength`, por causa do Safari).
- **Componentes** em `js/ui.js`: toast (região `aria-live`), controle segmentado com polegar deslizante e setas do teclado, interruptor e folha (bottom sheet) com o fundo `inert`.
- **CSS:** `css/telas.css`. O `.rise` usa `--i` para o stagger e `fill-mode: backwards`: com `both`, o transform final anulava o `scale(0.97)` do `.press`.
- **Decisões tomadas na etapa:**
  - A corrida ao vivo abre no meio do longão do design e avança sozinha. O bpm mostra "—", e a folha diz "salvo no seu histórico", não "enviado ao Garmin".
  - "Enviar treino ao relógio" mostra um toast de indisponível.
  - O esforço (1 a 10) é um `role="slider"` inteiro: tocar ou arrastar escolhe, e as setas do teclado ajustam.
  - O "Sair" do modo supabase fica no pé da tela Garmin.
- **Para a etapa 3:** as views assíncronas não checam se a rota mudou antes de escrever no `#view`. Com o mock isso é instantâneo; com a API real, é preciso tratar.

### Próximas etapas

- **Etapa 3: API real.**
  - CRUD de runs, notes, shoes, goals e planned_workouts.
  - Endpoints agregados por tela.
  - Cálculos no backend, em funções puras testadas com pytest: ritmo, parciais por km, totais semanais e de 30 dias, recordes (melhor trecho contínuo), previsão de prova (Riegel), zonas de FC e comparação com o treino parecido anterior.
  - Seed com dados fictícios (comando na CLI).
  - Corrida ao vivo:
    - `watchPosition`, descartando pontos de baixa precisão;
    - Wake Lock para manter a tela acesa;
    - estado salvo em `localStorage`;
    - salvar com `source=gps` e encaminhar para Anotar.
  - Percurso guardado como polyline codificada.
- **Etapa 4: Garmin.**
  - `backend/integrations/garmin.py` com uma interface comum e três fontes:
    - `FileImportSource`: upload de FIT, GPX e TCX, sem duplicar pelo id da atividade.
    - `PersonalApiSource`: sincronização com a chave pessoal; também traz VO₂máx, sono e HRV para `health_metrics`.
    - `OAuthSource`: em modo mock, com o webhook `POST /webhooks/garmin` e as variáveis de ambiente prontas.
  - Enviar treino ao relógio fica como TODO.
- **Etapa 5: PWA offline.**
  - `manifest.json`, ícones e `apple-touch-icon`.
  - Service worker com cache do app shell, do supabase-js e dos tiles.
  - `display: standalone`.
  - Completar o README de deploy (frontend estático; backend no Render ou Fly).

## Cuidados no ambiente

- Use o venv `.venv` da raiz (Python 3.14). Este WSL não tem Docker nem a CLI do Supabase; use `npx supabase`.
- A porta 8765 já está ocupada por um processo do usuário: não mexer, testar em 8777.
- Não use `pkill -f` com um padrão que apareça na própria linha de comando: ele derruba o shell. Mate pelo PID (`ss -ltnp`).
- Para screenshots, use o Chromium headless do cache: `~/.cache/ms-playwright/chromium_headless_shell-1248/*/chrome-headless-shell`, com `executable_path` e o device "iPhone 14". O WebKit do cache não bate com a versão do playwright do pip.
- **Limite do iOS:** um PWA perde o GPS com a tela travada. Os bpm ao vivo aparecem como "—", porque o celular não mede FC; o treino oficial deve vir pelo Garmin.
