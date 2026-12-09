# JustRun

App pessoal de corrida para iPhone: um PWA instalado na tela inicial, com treinos, anotações, evolução rumo à meta e integração com o Garmin.

| Pasta | O que tem |
| --- | --- |
| `frontend/` | PWA em HTML, CSS e JavaScript puro |
| `backend/` | API em Python + FastAPI |
| `supabase/migrations/` | Tabelas, RLS e trigger do Supabase |
| `design/` | As 7 telas de referência (`*.dc.html`) |
| `getGarminData.py` | Script avulso que lista atividades e salva trajetos GPX |
| `render.yaml` | Blueprint do Render (deploy em um serviço só) |

## Dois modos de banco

| | `local` (padrão) | `supabase` |
| --- | --- | --- |
| Para quê | Testes e desenvolvimento no terminal | Uso online, no iPhone |
| Banco | SQLite em `backend/data/justrun.db` | Postgres do Supabase |
| Login | Nenhum: um usuário fixo | E-mail e senha (Supabase Auth) |
| Tabelas | Criadas sozinhas na primeira execução | Criadas pelas migrations |

As tabelas são as mesmas nos dois modos. A migration em `supabase/migrations/` é a fonte de verdade. `backend/app/db/schema.py` espelha a migration, e o teste `test_schema_parity.py` falha se os dois divergirem.

No modo supabase, cada requisição roda com o papel `authenticated` e o JWT do usuário. Assim, o RLS também protege os dados quando o acesso vem pelo backend.

O arquivo `backend/data/justrun.db` guarda seus treinos e dados de saúde. Ele fica fora do git.

## Rodar localmente

```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
cp .env.example .env          # pode deixar como está: o modo local não precisa de nada

.venv/bin/uvicorn app.main:app --app-dir backend --reload
```

Abra http://127.0.0.1:8000. A própria API serve o frontend.

O banco começa vazio. Para ver as telas com um ano de treinos fictícios:

```bash
cd backend && ../.venv/bin/python -m app.cli seed
```

O `seed` apaga os dados do usuário local antes de gravar.

Para testar no iPhone pela rede de casa, rode com `--host 0.0.0.0` e abra `http://IP-DO-PC:8000`. A instalação como app exige HTTPS, então ela só funciona no deploy.

Outros comandos, rodados a partir de `backend/`:

```bash
../.venv/bin/pytest                    # testes
../.venv/bin/python -m app.cli status  # modo, banco e linhas por tabela
../.venv/bin/python -m app.cli reset   # zera o banco local
../.venv/bin/python -m app.cli seed    # troca os dados locais por treinos fictícios
../.venv/bin/python -m app.cli garmin-sync [dias]   # conecta com a GARMIN_API_KEY e sincroniza
../.venv/bin/python -m app.cli importar ARQUIVO...  # importa FIT, GPX, TCX ou ZIP
../.venv/bin/python -m app.cli pwa     # atualiza a versão e a lista de arquivos do sw.js
```

## API

A documentação interativa fica em http://127.0.0.1:8000/docs.

- **Telas** (`/api/telas/...`): `hoje`, `treinos`, `calendario`, `treino/{id}`, `anotar/{id|novo}`, `evolucao`, `plano`, `metas`, `prova` e `garmin`. Cada uma devolve tudo o que a tela mostra, já calculado no backend.
- **CRUD:** `/api/runs` (com `/{id}/note`), `/api/shoes`, `/api/goals`, `/api/planned` e `PATCH /api/me`.
- **Plano de prova:** `POST /api/planos` (a partir do modelo), `PATCH` e `DELETE /api/planos/{id}`. `POST /api/planos/gerar` é o lugar do plano feito por IA e responde 501 por enquanto.
- **Garmin:** `/api/garmin/conectar`, `/sync`, `/importar`, `/opcoes`, `DELETE /api/garmin`, `/oauth/inicio` e `/oauth/callback`, e o webhook `POST /webhooks/garmin`.
- **Fuso:** o app manda o cabeçalho `X-Timezone`, e "hoje", "semana" e o calendário usam esse fuso. Sem o cabeçalho, vale `DEFAULT_TIMEZONE`.
- **Cálculos:** ficam em `backend/app/calc/`, como funções puras testadas. São eles: ritmo, parciais por km, totais, melhor trecho contínuo, Riegel, zonas de FC, comparação com o treino parecido anterior e projeção da meta.

## Plano de prova

O app não grava corridas: os treinos chegam do Garmin pelo botão do meio da barra (**Sincronizar**). Sem Garmin, o mesmo botão vira **Adicionar treino**, para lançar à mão.

- **Modelo "Meia maratona"** (`backend/app/plano_modelo.py`): as 27 semanas da planilha, com recovery na terça, tiros na quarta, tempo run na sexta e longão no domingo. Tem fases (Base, Construção, Específica, Polimento), semanas de descarga e testes de 5K (semana 1), 10K (semana 12) e 15K (semana 21).
- **Ritmos:** todos derivam do ritmo de prova (tempo alvo ÷ 21,0975 km). Cada treino guarda o deslocamento em segundos. Mudar o tempo alvo recalcula os treinos que ainda vão acontecer.
- **Feito ou não:** a corrida do dia que chega do Garmin marca o treino como feito. O recovery e o longão avisam se o ritmo passou do limite. Nos testes vale o melhor trecho contínuo da distância, sem o aquecimento, e a fórmula de Riegel dá a previsão para a meia.
- **Tela da prova** (`#/prova`): contagem regressiva, fases, testes com previsão e sugestão de meta, volume das 27 semanas, zonas de ritmo e regras. Ali também ficam o tempo alvo, a data da prova e o "Gerar com IA" (em construção).

## Garmin

Três fontes, com a mesma interface (`backend/app/integrations/garmin.py`). Quem grava no banco é `backend/app/garmin_sync.py`.

- **Chave pessoal (Personal API):** na tela Garmin, "Conectar Garmin".
  - No modo local, dá para usar a `GARMIN_API_KEY` do `.env`.
  - Uma chave colada no app fica criptografada no banco e exige `TOKEN_ENCRYPTION_KEY`. No modo Supabase, essa é a única opção: a chave do `.env` nunca vale para outros usuários.
  - A sincronização traz as corridas (o FIT de cada uma, para percurso, parciais, FC e zonas) e a saúde: VO₂máx, sono, FC de repouso e HRV, quando a conta tem esses dados.
  - A primeira busca vai 30 dias para trás; as seguintes, desde a última, com 3 dias de folga. São no máximo 40 corridas por vez.
  - Com "Importar corridas automaticamente" ligado, o app sincroniza ao abrir a tela Hoje, se a última sincronização tiver mais de 15 minutos.
- **Arquivos:** FIT, GPX, TCX ou ZIP exportado do Garmin Connect, pela tela Garmin ou pelo comando `importar`.
- **OAuth oficial:** por enquanto em modo mock (`GARMIN_OAUTH_MOCK=true`). O login volta direto para o app, e os dados chegam pelo webhook, cuja URL leva `?token=GARMIN_WEBHOOK_SECRET`.

Duplicidade:

- O mesmo id de atividade do Garmin não entra duas vezes.
- Se a mesma corrida já foi lançada à mão (até 10 minutos de diferença no início e distância parecida), as duas viram uma só, com os dados do relógio. A anotação, o título e o tipo escolhidos no app continuam.
- O tipo de um treino novo sai do título ("longão", "tiros", "recovery"…) ou do treino planejado para o dia. Sem pista, fica "Recovery".

A Personal API não tem previsão de prova nem status de treino; a previsão continua vindo dos seus treinos (Riegel). O envio de treinos ao relógio fica para depois.

## Usar com o Supabase

1. Crie um projeto em [supabase.com](https://supabase.com). O plano gratuito basta.
2. Aplique as migrations:
   ```bash
   npx supabase login
   npx supabase link --project-ref SEU-PROJETO
   npx supabase db push
   ```
   Sem a CLI, rode cada arquivo de `supabase/migrations/`, em ordem, no *SQL Editor*. As migrations dão acesso às tabelas ao papel `authenticated` com GRANT explícito (`20261210000000_permissoes.sql`), porque o projeto pode estar configurado para não expor tabelas novas sozinho.
3. Em **Authentication > Sign In / Providers > Email**, desligue *Confirm email*. A conta criada no app entra na hora, e não é preciso configurar envio de e-mail.
   Sem e-mail, não há "esqueci a senha". Para trocar a senha, rode no *SQL Editor*:
   `update auth.users set encrypted_password = extensions.crypt('NOVA-SENHA', extensions.gen_salt('bf')) where email = 'SEU-EMAIL';`
4. Em **Authentication > URL Configuration**, coloque a URL do frontend em *Site URL* e em *Redirect URLs*.
5. No `.env`, preencha:
   - `JUSTRUN_MODE=supabase`;
   - `DATABASE_URL`, com a connection string do *Transaction pooler*;
   - `SUPABASE_URL` e `SUPABASE_ANON_KEY`;
   - `TOKEN_ENCRYPTION_KEY`.

## App instalado e sem internet

No iPhone, abra o endereço do app no Safari e use **Compartilhar > Adicionar à Tela de Início**. Ele abre em tela cheia, com o ícone do JustRun.

- **Manifest:** `frontend/manifest.json`, com `display: standalone`. Os ícones ficam em `frontend/icones/`; o `apple-touch-icon.png` é o do iPhone.
- **Service worker:** `frontend/sw.js`.
  - **O app inteiro** (HTML, CSS, JS, fonte e Leaflet) é guardado na instalação. Sem internet, ele abre do mesmo jeito.
  - **supabase-js:** a versão está fixa em `auth.js` e fica guardada depois da primeira vez.
  - **Mapas:** os tiles já vistos ficam guardados, até 3000. Áreas novas não são baixadas de antemão, porque a política do OpenStreetMap proíbe.
  - **Dados:** as telas pedem os dados à API primeiro. Se ela não responder em 3 s (sem sinal, ou o servidor gratuito acordando), aparecem os dados da última vez, e uma faixa no topo avisa: "Sem conexão · dados de 14:32". Quando a conexão volta, a faixa oferece "Atualizar".
  - Salvar ou alterar alguma coisa exige internet.
- **Versão nova:** qualquer mudança em `frontend/` muda a versão do service worker. O app mostra "Nova versão do app · Atualizar" e só troca quando a pessoa toca. Ele confere se há versão nova ao voltar para o app, no máximo a cada 30 minutos.
- **Depois de mudar o frontend:** rode `python -m app.cli pwa` em `backend/`. O comando grava no `sw.js` a versão e a lista de arquivos, e o `test_pwa.py` falha se isso ficar para trás. Em desenvolvimento, a API já serve o `sw.js` recalculado.
- **Ao sair da conta,** os dados guardados da pessoa são apagados do aparelho.
- **Ícones:** os PNG são gerados dos SVG de `frontend/icones/`:
  ```bash
  cd frontend/icones
  rsvg-convert -w 192 -h 192 app.svg -o app-192.png
  rsvg-convert -w 512 -h 512 app.svg -o app-512.png
  rsvg-convert -w 512 -h 512 app-quadrado.svg -o app-mascaravel-512.png
  rsvg-convert -w 180 -h 180 app-quadrado.svg -o apple-touch-icon.png
  ```

O service worker e a instalação exigem HTTPS. Em `http://127.0.0.1` também funcionam, mas não em `http://IP-DO-PC`.

## Deploy

O app precisa de HTTPS: sem ele, não há instalação nem service worker. Antes, faça os passos de [Usar com o Supabase](#usar-com-o-supabase).

### Opção 1 (recomendada): um serviço só no Render

A API também serve o frontend. Fica tudo na mesma origem, sem CORS e sem mexer no `config.js`.

1. Em [render.com](https://render.com), escolha **New > Blueprint** e aponte para este repositório. O `render.yaml` cria o serviço `justrun`.
2. Preencha as variáveis pedidas:
   - `DATABASE_URL`, com a connection string do *Transaction pooler* do Supabase (porta 6543);
   - `SUPABASE_URL` e `SUPABASE_ANON_KEY`;
   - `TOKEN_ENCRYPTION_KEY`.
3. Depois do primeiro deploy, copie a URL do serviço (`https://justrun-xxxx.onrender.com`). No Supabase, em **Authentication > URL Configuration**, use essa URL em *Site URL* e em *Redirect URLs*.
4. Abra a URL no Safari do iPhone, crie sua conta e adicione à Tela de Início. No app instalado, entre de novo: ele guarda a sessão separada do Safari.

No plano gratuito, o serviço dorme depois de 15 minutos sem uso e leva perto de um minuto para acordar. Enquanto isso, o app abre do cache e mostra os dados da última vez; quando a API responde, a faixa oferece "Atualizar".

O `render.yaml` fixa o Python em 3.14.0 (`PYTHON_VERSION`). Para uma versão mais nova, troque o valor no Render.

### Opção 2: frontend estático e backend separado

- **Frontend:** em qualquer host estático com HTTPS, como Cloudflare Pages ou Netlify.
  - Publique a pasta `frontend/` como está; não há etapa de build.
  - Em `frontend/js/config.js`, troque `API_BASE` pela URL pública do backend. Depois rode `python -m app.cli pwa` e faça o commit, para o service worker ter a versão nova.
- **Backend:** no Render (o mesmo `render.yaml`) ou no Fly.io.
  - Use `SERVE_FRONTEND=false` e `CORS_ORIGINS=https://seu-frontend`.
  - No Fly.io, `fly launch` detecta o FastAPI e gera o `Dockerfile`. O comando de início é `uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8080 --proxy-headers --forwarded-allow-ips "*"`. Passe as variáveis com `fly secrets set`.
  - Não coloque o `.env` nem `backend/data/` na imagem.
- **Supabase:** use a URL do frontend em *Site URL* e em *Redirect URLs*.
- **Garmin (OAuth):** `FRONTEND_URL` com a URL do frontend, para o login voltar ao app.

### Variáveis no deploy

| Variável | Valor |
| --- | --- |
| `JUSTRUN_MODE` | `supabase` |
| `DATABASE_URL` | connection string do *Transaction pooler* |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | em **Project Settings > API** |
| `TOKEN_ENCRYPTION_KEY` | chave Fernet; sem ela não dá para conectar o Garmin com chave pessoal |
| `SERVE_FRONTEND` | `true` na opção 1, `false` na opção 2 |
| `CORS_ORIGINS` | só na opção 2: a URL do frontend |
| `FRONTEND_URL` | só na opção 2 |
| `GARMIN_WEBHOOK_SECRET`, `GARMIN_OAUTH_*` | só com o OAuth oficial da Garmin |

A `GARMIN_API_KEY` não vale no modo supabase: cada pessoa cola a própria chave no app.

## Andamento

- [x] Etapa 1: estrutura, login e banco (Supabase e SQLite local)
- [x] Etapa 2: telas com dados mock
- [x] Etapa 3: API real e corrida ao vivo
- [x] Etapa 4: importação FIT, GPX e TCX e sincronização com o Garmin
- [x] Etapa 5: PWA offline (manifest, ícones, service worker e deploy)
- [x] Etapa 6: amigos (feed, curtidas, comentários, seguir), perfil com conquistas, avisos de voz e imagem para compartilhar
- [x] Etapa 7: plano de treinos semanal, treino do dia, metas de evolução e gráficos de distância e ritmo
- [x] Etapa 8: plano de prova (meia maratona em 27 semanas), testes com previsão, botão Sincronizar no lugar da corrida ao vivo
- [x] Etapa 9: confirmar dia e tipo das corridas novas do Garmin, arrastar treinos no plano e folhas no estilo do iOS
- [x] Etapa 10: só quatro tipos de treino (Recovery, Longão, Velocidade, Tempo run) e escolha de qualquer dia, inclusive de outra semana, ao editar um treino do plano
