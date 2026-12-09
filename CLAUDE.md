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
   - Social (etapa 6): `public_profiles`, `follows`, `kudos`, `comments`; `runs.visibility` e `profiles.notifications_seen_at`.
   - O km acumulado do tênis não é coluna: é `initial_km` + soma das corridas anotadas com ele.
   - `runs`: `unique(user_id, garmin_activity_id)`; `run_type` em recovery, longao, velocidade, tempo (etapa 10); `source` em manual, gps, garmin.
   - Todas as consultas no backend filtram por `user_id` explicitamente, porque o SQLite não tem RLS.
   - **GRANT explícito:** o projeto Supabase do usuário não expõe tabelas novas sozinho (`training_plans` deu "permission denied"). A migration `20261210000000_permissoes.sql` dá acesso a todas as tabelas; tabela nova precisa de `grant select, insert, update, delete on public.X to authenticated` na própria migration (o `test_schema_parity.py` cobra).
4. **Login:**
   - E-mail e senha, com "Criar conta" na mesma tela (`views/login.js`), no layout do login do projeto FastRep do usuário. Substituiu o código OTP por e-mail a pedido dele. O projeto Supabase fica com *Confirm email* desligado, sem SMTP.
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
    - `views/login.js` (e-mail e senha);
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

### Etapa 3: CONCLUÍDA

- **Cálculos** em `backend/app/calc/`, funções puras:
  - `geo.py`: haversine, polyline (encode/decode) e Douglas-Peucker;
  - `metricas.py`: ritmo, série e parciais a partir dos pontos de GPS, filtro de saltos, melhor trecho contínuo (sobre a curva das parciais), Riegel, zonas de FC (70/78/84/90% da FC máx.) e treino parecido anterior (mesmo tipo, distância ±25%);
  - `agregados.py`: totais, semanas, baldes 3M/6M/1A, projeção da meta (regressão amortecida) e progresso.
- **Repositórios:**
  - `repo/_comum.py`: CRUD genérico e datas sempre em UTC. O SQLite descarta o fuso, então a conversão é feita antes de gravar.
  - `repo/runs.py`, `repo/notes.py` (anotações e tênis) e `repo/planos.py` (metas, planejados, saúde e Garmin).
- **Telas:** `app/telas.py` monta o payload de cada uma; `routers/telas.py` expõe `/api/telas/*`.
- **CRUD:** `routers/runs.py` (manual, `/gps` idempotente pelo id do aparelho, nota) e `routers/recursos.py` (tênis, metas, planejados, perfil, opções do Garmin).
- **Garmin:** `/api/garmin/sync` e `/conectar` respondem 501 até a etapa 4.
- **Previsão de prova:** a do Garmin (`health_metrics.race_predictions`, chaves `5k`, `10k`, `meia`, `maratona`) se tiver menos de 45 dias. Senão, Riegel sobre os melhores trechos de 5 a 15 km dos 90 dias anteriores.
- **Fuso:** o cabeçalho `X-Timezone` (`deps.get_tz`). O padrão vem de `DEFAULT_TIMEZONE`.
- **Commit antes da resposta:** `get_conn` é usado com `Depends(..., scope="function")`. No escopo padrão o commit saía depois da resposta, e o pedido seguinte do app (criar o treino e depois a anotação) dava 404.
- **Seed:** `python -m app.cli seed` (só no modo local). Fica em `app/seed.py` e `app/seed_rotas.py` (os percursos fictícios que antes estavam no frontend). Gera cerca de 200 corridas, notas, 2 tênis, 2 metas, 3 planejados, 200 dias de saúde e a conexão com o Garmin.
- **Títulos:** um treino sem título grava `title` nulo, e a tela mostra o nome do tipo, que acompanha a troca de tipo.
- **Frontend:**
  - `mock.js` e `mock-rotas.js` saíram; as constantes foram para `js/dominio.js`.
  - `api.js` manda `X-Timezone`, converte datas ISO com hora em `Date` e aceita `signal`. Datas de calendário ficam como texto: use `dataLocal()`.
  - Roteador: um `AbortController` por tela (`ctx.signal`), o que resolve a corrida entre telas assíncronas; barra de carregamento só depois de 250 ms; tela de erro com "Tentar de novo".
  - Os percursos chegam como polyline e são decodificados no cliente. As listas recebem miniaturas simplificadas (12 m).
- **Corrida ao vivo:**
  - `js/gps.js` é um módulo fora das telas (o GPS continua durante a navegação) com o estado no `localStorage`.
  - Pontos: precisão até 25 m, passo mínimo de 4 m, no máximo 9 m/s. O ritmo atual é a média dos últimos 30 s.
  - Wake Lock enquanto grava. Os trechos entre pausas são separados, e o tempo de cada ponto é o de movimento.
  - A tela tem os estados pronta, correndo, pausada e finalizada. Se salvar falhar, a corrida fica guardada para "Tentar de novo". Corridas com menos de 50 m oferecem "Descartar".
  - Hoje mostra uma faixa "Corrida em andamento", e o play da tab bar ganha um ponto verde.
- **Testes:** 54 no total (`test_calc.py` e `test_api.py`, mais os 15 da etapa 1).
- **Para testar o GPS no navegador:** Playwright com `geolocation`, `permissions=["geolocation"]` e `context.set_geolocation()` a cada segundo. O `watchPosition` recebe as mudanças.

### Etapa 4: CONCLUÍDA

- **Integração** em `backend/app/integrations/` (dentro do pacote `app`, e não em `backend/integrations/`):
  - `atividade.py`: `Atividade` e `DiaSaude`, o formato comum de todas as fontes. Os tempos dos pontos são de movimento.
  - `arquivos.py`: FIT (fitdecode, pausas pelos eventos de timer), GPX (gpxpy) e TCX (XML), além de ZIP. Nos dois últimos, uma lacuna de mais de 30 s sem pontos conta como pausa. O id da atividade sai do nome do arquivo (`12345678901_ACTIVITY.fit`). Nomes automáticos ("Rio de Janeiro Corrida") viram título nulo.
  - `garmin.py`: a interface `FonteGarmin` e três fontes:
    - `FileImportSource`;
    - `PersonalApiSource`, com o `ClientePersonalApi` (token de 24 h, renovado num 401, em cache por hash da chave);
    - `OAuthSource`, em mock: PKCE, `trocar_codigo` e o parser do webhook (formato push).
- **Personal API testada com a conta real** (só leitura; dados só em banco temporário):
  - funcionam a lista de atividades, o FIT, `usersummary/daily` (sono e FC de repouso), `maxmet/daily` (VO₂máx) e `wellness/dailySleep`;
  - `hrv-service/hrv/{dia}` responde 204 (sem dados nesta conta);
  - previsão de prova, training status e aparelhos dão 404. O nome do relógio sai do `garmin_product` do FIT ("Forerunner 965 Music").
  - O JWT do token traz `garmin_guid`, gravado em `garmin_user_id`.
- **Gravação** em `app/garmin_sync.py`:
  - o mesmo id não entra duas vezes;
  - uma corrida a até 10 min e com distância parecida (±15% ou 300 m) é a mesma: se veio do GPS ou foi lançada à mão, vira a do Garmin, mas título, tipo e anotação continuam ("juntado");
  - o tipo de um treino novo sai do título, do planejado do dia ou fica "recovery";
  - zonas pela FC máx. do perfil quando há amostras; senão, as do relógio;
  - as chamadas à Garmin ficam fora da transação do banco.
- **Janelas:** a primeira sincronização busca 30 dias de corridas e 14 de saúde. As seguintes partem da última, com 3 dias de folga. São no máximo 40 FIT por vez (o resto vai em `restantes`).
  - O que passa do limite fica em `settings.pendente_desde`, e a busca seguinte volta até lá.
  - A conexão do seed tem `settings.ficticia`: a primeira busca real nela é a completa.
  - Conectar com outra conta Garmin zera o `last_sync_at`.
  - A saúde vai no máximo 30 dias para trás (3 pedidos por dia; 90 dias levaram o Garmin a responder 429), e uma falha nela não descarta as corridas.
- **Saúde:** `planos.gravar_saude` completa o dia sem apagar campos e conta só os dias que mudaram. `saude_recente(..., com="vo2max")` acha o último valor preenchido.
- **Rotas** em `routers/garmin.py`:
  - `POST /api/garmin/conectar`, `/sync?dias=`, `/importar` (multipart `arquivos`, até 20 arquivos de 30 MB), `PATCH /opcoes`, `DELETE /api/garmin`;
  - OAuth: `/oauth/inicio` e `/oauth/callback`, com o state em memória;
  - `POST /webhooks/garmin?token=`.
  - Chave recusada responde 422, e não 401, para não derrubar a sessão do app. O status fica como `chave_recusada`.
- **Segurança:**
  - `app/cripto.py` (Fernet). A chave colada exige `TOKEN_ENCRYPTION_KEY`.
  - A `GARMIN_API_KEY` do `.env` só vale no modo local (`Settings.garmin_chave_do_servidor`).
  - Webhook sem `GARMIN_WEBHOOK_SECRET` responde 404. Ele acha o dono com `system_transaction` e grava com `user_transaction`.
- **Migration** `20261206000000_garmin_conta_unica.sql`: índice único parcial em `garmin_user_id`, espelhado no `schema.py`. O `create_db_engine` agora cria índices novos em bancos SQLite já existentes.
- **Frontend:**
  - `views/garmin.js`:
    - folha "Conectar" (chave do `.env`, chave colada com erro inline, OAuth quando configurado);
    - sincronizar com o resumo em toast, status e nome do relógio trocados com `.swap` (opacidade + blur de 2 px);
    - "Recebido recentemente" com links e entrada só das linhas novas;
    - aviso de chave recusada com "Conectar com uma chave nova";
    - card "Importar arquivo", sem `accept`, porque no iPhone o .fit ficaria cinza.
  - `js/garmin-auto.js`: a Hoje sincroniza sozinha se a última tiver mais de 15 min, tenta no máximo a cada 5 min, e o ponto do Garmin pulsa enquanto isso. `ctx.recarregar()` remonta a tela sem perder a rolagem. O roteador ignora `?…` no hash.
- **CLI:** `python -m app.cli garmin-sync [dias]` e `python -m app.cli importar ARQUIVO...`.
- **Testes:** 74 no total. `tests/test_garmin.py` usa um gerador de FIT em `tests/fit_sintetico.py` e uma sessão HTTP falsa; nenhum teste fala com a Garmin. O `conftest.py` isola as variáveis `GARMIN_*`; sem isso, a chave do `.env` fazia os testes chamarem a API real.
- **Ficou para depois:** enviar treino ao relógio (toast de indisponível); OAuth real (os endereços estão em `garmin.py`, a conferir na documentação do programa); LiveTrack e Strava são só opções guardadas.

### Etapa 5: CONCLUÍDA

- **Manifest** `frontend/manifest.json` (`display: standalone`, `start_url: ./#/hoje`). Ícones em `frontend/icones/`: `app.svg` (cantos arredondados, também é o favicon) e `app-quadrado.svg` (sem cantos, para `maskable` e `apple-touch-icon`). Os PNG saem desses SVG com `rsvg-convert` (comandos no README).
- **Service worker** `frontend/sw.js`, clássico (não módulo), escopo na raiz do frontend:
  - app: precache de tudo em `justrun-app-<VERSAO>`, servido do cache; navegação para a raiz ou `index.html` recebe o `index.html` guardado. Outras navegações (a volta do OAuth em `/api/...`) vão à rede;
  - `justrun-cdn`: jsDelivr, cache primeiro. O supabase-js ficou fixo em `@2.120.0` (o arquivo é imutável);
  - `justrun-tiles`: cache enquanto valer o `max-age` do tile (padrão de 1 dia); sem rede, serve o vencido. São no máximo 3000 tiles, e os mais antigos saem primeiro. Os tiles pedem CORS (`crossOrigin: true` em `mapa.js`), porque uma resposta opaca não entra no cache;
  - `justrun-api`: GET em `/api/*` de qualquer origem. A rede vem primeiro; com erro, 5xx ou mais de 3 s, serve o que está guardado. Respostas guardadas levam o cabeçalho `x-justrun-salvo`. O SW manda `postMessage({tipo:"api", salvoEm|atrasado})` à tela.
- **VERSAO e lista de arquivos:** ficam entre `// <precache>` e `// </precache>` e são geradas por `app/pwa.py` (hash dos arquivos). **Depois de mudar qualquer arquivo de `frontend/`, rode `python -m app.cli pwa`.** O `tests/test_pwa.py` falha se o `sw.js` estiver desatualizado. Com `SERVE_FRONTEND=true`, a API serve `/sw.js` recalculado e com `no-cache`.
- **`js/pwa.js`:**
  - registra o SW;
  - faixa no topo, só nas telas com tab bar (`body[data-faixa]` desce a `.screen`). Três estados: "Sem conexão · dados de 14:32 · Recarregar", "Conexão de volta · Atualizar" e "Nova versão do app · Atualizar";
  - a versão nova espera o toque (`postMessage({tipo:"ativar"})` → `skipWaiting` → `controllerchange` → reload). O app procura versão nova ao voltar a ficar visível, no máximo a cada 30 min;
  - `esquecerDados()` apaga o `justrun-api` no `SIGNED_OUT`.
- **Primeira visita:** o boot acontece antes de o SW existir. `quandoAssumir()` pede de novo `/api/config`, `/api/me` e os arquivos do jsDelivr quando o SW assume a página. Sem isso, o app não abria offline (o teste no navegador pegou esse caso).
- **Login offline:** no modo supabase, com o token vencido e sem rede, `getSession()` devolve `{ offline: true }` (`isAuthRetryableFetchError`) em vez de mandar para o login.
- **Corrida:** finalizada sem sinal, ela é salva sozinha no evento `online`, se a tela da corrida estiver aberta.
- **Deploy:** `render.yaml` cria um serviço só (API + frontend, `SERVE_FRONTEND=true`, `--proxy-headers`). O README cobre também o frontend estático com o backend no Render ou no Fly.
- **Testes:** 82 no total (8 em `test_pwa.py`). O offline foi testado no Chromium headless com `context.set_offline()`: o app abre do cache, os tiles aparecem e a troca de versão funciona.

### Etapa 6: CONCLUÍDA

- **Migration** `20261207000000_social.sql`, espelhada no `schema.py`:
  - `public_profiles` (`handle` único, `^[a-z0-9_.]{3,24}$`, nome, bio, cidade, `default_visibility`, `approve_followers`, `hide_route_ends`);
  - `follows` (`pending`/`accepted`), `kudos`, `comments` (1 a 500 caracteres);
  - `runs.visibility` (`public`, `followers`, `private`; nulo = padrão do perfil) e `profiles.notifications_seen_at`.
  - No SQLite, `_completar_sqlite` (em `db/engine.py`) acrescenta colunas novas a bancos já existentes.
- **Quem vê o quê** (`repo/social.py`): o dono vê tudo; os outros veem um treino se a visibilidade efetiva (`coalesce(runs.visibility, default_visibility, 'followers')`) for pública, ou "seguidores" com o follow aceito. Treino escondido responde 404.
  - As rotas `/api/social/*` usam `system_transaction` (precisam ler dados de outras pessoas), então essa regra fica no código e é testada.
  - Os outros nunca recebem FC (média nem das parciais): é dado de saúde.
  - Com `hide_route_ends` (padrão ligado), o percurso mostrado aos outros perde 200 m no início e no fim (`calc/geo.aparar_pontas`); um percurso curto demais sai sem mapa.
- **Seguir:** com `approve_followers` ligado o pedido fica pendente; desligar aceita os pendentes. Seguir a si mesmo dá 422; handle repetido dá 409.
- **Conquistas** em `calc/conquistas.py`: sequência de semanas (atual, recorde, em risco), 16 medalhas com progresso e o desafio do mês (meta = 110% da média dos 3 meses anteriores, arredondada para cima em dezenas, mínimo de 40 km).
- **Telas e navegação:**
  - A aba **Amigos** substituiu a aba Garmin. Ela tem busca, sino com contador, pedidos, ranking da semana (eu + quem sigo), sugestões e o feed com rolagem infinita (15 por página, cursor `antes`).
  - Novas telas empilhadas: `#/perfil` (o avatar na Hoje abre), `#/pessoa/:handle`, `#/atividade/:id` (treino de outra pessoa; o meu redireciona para `#/treino/:id`), `#/buscar`, `#/notificacoes`. `#/garmin` virou tela empilhada, aberta pelo Perfil.
  - **Perfil:** totais, sequência, desafio do mês, conquistas (folha com detalhes), garagem de tênis (adicionar, editar, aposentar, apagar), privacidade, FC máx. e meta semanal. O "Sair" do modo supabase mudou do Garmin para o Perfil.
  - **Treino:** "Quem pode ver" (segmentado) e a seção de curtidas e comentários. O dono pode apagar qualquer comentário; cada pessoa, os seus.
  - **Compartilhar** (`js/cartao.js`): imagem 1080×1920 desenhada em `<canvas>` (percurso, distância, tempo, ritmo), enviada por `navigator.share({files})` ou baixada; também "Copiar resumo".
- **Avisos de voz** (`js/voz.js`, `speechSynthesis` em pt-BR): a cada km o ritmo dele e o tempo total, mais pausa, retomada e fim. Ligado por padrão, com botão no mapa da corrida. O iOS só fala depois de um toque, então o play chama `prepararVoz()`.
- **Seed:** `app/seed_social.py` cria 6 pessoas fictícias (amigos, um pedido pendente e uma sugestão), cerca de 77 corridas delas, curtidas e comentários. Meu handle é `corredor`.
- **Testes:** 92 no total (`tests/test_social.py` com 10).

### Etapa 7: CONCLUÍDA

- **Migration** `20261208000000_plano_metas.sql`, espelhada no `schema.py`: `goals.kind` ganhou `pace` (ritmo médio, em `target_pace_s`) e `long_run` (distância numa corrida, em `race_distance_m`); `goals.achieved_at` guarda quando a meta foi batida.
  - No SQLite, `_completar_sqlite` refaz a tabela quando um CHECK do `schema.py` não aparece no CREATE guardado (`_checks_mudaram`/`_refazer_tabela`, com `legacy_alter_table`).
- **Plano** (`#/plano`, tela empilhada; entra pela Hoje, pelo botão "Plano" de Treinos e pelo `+`):
  - `telas.plano(semana)`: 7 dias, cada planejado com status `feito`, `perdido`, `hoje` ou `futuro`. `casar_planejados` usa o `completed_run_id` ou, sem vínculo, uma corrida do mesmo dia (de preferência do mesmo tipo). Corrida sem plano aparece como "fora do plano". `comparar_plano`: fração da distância e ritmo `no_alvo`/`rapido`/`lento` (±3 s da faixa).
  - Folha de criar/editar (dia, tipo, distância, horário, faixa de ritmo, nome, local, observações). O ritmo vem de `ritmos_sugeridos` (mediana de 90 dias por tipo, ±10 s) até a pessoa mexer; nome em branco vira "Longão 16 km".
  - `POST /api/planned/copiar {de, para[]}`: copia a semana no mesmo dia e horário local; dia que já tem treino fica como está. Usado por "Copiar a semana anterior" e "Repetir nas próximas" (1 a 4 semanas).
  - A semana vista fica ao abrir um treino e voltar; entrando de outro lugar, volta à atual. A troca de semana entra pelo lado de onde veio (translateX 24px, 240 ms).
- **Hoje:** `treino_do_dia` (`hoje`, `feito` com a comparação, ou `descanso`, mais o `proximo`) no lugar do card "Próximo". Sem plano, um card chama para planejar. O botão de enviar ao relógio saiu desse card.
- **Metas** (`#/metas`): uma ativa por tipo (criar ou reativar desativa a outra do mesmo tipo); mudar o alvo limpa `achieved_at`.
  - `calc/metas.py`: volume = média das 4 semanas completas; ritmo = 28 dias sem velocidade; longão = maior corrida em 28 dias. "Inicial" é o mesmo cálculo na data de criação. Previsão por regressão nas 8 últimas semanas completas (até 52 semanas); status `batida`, `no_caminho`, `atencao`, `sem_dados`. A de prova continua pela previsão (Garmin ou Riegel), com a projeção mensal.
  - Cartões com valor atual, alvo, progresso, mini gráfico com a linha do alvo e "desde que você criou a meta". Anteriores podem ser reativadas ou apagadas.
- **Evolução:** cards novos de metas (resumo), **balanço** (`calc/balanco.py`: até 3 "evoluiu" e 3 "para melhorar", comparando as últimas 4 semanas com as 4 anteriores: volume, pico de volume, ritmo dos fáceis com FC, ritmo dos tempos, leves rápidos demais, longão, variedade, constância, plano e meta semanal), **Distância e ritmo** (segmentado Distância/Ritmo/Juntos; em 3M, linha da meta semanal), **Plano × realizado** (8 semanas), **Ritmo por tipo** e **Cada corrida** (dispersão distância × ritmo, com a seta da média de antes para a das últimas 4 semanas). Os antigos cards de volume e ritmo saíram.
  - Nos gráficos, ritmo mais rápido fica em cima.
  - `js/graficos.js`: escalas, caminhos com lacunas e `ligarLeitura`: arrastar o dedo (ou as setas, com foco) mostra os números do ponto no cabeçalho, sem animação; ao soltar, volta ao resumo. `touch-action: pan-y` deixa a página rolar na vertical.
  - Trocar modo ou período usa o esmaecer com desfoque (`.swap`), sem repetir a entrada das barras.
- **Seed:** plano de ter/qui/sáb alternado/dom das 8 semanas passadas até a próxima (com treinos perdidos), metas de ritmo e de longão e uma meta antiga batida.
- **CSS:** `css/plano.css`. SVG não respeita o atributo `hidden` no Chromium: há `svg [hidden] { display: none }`.
- **Testes:** 103 no total (`tests/test_plano.py` com 11).

### Etapa 8: CONCLUÍDA

- **Saiu a corrida ao vivo** (`views/corrida.js`, `gps.js`, `voz.js`, `/api/telas/corrida`, o banner da Hoje e o CSS). O `/api/runs/gps` ficou (testes e treinos antigos). Os treinos vêm do Garmin.
- **Botão do meio da tab bar** (`js/central.js`, `<button class="tab-acao">`): com `me.garmin_conectado` (conexão `personal_api` ou `oauth`), sincroniza; gira enquanto busca e vira um check verde por 1,4 s. Sem Garmin, é "Adicionar treino" (`#/anotar/novo`). `garmin.js` chama `ctx.atualizarMe()` ao conectar e desconectar.
  - `js/garmin-auto.js` tem um pedido só em andamento (`sincronizar({manual})`) e avisa pelo evento `justrun:sync` em `window`. A Hoje usa o evento para o ponto do Garmin. O `central.js` remonta a tela (`ctx.recarregar()`) se chegou corrida ou treino cumprido, mas não com uma folha aberta.
  - O resumo da sincronização traz `cumpridos` (treinos do plano marcados como feitos); o toast diz "Recovery feito ✓".
- **Migration** `20261209000000_plano_prova.sql`, espelhada no `schema.py`:
  - `training_plans` (title, template, race_distance_m, target_time_s, start_date, race_date, goal_id, `weeks` [{n, fase, tipo, obs, km}], `tests` {"5k": {semana, distancia_m, nome, tempo_s}}, active);
  - `planned_workouts` ganhou `plan_id`, `plan_week`, `pace_kind` (`limite`, `alvo`, `tiro`, `maximo`, `ritmo_10k`) e `pace_offset_s` (segundos sobre o ritmo de prova).
- **Modelo** `app/plano_modelo.py`: as 27 semanas da planilha "Plano Meia Maratona 1h30.xlsx" (o arquivo fica fora do git), zonas, regras e as fórmulas (ritmo de prova = alvo ÷ 21,0975; ritmo de 10K = P·(10/21,0975)^0,06; Riegel 1,06). O total confere com a planilha: 1156,6 km. Os treinos ficam à meia-noite local, que quer dizer "sem horário" (`temHora` no frontend).
- **Serviço** `app/prova.py`: `criar` (a prova precisa ser domingo; só um plano ativo, 409; apaga os planejados avulsos por fazer nas datas; cria a meta `race_time` ligada), `atualizar` (tempo alvo recalcula só os treinos por fazer e com `pace_offset_s`; data da prova leva todos os treinos; `testes` grava tempo digitado), `contexto` (semana n de N), `blocos` (ritmo dos trechos "em pace de prova/tempo" dentro do longão) e `zona`.
  - Ritmo digitado à mão num treino do plano zera o `pace_offset_s` (deixa de seguir o tempo alvo).
- **Comparação** (`telas.comparar_plano`): `limite` só avisa "rápido demais"; tiros e tempo não comparam a média (inclui aquecimento); testes e prova comparam o melhor trecho da distância (`_resultado_teste`) com o alvo.
- **Rotas:** `POST /api/planos`, `PATCH`/`DELETE /api/planos/{id}`, `POST /api/planos/gerar` (501, com o `GerarPlanoIn` pronto para a IA), `GET /api/telas/prova`. `/api/telas/anotar/novo?planejado=` preenche o treino manual a partir de um planejado.
- **Frontend:**
  - `views/prova.js` (`#/prova`): contagem regressiva, fases com o marcador da semana, previsão, testes (digitar tempo, "Mudar a meta para…"), volume das 27 semanas com leitura por toque e "Ver a semana N" (`abrirSemana` de `plano.js`), zonas, regras, tempo alvo, data, apagar e o cartão "Gerar plano com IA · Em construção". Sem plano: o formulário do modelo.
  - `plano.js`: topo com a semana do plano (fase, tipo, km, observação); treino do plano abre `folhaDetalhe` (exportada; a Hoje usa também), com ritmo por tipo, sensação, blocos, resultado do teste, "Lançar este treino" (`#/anotar/novo/:planejado`, sem Garmin), editar e apagar. "Repetir esta semana" some nas semanas do plano.
  - Hoje: treino do dia com descrição, ritmo por tipo, sensação e "Detalhes"; a meta de prova leva a `#/prova` quando há plano.
  - `dominio.js`: `ritmoTexto`, `temHora`, `COR_FASE`.
- **Seed:** o plano da meia começa na semana atual, com 1:30:00 (as 8 semanas anteriores mantêm o padrão genérico).
- **Testes:** 114 no total (`tests/test_prova.py` com 11).
- **Diagnóstico:** `/api/health` (sem login) lista em `faltando` as tabelas e colunas do `schema.py` que não existem no Postgres. Erro de banco responde com o motivo: 503 para migration faltando (42P01/42703) ou acesso recusado (42501, aponta para a migration de permissões), 500 com o sqlstate nos outros casos. A tela de erro mostra o detalhe técnico em letra pequena.

### Etapa 9: CONCLUÍDA

- **Corrida nova do Garmin** (`js/confirmar.js`): o resumo da sincronização traz `novas` (até 10, com `percurso` e o `planejado` cumprido). Com 1 a 5 (`MAX_PARA_CONFIRMAR`), abre a folha "Corrida nova": dia (input date, até hoje) e tipo; "Confirmar" grava com `PATCH /api/runs/{id}` só o que mudou e passa para a próxima. Mais que isso (primeira sincronização) fica só o toast. Vale para o botão do meio, a sincronização automática da Hoje e a tela Garmin. Com outra folha aberta, não empilha: avisa em toast.
- **Mudar de dia** (`app/mover.py`): o horário local fica; corrida não vai para o futuro (422). `revincular` tira a corrida do planejado de outro dia e cumpre o pendente do dia novo. `PATCH /api/runs/{id}` com `started_at` de outro dia também revincula.
  - `POST /api/planned/mover {dia, planejado?, corrida?}`: planejado feito leva a corrida junto (vinculada ou a do mesmo dia, que o app manda em `corrida`).
- **Arrastar no plano** (`js/arrastar.js`): segurar 350 ms (mexer mais de 8 px antes é rolar); com mouse, apertar e mexer. O treino segue o dedo; o dia embaixo acende (`data-alvo="sim"`, ou `"nao"` para corrida no futuro); a página rola perto das bordas. Soltar pousa o treino no dia novo e grava; fora, volta. O clique depois do arrasto é engolido. Itens: `data-arrasta` (`planejado`, `feito`, `corrida`), `data-pid`, `data-run`; dias: `data-dia`.
- **Folhas no estilo do iOS** (`abrirFolha` em `js/ui.js`, CSS em `css/folhas.css`):
  - topo com puxador, `titulo` e X (30 px, alvo de 44); o corpo rola por dentro;
  - arrastar para baixo pelo topo, ou pelo conteúdo já no início, fecha (um terço da altura ou gesto rápido, > 0,5 px/ms, continuando na velocidade do dedo); para cima resiste (rubber band); `cancelavel: false` tira tudo isso;
  - `aoFechar(fn)`; o chip escolhido de uma fileira horizontal aparece centralizado;
  - formulários em grupos de linhas (`.grupo`, `.linha` com o rótulo à esquerda e o campo à direita, `.linha-unid`, `.grupo-chips`, `.grupo-nota`, `.linha-btn.perigo`). Os botões "Cancelar"/"Fechar" saíram (o X fecha) e os textos encurtaram.
  - O toast vai para o topo quando há folha aberta.
- **Conserto:** a etapa 8 tinha apagado junto com a corrida ao vivo o CSS de `.chip`, `.form-screen`, `.hdr-btn`, `.rpe` e `.field-lg` (usados pelo Anotar e pelas folhas). Voltou para `telas.css`.
- **Testes:** 120 no total (4 novos em `test_plano.py`; `test_garmin.py` confere `novas`). Arrastar, fechar a folha arrastando e a confirmação foram testados no Chromium headless com toques via CDP (`Input.dispatchTouchEvent`).

### Etapa 10: CONCLUÍDA

- **Quatro tipos de treino:** `recovery`, `longao`, `velocidade` e `tempo` (rótulos Recovery, Longão, Velocidade, Tempo run). Cores em `dominio.js` (`COR_TIPO`).
- **Migration** `20261211000000_quatro_tipos.sql`, espelhada no `schema.py`:
  - converte regenerativo e leve → recovery, intervalado → velocidade, prova → tempo (o planejado `prova` com `pace_kind='maximo'`, o teste de 5K, vira velocidade);
  - `planned_workouts.test_key` (`5k`, `10k`, `15k`, `prova`) marca os testes do plano e a prova, no lugar de `run_type = 'prova'`. É preenchido a partir de `training_plans.tests` e da última semana do plano.
- **SQLite:** `_quatro_tipos` (`db/engine.py`) converte os tipos com `ignore_check_constraints` e guarda os testes antes de refazer as tabelas. `_refazer_tabela` roda com `foreign_keys = off` fora de transação: com ela ligada, o rename reescrevia as FKs das outras tabelas para `x__antiga`.
- **Palavras do título** (`garmin_sync.PALAVRAS_TIPO`) apontam para os quatro tipos; sem pista, fica recovery.
- **Frontend:** `escolhaTipo()` (grade 2×2 `.tipos4`) na folha do plano e na de corrida nova; a folha de criar/editar treino do plano mostra os 7 dias da semana (`.dias7`), e dá para mover o treino para qualquer um deles. As setas acima dos dias (`.sem7`) trocam a semana mantendo o dia da semana; salvo em outra semana, o plano vai para ela e o toast diz o dia. Filtros de Treinos: Todos, Recovery, Longão, Veloc., Tempo.
- **Testes:** 122 no total (`tests/test_tipos.py` converte um banco no formato antigo).

### Próxima etapa

- Nenhuma definida. Ficaram para depois: gerar o plano com IA (a rota e o formulário já existem), grupos e desafios entre amigos, enviar treino ao relógio, OAuth real da Garmin, fila de alterações feitas offline (hoje salvar exige internet) e as telas de abertura (`apple-touch-startup-image`).

## Cuidados no ambiente

- Use o venv `.venv` da raiz (Python 3.14). Este WSL não tem Docker nem a CLI do Supabase; use `npx supabase`.
- A porta 8765 já está ocupada por um processo do usuário: não mexer, testar em 8777.
- Não use `pkill -f` com um padrão que apareça na própria linha de comando: ele derruba o shell. Mate pelo PID (`ss -ltnp`).
- Para screenshots, use o Chromium headless do cache: `~/.cache/ms-playwright/chromium_headless_shell-1248/*/chrome-headless-shell`, com `executable_path` e o device "iPhone 14". O WebKit do cache não bate com a versão do playwright do pip. O pacote `playwright` não está em nenhum venv: instale num venv descartável fora do repositório.
- O app não grava corridas (a corrida ao vivo saiu na etapa 8): os treinos vêm do Garmin ou são lançados à mão.
