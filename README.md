# JustRun

App pessoal de corrida para iPhone: um PWA instalado na tela inicial, com treinos, anotações, evolução rumo à meta e integração com o Garmin.

| Pasta | O que tem |
| --- | --- |
| `frontend/` | PWA em HTML, CSS e JavaScript puro |
| `backend/` | API em Python + FastAPI |
| `supabase/migrations/` | Tabelas, RLS e trigger do Supabase |
| `design/` | As 7 telas de referência (`*.dc.html`) |
| `getGarminData.py` | Script avulso que lista atividades e salva trajetos GPX |

## Dois modos de banco

| | `local` (padrão) | `supabase` |
| --- | --- | --- |
| Para quê | Testes e desenvolvimento no terminal | Uso online, no iPhone |
| Banco | SQLite em `backend/data/justrun.db` | Postgres do Supabase |
| Login | Nenhum: um usuário fixo | Código por e-mail (Supabase Auth) |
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

Para testar no iPhone pela rede de casa, rode com `--host 0.0.0.0` e abra `http://IP-DO-PC:8000`. O GPS e a instalação como app exigem HTTPS, então eles só funcionam no deploy.

Outros comandos, rodados a partir de `backend/`:

```bash
../.venv/bin/pytest                    # testes
../.venv/bin/python -m app.cli status  # modo, banco e linhas por tabela
../.venv/bin/python -m app.cli reset   # zera o banco local
../.venv/bin/python -m app.cli seed    # troca os dados locais por treinos fictícios
```

## API

A documentação interativa fica em http://127.0.0.1:8000/docs.

- **Telas** (`/api/telas/...`): `hoje`, `treinos`, `calendario`, `treino/{id}`, `anotar/{id|novo}`, `evolucao`, `garmin` e `corrida`. Cada uma devolve tudo o que a tela mostra, já calculado no backend.
- **CRUD:** `/api/runs` (com `/gps` e `/{id}/note`), `/api/shoes`, `/api/goals`, `/api/planned`, `PATCH /api/me` e `/api/garmin/opcoes`.
- **Fuso:** o app manda o cabeçalho `X-Timezone`, e "hoje", "semana" e o calendário usam esse fuso. Sem o cabeçalho, vale `DEFAULT_TIMEZONE`.
- **Cálculos:** ficam em `backend/app/calc/`, como funções puras testadas. São eles: ritmo, parciais por km, totais, melhor trecho contínuo, Riegel, zonas de FC, comparação com o treino parecido anterior e projeção da meta.

## Corrida ao vivo

- A gravação usa `watchPosition` e descarta pontos com precisão pior que 25 m e saltos acima de 9 m/s.
- O Wake Lock mantém a tela acesa.
- O estado fica no `localStorage`. Navegar pelo app ou recarregar a página não perde a corrida.
- Ao salvar, o backend recalcula a distância, as parciais e o percurso a partir dos pontos.
- O id da corrida é gerado no aparelho. Se o envio for repetido, a corrida não duplica.
- **Limite do iOS:** com a tela travada, o PWA não recebe GPS. O trecho sem pontos vira uma reta.

## Usar com o Supabase

1. Crie um projeto em [supabase.com](https://supabase.com). O plano gratuito basta.
2. Aplique as migrations:
   ```bash
   npx supabase login
   npx supabase link --project-ref SEU-PROJETO
   npx supabase db push
   ```
3. Em **Authentication > Emails**, inclua o código `{{ .Token }}` nos templates *Magic Link* e *Confirm signup*. O primeiro login usa o segundo.
   No iPhone, o app instalado guarda a sessão separada do Safari, e o link do e-mail abre no Safari. Por isso o login é feito digitando o código no app.
4. Em **Authentication > URL Configuration**, coloque a URL do frontend em *Site URL* e em *Redirect URLs*.
5. No `.env`, preencha:
   - `JUSTRUN_MODE=supabase`;
   - `DATABASE_URL`, com a connection string do *Transaction pooler*;
   - `SUPABASE_URL` e `SUPABASE_ANON_KEY`;
   - `TOKEN_ENCRYPTION_KEY`.

## Deploy

- **Frontend:** qualquer host estático com HTTPS, como Cloudflare Pages ou Netlify. Publique a pasta `frontend/` e ajuste `API_BASE` em `frontend/js/config.js`.
- **Backend:** Render, Fly.io ou Railway, com
  `uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT`.
  Configure as mesmas variáveis do `.env`, mais `SERVE_FRONTEND=false` e `CORS_ORIGINS=https://seu-frontend`.

## Andamento

- [x] Etapa 1: estrutura, login e banco (Supabase e SQLite local)
- [x] Etapa 2: telas com dados mock
- [x] Etapa 3: API real e corrida ao vivo
- [ ] Etapa 4: importação FIT, GPX e TCX e sincronização com o Garmin
- [ ] Etapa 5: PWA offline
