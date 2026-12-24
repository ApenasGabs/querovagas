# QueroVagas

Agregador de vagas de tecnologia no Brasil. Um crawler coleta vagas direto das páginas de carreira das empresas (Gupy, Greenhouse, Lever, Workday, Ashby e outras ATSs), e o QueroVagas reúne tudo num lugar só, com filtros por stack, senioridade, modelo de trabalho e localização.

- **Produção:** https://vagasquentinhas.vercel.app
- **Releases e changelog:** [CHANGELOG.md](./CHANGELOG.md) (gerado pelo semantic-release)

## Funcionalidades

- **Vagas:** listagem paginada com busca e filtros (`src/features/jobs`).
- **Radar de Empresas:** confere se uma empresa já é monitorada, sugere novas empresas e vota em sugestões da comunidade (`src/features/companies`).
- **CV Match:** compara o currículo (PDF) com a vaga usando IA, gera uma trilha de estudos para as lacunas, no modelo BYOK (a chave do usuário nunca é persistida) (`src/features/cvMatch`).
- **Login da comunidade:** identificação via GitHub/Utterances, com emissão de *trust token* assinado (`src/features/auth`).
- **Doações** via LivePix (`src/features/donation`).

## Stack

| Camada | Tecnologias |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, daisyUI 5, lucide-react |
| API | Express 5 (Vercel Functions em `api/` ou servidor Node em `server/`) |
| Dados | Supabase (Postgres + RLS) |
| Analytics | PostHog (opcional) |
| Qualidade | Vitest, Testing Library, Playwright, ESLint, semantic-release |

## Como rodar

Pré-requisito: **Node.js 22.6+** (o servidor usa `--experimental-strip-types`).

```bash
yarn install            # ou npm install
cp .env.example .env    # preencha as variáveis (veja abaixo)

# Terminal 1: API (o Vite encaminha /api para a porta 3005)
PORT=3005 npm run server

# Terminal 2: frontend com HMR em http://localhost:5173
npm run dev
```

### Docker

```bash
docker compose up -d --build   # app + API em http://localhost:3006 (healthcheck em /health)
```

### Scripts

```bash
npm run dev            # frontend (Vite)
npm run server         # API + bundle estático (Node, --experimental-strip-types)
npm run build          # typecheck + build de produção
npm run preview        # serve o build localmente
npm run lint           # ESLint (lint:fix corrige)
npm run test           # Vitest (test:ui, test:coverage)
npm run e2e            # Playwright (e2e:ui, e2e:debug, e2e:report)
```

## Variáveis de ambiente

A lista completa, com comentários, está em [`.env.example`](./.env.example).

| Variável | Onde | Uso |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | front + API | Projeto Supabase (a chave anon é pública; o acesso é controlado por RLS) |
| `VITE_DATA_PROVIDER` | front | `supabase` ou `mock` |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | front | Analytics (opcional) |
| `VITE_WHATSAPP_CHANNEL_URL`, `VITE_LIVEPIX_USERNAME` | front | Canal de WhatsApp e doações (opcionais) |
| `DEV_TRUST_SECRET` | API | Segredo HMAC dos trust tokens. Defina em produção |
| `DEV_AUDIT_TOKEN` (`GITHUB_PAT`, `GITHUB_TRUST_TOKEN`) | API | Token GitHub somente leitura para as checagens de reputação (opcional) |
| `DEV_AUDIT_SEED_USER` (`GITHUB_TRUST_ANCHOR`) | API | Usuário âncora do grafo de confiança |
| `PORT` | servidor Node | Porta do `server/index.ts` (padrão 3006) |

Variáveis com prefixo `VITE_` vão para o bundle do navegador. Nunca coloque segredos nelas.

## Arquitetura

```
api/
├── index.ts                  # composição do app Express (middlewares + routers)
└── _lib/                     # "_" impede a Vercel de tratar esses arquivos como funções
    ├── config.ts             # cliente Supabase e configuração de ambiente
    ├── cache.ts              # cache TTL em memória por instância
    ├── trust.ts              # trust token (HMAC), reputação no GitHub, helpers de autorização
    ├── http/middleware.ts    # CORS e normalização de caminho (rewrite /api/index?path=...)
    ├── jobs/                 # mapeamento de linhas e filtros de localização
    ├── companies/            # tipos, catálogo e armazenamento de sugestões
    ├── cvMatch.ts, learningPath.ts
    └── routes/               # jobs, auth, cvMatch, companies, suggestions, proxy
server/                       # servidor Node standalone (Docker): /health, /api e bundle estático
shared/data/                  # dados compartilhados entre API e front (catálogo de empresas)
src/
├── features/                 # jobs, companies, cvMatch, auth, donation
├── services/                 # fontes de dados (Supabase/mock), analytics, empresas, auth
├── components/, types/, utils/
supabase/schema.sql           # tabelas, índices, RLS e funções RPC
e2e/                          # testes Playwright
```

### Rotas da API

| Método | Rota | Descrição |
|---|---|---|
| GET/POST | `/api/jobs` | Lista paginada com filtros (`search`, `seniority`, `workModel`, `location`, `source`, `stack`, `page`, `pageSize`) |
| GET | `/api/jobs/stats` | Totais por modelo, senioridade e fonte |
| GET | `/api/jobs/popular-stacks` | Top 15 stacks |
| GET | `/api/jobs/:id` | Detalhe da vaga |
| POST | `/api/auth/verify-trust` | Valida o perfil (Utterances/GitHub) e emite o trust token |
| GET | `/api/auth/session` | Sessão a partir do trust token |
| POST | `/api/cv-match/analyze`, `/api/cv-match/learning-path` | CV Match e trilha de estudos (BYOK) |
| GET | `/api/companies` | Radar: catálogo + empresas do banco + sugestões |
| GET/POST | `/api/company-suggestions` | Lista ou cria sugestões da comunidade |
| POST | `/api/company-suggestions/:id/upvote` | Voto em sugestão |
| ALL | `/api/v1/*`, `/api/rest/v1/*` | Proxy para o PostgREST do Supabase |

Hoje, sem um trust token válido, a API **não retorna erro 401**:
- `/api/jobs` responde `200` com a lista vazia (`total: 0`);
- `/api/jobs/:id` responde `404`;
- o radar zera o `activeJobsCount`;
- o proxy devolve `[]` para consultas a `/jobs`.

O token é lido do header `x-trust-token`, da query `trust_token` ou, só em `/api/jobs`, do campo `trustToken` do corpo ou da query.

### Catálogo de empresas

O catálogo base fica **só** em `shared/data/monitoredCompanies.ts`:
- **API:** usa como reserva quando a tabela `companies` do Supabase está inacessível;
- **frontend:** carrega sob demanda (`import()`) apenas quando a API e o Supabase falham, então ele não entra no carregamento normal.

## Fluxo de contribuição

Issue → branch (`feat/#<id>-slug`, `fix/#<id>-slug`, `chore/#<id>-slug`) → commits semânticos (`tipo(escopo): resumo (Refs #<id>)`) → Pull Request. O merge na `main` dispara o semantic-release (veja [docs/RELEASE.md](./docs/RELEASE.md)).

Outros docs: [docs/SETUP.md](./docs/SETUP.md) · [docs/EXTENSIONS.md](./docs/EXTENSIONS.md)
