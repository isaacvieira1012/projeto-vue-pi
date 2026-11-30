# Back-end: infraestrutura, rotas e como rodar

API do **Gestão e Indicadores**, em Node.js + Express + PostgreSQL. Ela também serve o front em Vue
(build de `frontend/`, na pasta `frontend/dist`). Este guia cobre:

1. [Arquitetura](#1-arquitetura)
2. [Stack e dependências](#2-stack-e-dependências)
3. [Estrutura de pastas](#3-estrutura-de-pastas)
4. [Banco de dados](#4-banco-de-dados)
5. [Configuração (`.env`)](#5-configuração-env)
6. [Tutorial: subir o back-end do zero](#6-tutorial-subir-o-back-end-do-zero), incluindo o
   [script de população e o admin padrão](#61-script-de-população-npm-run-popular)
7. [Autenticação, perfis e dados pessoais](#7-autenticação-perfis-e-dados-pessoais)
8. [Padrões da API](#8-padrões-da-api)
9. [Rotas](#9-rotas)
10. [Importação de CSV](#10-importação-de-csv)
11. [Integração com o front em Vue (`frontend/`)](#11-integração-com-o-front-em-vue-frontend)
12. [Swagger](#12-swagger)
13. [Testes](#13-testes)
14. [Problemas comuns](#14-problemas-comuns)

A documentação interativa de todas as rotas fica em **http://localhost:3000/api/docs** depois que a API sobe.
O arquivo de origem é [docs/openapi.yaml](docs/openapi.yaml).

---

## 1. Arquitetura

```
 Navegador ──────────────► Express (src/app.js), porta 3000
   │                          │
   │ GET /, /inicio ...       ├─ express.static ──► ../frontend/dist (build do Vue; demais páginas → index.html)
   │ GET /api/docs            ├─ swagger-ui ──────► docs/openapi.yaml
   │                          │
   │ /api/* (JSON + cookie)   ├─ sessão (express-session + connect-pg-simple, tabela "sessao")
   │                          │
   │                          └─ rota ─► controller ─► service ─► repository ─► PostgreSQL (pg, SQL parametrizado)
   │                               │          │            │             │
   │                         permissão   req/res      regras de      único lugar
   │                         por perfil  → JSON       negócio,       com SQL
   │                                                  validação,
   │                                                  transações,
   │                                                  auditoria
```

- **Mesma origem:** a API serve o front, então o cookie de sessão funciona sem CORS (`sameSite=lax`).
- **Camadas:** a rota só define caminho e permissão. O controller só traduz a requisição. O service tem as regras.
  O repository tem o SQL. Não escreva SQL fora de `src/repositories/`.
- **Transações:** operações que gravam em mais de uma tabela usam `comTransacao()` ([src/config/database.js](src/config/database.js)).
- **Auditoria:** toda escrita grava em `log_auditoria`, dentro da mesma transação ([src/utils/auditoria.js](src/utils/auditoria.js)).
- **Erros:** qualquer erro chega ao [src/middlewares/erros.js](src/middlewares/erros.js), que responde no formato
  padrão sem expor stack nem SQL.

## 2. Stack e dependências

| Parte | Escolha |
|---|---|
| Runtime | Node.js **20+** (testado no 26) |
| Servidor | Express 4 |
| Banco | PostgreSQL **15+** (testado no 16), driver `pg` |
| Sessão | `express-session` + `connect-pg-simple` (sessões guardadas no Postgres) |
| Upload | `multer` (só na rota `/api/importar-csv`, em memória, até 10 MB) |
| Documentação | `swagger-ui-express` + `yaml` (lê `docs/openapi.yaml`) |
| Config | `dotenv` |
| Testes | Jest + Supertest, num banco de teste separado |
| Senhas | `crypto.scrypt` nativo do Node (sem biblioteca) |

## 3. Estrutura de pastas

```
backend/
  docs/openapi.yaml       especificação OpenAPI 3 (Swagger)
  migrations/             001–012 e 016–019, aplicadas em ordem (001 = banco v3; 013–015 reservadas no plano)
  scripts/
    popular.js            npm run popular: migrations + admin padrão + dados de exemplo (desenvolvimento)
    criar-admin.js        cria o admin a partir do .env (produção)
    dados-exemplo.js      só os dados fictícios (usado pelo popular.js)
    dados-telas.js        registros dos protótipos de Usuários, Visitas e Unidades (usado pelo popular.js)
  src/
    app.js                monta o Express (estático, docs, sessão, rotas, erros)
    server.js             conecta no banco e sobe o servidor
    config/               env.js (variáveis), database.js (pool e transação), sessao.js
    routes/               um arquivo por módulo: caminhos e permissões
    controllers/          requisição → service → resposta
    services/             regras de negócio
    repositories/         SQL
    middlewares/          autenticacao.js (autenticar/permitir), erros.js
    utils/                validação, CPF, CSV, paginação, período, dashboard, auditoria, senha
  tests/
    unit/                 regras puras
    integration/          rotas + banco de teste
    helpers/              fábricas de dados, mock de login, recriação do banco
```

## 4. Banco de dados

O banco é criado **somente pelas migrations** de `backend/migrations/`. Não use o `script.sql.sql` da raiz,
porque ele diverge das migrations e quebra o login.

| Migration | O que faz |
|---|---|
| 001 | Esquema base (banco v3): todas as tabelas principais |
| 002 | Os 4 perfis (`admin`, `supervisor`, `operador`, `visualizador`) |
| 003 | `usuario.status` (`ativo`/`inativo`/`pendente`) |
| 004 | Tabela `sessao` (connect-pg-simple) |
| 005 | `unidade.status` (`ativa`/`em_manutencao`/`inativa`) |
| 006 | `beneficiario_projeto` (vínculo com histórico de entrada e saída) |
| 007 | `beneficiario.criado_em` |
| 008 | Atividade com `data` obrigatória e `turno` |
| 009 | Tipo e status da visita |
| 010 | Campos opcionais da refeição (beneficiários atendidos, desperdício) |
| 011 | Status das reservas de espaço e valores fixos de espaço |
| 012 | Índices para filtros e dashboards (P11): 14 índices em datas, unidades e chaves estrangeiras |
| 016 | `unidade.criado_em` (gráfico "Evolução de unidades"). 013–015 estão reservadas no plano do grupo |
| 017 | `patrimonio.criado_em` (gráfico "Evolução do total de patrimônios" e cadastros na tabela do Dashboard Patrimônio) |
| 018 | `refeicao.producao_kg`, opcional (base do desperdício em %) |
| 019 | Arquivos CSV no banco: `relatorio.conteudo` (relatórios exportados) e `importacao_csv.arquivo` (original importado) |

Tabelas: `perfil`, `usuario`, `sessao`, `recuperacao_senha`, `log_auditoria`, `unidade`, `espaco`,
`utilizacao_espaco`, `patrimonio`, `movimentacao_patrimonio`, `projeto`, `categoria`, `projeto_categoria`,
`historico_projeto`, `atividade`, `beneficiario`, `beneficiario_projeto`, `atendimento`, `frequencia`,
`voluntario`, `participacao_voluntario`, `visita`, `refeicao`, `importacao_csv`, `relatorio` (CSVs exportados), `indicador`
e `resultado_indicador` (estas duas sem uso: os indicadores são calculados na hora pelos dashboards).

**Chegou uma migration nova e o seu banco já existe?** O `npm run popular` só aplica migrations num banco vazio.
Aplique só as novas (exemplo da 016), sem perder dados:

```bash
psql -U postgres -d gestao_indicadores -f migrations/012_indices.sql
psql -U postgres -d gestao_indicadores -f migrations/016_unidade_criado_em.sql
psql -U postgres -d gestao_indicadores -f migrations/017_patrimonio_criado_em.sql
psql -U postgres -d gestao_indicadores -f migrations/018_refeicao_producao_kg.sql
psql -U postgres -d gestao_indicadores -f migrations/019_relatorios_arquivos.sql
```

Ou recrie tudo do zero com `npm run popular -- --recriar` (apaga o banco). O banco de teste é recriado a cada `npm test`.

Valores de status e listas fixas: [CONTRIBUTING.md](../CONTRIBUTING.md#status-padronizados).

## 5. Configuração (`.env`)

Copie `backend/.env.example` para `backend/.env` e preencha. O `.env` nunca vai para o Git.

| Variável | Obrigatória | Padrão | Para que serve |
|---|---|---|---|
| `PORT` | não | `3000` | Porta da API |
| `NODE_ENV` | não | `development` | `production` liga cookie `secure` e esconde o link de recuperação do log |
| `DATABASE_URL` | **sim** | — | `postgres://usuario:senha@localhost:5432/gestao_indicadores` |
| `DATABASE_URL_TEST` | para testes | — | Banco separado, **precisa terminar em `_test`** (é apagado a cada `npm test`) |
| `SESSION_SECRET` | **sim** | — | Valor aleatório longo. A API não sobe com o valor de exemplo |
| `SESSION_TIMEOUT_MINUTES` | não | `30` | Minutos **sem uso** até a sessão expirar |
| `RESET_TOKEN_EXPIRES_MINUTES` | não | `60` | Validade do link de recuperação de senha |
| `APP_URL` | não | `http://localhost:PORT` | Endereço público (vai no link de recuperação) |
| `FRONTEND_DIR` | não | `../frontend/dist` | Pasta do build do front servida pela API, relativa a `backend/` |
| `ADMIN_NOME`, `ADMIN_EMAIL`, `ADMIN_SENHA` | só no `criar-admin` | — | Admin de produção. Em desenvolvimento, use o admin padrão do `npm run popular` |
| `SENHA_DEMO` | não | `Demo2026x` | Senha dos usuários de demonstração do `npm run popular` |

Gerar um `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 6. Tutorial: subir o back-end do zero

### Pré-requisitos

- [Node.js 20+](https://nodejs.org)
- [PostgreSQL 15+](https://www.postgresql.org/download/) rodando, com `psql` e `createdb` no PATH
  (no Windows ficam em `C:\Program Files\PostgreSQL\<versão>\bin`)

No PowerShell, se o `npm` for bloqueado pela política de scripts, use `npm.cmd`.

### Passo a passo

**1. Instale as dependências**

```bash
cd backend
npm install
```

**2. Crie o `.env`**

```bash
cp .env.example .env          # PowerShell: Copy-Item .env.example .env
```

Preencha `DATABASE_URL`, `DATABASE_URL_TEST` e `SESSION_SECRET` (veja a [seção 5](#5-configuração-env)).

**3. Crie os dois bancos**

```bash
createdb -U postgres gestao_indicadores
createdb -U postgres gestao_indicadores_test
```

**4. Popule o banco (migrations + admin padrão + dados de exemplo)**

```bash
npm run popular
```

Um comando faz tudo: aplica as migrations, cria a conta **admin padrão** e carrega os dados de exemplo.
Os detalhes e as opções estão na [seção 6.1](#61-script-de-população-npm-run-popular).

O banco de teste **não** precisa disso: o `npm test` recria o banco sozinho.

**5. Suba a API**

```bash
npm run dev      # reinicia ao salvar
npm start        # sem reinício automático
```

O terminal mostra `API rodando em http://localhost:3000`. Abra:

| Endereço | O que é |
|---|---|
| http://localhost:3000/ | Landing page do front (`pages/index.html`) |
| http://localhost:3000/login.html | Login |
| http://localhost:3000/api/health | `{"status":"ok"}` |
| http://localhost:3000/api/docs | Swagger |

Entre com o admin padrão: **`admin@gestao.local`**, senha **`Admin@2026`**.

**6. Confira se está tudo certo**

```bash
npm test
```

Todos os testes devem passar (723 na versão atual).

### 6.1 Script de população (`npm run popular`)

Arquivo: [scripts/popular.js](scripts/popular.js). Ele só roda fora de produção (com `NODE_ENV=production`,
recusa, porque o admin padrão tem senha conhecida) e mostra no fim as contas para entrar.

**O que ele faz, em ordem:**

1. **Esquema:** se o banco está vazio, aplica todas as migrations de `migrations/` em ordem. Se o esquema já
   existe, não mexe nele.
2. **Admin padrão:** cria a conta abaixo. Se o e-mail já existe, garante perfil `admin`, status `ativo` e a
   senha padrão. Serve também para recuperar o acesso se alguém trocar a senha e esquecer.
3. **Dados de exemplo:** carrega dados fictícios **só se o banco ainda não tem projetos**. Rodar de novo
   não duplica nada.
4. **Dados das telas:** garante os registros que aparecem nos protótipos das telas Usuários, Dashboard Visitas e
   Dashboard Unidades ([scripts/dados-telas.js](scripts/dados-telas.js)). Roda sempre e nunca duplica:
   - 12 usuários `@empresa.com` (João Silva, Maria Alves, Carlos Souza, Ana Ferreira, Rafael Lima e os
     responsáveis das visitas e das movimentações), com as datas de cadastro e de último acesso do protótipo,
     senha `Demo2026x`;
   - 12 unidades (10 ativas, 1 em manutenção, 1 inativa), com datas de cadastro que desenham a curva "Evolução
     de unidades" (9 em maio, 12 em outubro de 2026);
   - as 3 movimentações de outubro de 2026 (Centro atualizada, Norte em manutenção, Sul cadastrada);
   - as 5 visitas da tabela (Família Silva, Escola Municipal Sol, Família Alves, Centro Comunitário Esperança,
     UBS Vila Nova).
   - **Atendimentos, Frequência e Beneficiário:** "Projeto A", "Projeto B" e "Projeto C"; os beneficiários das tabelas
     (Maria Silva, João Pereira, Ana Alves, Maria da Silva, João Gomes, Luisa Arrais, com CPFs válidos gerados);
     os 3 atendimentos de 17 a 20/11/2025; as chamadas de 13 a 15/10/2025 com 100%, 95% e 80% de presença;
   - **Início:** os projetos da tabela (Projeto de inclusão social, Campanha de Saúde Comunitária, Ação Educacional,
     Projeto Jovem Aprendiz). A tabela da API lista só os **em andamento**, então os pendentes e concluídos não aparecem;
   - **Voluntários:** Lucas Pereira, Júlia Mendes e Rodrigo Alves (sem unidade: o campo não existe no banco);
   - **Espaços:** Auditório Principal, Sala de Reunião 02 e Sala de Aula 04 e as 3 reservas de 24 a 28/10/2026;
   - **Refeições:** as 3 linhas da tabela (28, 26 e 24/10/2026) na Unidade Leste, com produção e desperdício
     (Desperdício % = 3,2% filtrando a Unidade Leste em outubro de 2026). Os dados de exemplo também têm `producao_kg`;
   - **Patrimônio:** PAT-215 Notebook Dell (em manutenção), PAT-214 Projetor Epson (transferido para o Auditório
     Principal) e PAT-213 Mesa de Reunião (cadastrada em 24/10/2026 por Ana Souza);
   - **Histórico:** não tem registros próprios; compara os meses com os dados acima e os de exemplo.

   Os números grandes dos protótipos (1.248 atendimentos, 92% de presença...) não são inseridos: os cards mostram as
   contagens reais do banco. Os registros com data de 2025 aparecem escolhendo um período que os inclua.

**Contas criadas:**

| Perfil | E-mail | Senha |
|---|---|---|
| **admin (padrão)** | **`admin@gestao.local`** | **`Admin@2026`** |
| supervisor | `supervisor@demo.local` | `Demo2026x` |
| operador | `operador@demo.local` | `Demo2026x` |
| visualizador | `visualizador@demo.local` | `Demo2026x` |
| (pendente) | `pendente@demo.local` | `Demo2026x`, mas só entra depois que o admin aprova na tela Usuários |

A senha dos usuários de demonstração pode ser trocada com a variável `SENHA_DEMO` (ex.:
`SENHA_DEMO=OutraSenha1 npm run popular`; no PowerShell, `$env:SENHA_DEMO="OutraSenha1"; npm.cmd run popular`).

**Dados de exemplo:** 3 unidades (Centro, Norte e Sul) com 9 espaços, 5 categorias, 6 projetos com atividades,
40 beneficiários com vínculos, cerca de 1000 registros de frequência, cerca de 210 atendimentos, 70 visitas, cerca de 390
refeições, 27 bens com movimentações, cerca de 200 reservas de espaços e 15 voluntários com cerca de 100 participações,
espalhados pelos últimos 6 meses. Os nomes são inventados e os CPFs são gerados pela regra dos dígitos
verificadores (não são de pessoas reais). A semente é fixa: toda execução gera os mesmos dados.

**Opções:**

| Comando | O que faz |
|---|---|
| `npm run popular` | Banco vazio: faz tudo. Banco com dados: só garante o admin padrão |
| `npm run popular -- --limpar` | Apaga os dados de negócio (unidades, projetos, beneficiários, registros, auditoria...) e carrega de novo. **Usuários ficam** |
| `npm run popular -- --recriar` | **Apaga o banco inteiro** (schema `public`), reaplica as migrations e carrega tudo. Use quando o banco estiver bagunçado |
| `npm run popular -- --so-admin` | Só cria ou reativa o admin padrão, sem dados de exemplo |

O `--` antes da opção é obrigatório: é ele que passa a opção do `npm` para o script.

Saída esperada num banco novo:

```
Banco: gestao_indicadores
Banco vazio: aplicando 12 migrations...
Admin padrão criado.
Dados de exemplo criados: 3 unidades, 6 projetos, 40 beneficiários, 1004 registros de frequência, 211 atendimentos, ...

Pronto. Contas para entrar:
  admin        admin@gestao.local         senha: Admin@2026
  supervisor   supervisor@demo.local      senha: Demo2026x
  ...
```

> **Produção:** não use o `popular`. Aplique as migrations e crie o admin com o `npm run criar-admin`, que lê
> `ADMIN_NOME`, `ADMIN_EMAIL` e `ADMIN_SENHA` do `.env` (apague `ADMIN_SENHA` depois). O script antigo de
> dados, `npm run dados-exemplo` (exige `SENHA_DEMO` e um admin já criado), continua funcionando sozinho.

## 7. Autenticação, perfis e dados pessoais

- **Login:** `POST /api/auth/login` com `{ email, senha }` cria a sessão e devolve o cookie `gi.sid`
  (HttpOnly, SameSite=Lax). Nas chamadas seguintes o navegador manda o cookie sozinho, porque é a mesma origem.
- **Expiração:** a sessão expira após `SESSION_TIMEOUT_MINUTES` **sem uso**. Cada requisição renova o prazo.
- **Bloqueio:** depois de 5 erros de login em 15 minutos, a resposta é `429`.
- **Cadastro público:** a conta entra como `pendente` e só entra no sistema depois que um admin aprova
  escolhendo o perfil.
- **Recuperação de senha:** ainda não há envio de e-mail. Em desenvolvimento, o link aparece no terminal da API.

| Perfil | Pode |
|---|---|
| `admin` (A) | Tudo, inclusive usuários, unidades e CPF completo |
| `supervisor` (S) | Cadastros, correções, importação e histórico; CPF mascarado |
| `operador` (O) | Registros do dia a dia; só corrige o que é seu (visitas, reservas) |
| `visualizador` (V) | Só leitura de dashboards e cadastros sem dados pessoais |

Regras de dados pessoais:

- O CPF só sai completo para o admin. Para os outros perfis sai como `***.456.789-**`.
- O visualizador não acessa beneficiários, atendimentos, frequência, visitas e voluntários. Nos dashboards,
  as colunas com nome e CPF somem para ele.

## 8. Padrões da API

```jsonc
// item (200/201)
{ "dados": { ... } }

// lista (200), com ?pagina=1&por_pagina=20 (máximo 100)
{ "dados": [ ... ], "paginacao": { "pagina": 1, "por_pagina": 20, "total": 57 } }

// erro (4xx/5xx): todos os campos inválidos voltam juntos
{ "erro": { "codigo": "VALIDACAO", "mensagem": "Dados inválidos",
            "campos": { "data_fim": "não pode ser antes de data_inicio" } } }
```

| HTTP | `codigo` | Quando |
|---|---|---|
| 400 | `VALIDACAO` | Campo inválido, JSON malformado, transição de status proibida |
| 401 | `NAO_AUTENTICADO` | Sem sessão ou sessão vencida |
| 403 | `SEM_PERMISSAO`, `CONTA_PENDENTE`, `CONTA_INATIVA` | Perfil sem acesso; conta pendente ou inativa no login |
| 404 | `NAO_ENCONTRADO` | Registro ou rota `/api` inexistente |
| 409 | `CONFLITO` | Registro repetido, vínculo, regra de negócio |
| 413 | `CORPO_MUITO_GRANDE` | Corpo ou arquivo acima do limite |
| 429 | `MUITAS_TENTATIVAS` | Limite de tentativas |
| 500 | `ERRO_INTERNO` | Erro inesperado (o detalhe fica só no log do servidor) |

Outras convenções:

- **Datas** no formato `AAAA-MM-DD`. Os filtros `data_inicio` e `data_fim` são inclusivos.
- **Edição (PUT):** mande sempre os campos **obrigatórios**, mesmo os que não mudaram (sem eles → 400). Campo
  **opcional** ausente mantém o valor; `null` apaga. Os obrigatórios de cada rota estão no Schema do Swagger.
- **Nada é apagado:** registros com vínculos são inativados por mudança de status. Bens saem por movimentação de baixa.
- **Dashboards:** `GET /api/dashboard/<modulo>?data_inicio=&data_fim=&unidade_id=` devolvem
  `{ periodo, atualizado_em, sem_dados, kpis, graficos, tabela }`. Sem período, vale o mês corrente. Sem dados,
  devolvem listas vazias e `null`, **nunca valores inventados**.

## 9. Rotas

Todas as rotas exigem sessão, exceto as marcadas como **público**. Perfis: **A**dmin, **S**upervisor,
**O**perador, **V**isualizador. O corpo de cada rota e os exemplos estão no Swagger.

### Sistema e documentação

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/health` | público | Saúde da API |
| GET | `/api/docs` | público | Swagger UI |
| GET | `/api/docs/openapi.json` | público | Especificação OpenAPI em JSON |
| GET | `/sair.html` (ou `/pages/sair.html`) | público | Link "Sair" do menu: encerra a sessão e redireciona para a página inicial (`/`) |

### Autenticação e conta

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| POST | `/api/auth/login` | público | `{ email, senha }` → usuário + cookie |
| POST | `/api/auth/logout` | sessão | Encerra a sessão → 204 |
| GET | `/api/auth/sessao` | sessão | Usuário logado (401 = voltar para o login) |
| POST | `/api/auth/cadastro` | público | `{ nome, email, senha }` → conta `pendente` |
| POST | `/api/auth/recuperar-senha` | público | `{ email }` → sempre 202 |
| POST | `/api/auth/redefinir-senha` | público | `{ token, nova_senha }` → 204 |
| PUT | `/api/auth/sessao/usuario` | sessão | Alterar o próprio nome |
| PUT | `/api/auth/sessao/senha` | sessão | `{ senha_atual, nova_senha }` → 204 |

### Usuários

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/perfis` | sessão | Os 4 perfis |
| GET | `/api/usuarios` | A | Lista (filtros: `busca` = nome ou e-mail, `nome`, `email`, `perfil`, `status`, `ordenar`), com `criado_em` e `ultimo_acesso` |
| GET | `/api/usuarios/:id` | A | Detalhe |
| POST | `/api/usuarios` | A | `{ nome, email, perfil, senha_provisoria }` → conta ativa |
| PUT | `/api/usuarios/:id` | A | `{ nome, email, perfil }` |
| PATCH | `/api/usuarios/:id/status` | A | `{ status: ativo \| inativo }` |
| POST | `/api/usuarios/:id/aprovar` | A | `{ perfil }`: aprova um cadastro pendente |

### Unidades

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/unidades` | A S O V | Lista sem as inativas (filtros: `nome`, `status`) |
| GET | `/api/unidades/:id` | A S O V | Detalhe |
| POST | `/api/unidades` | A | `{ nome, endereco }` |
| PUT | `/api/unidades/:id` | A | Edita nome e endereço |
| PATCH | `/api/unidades/:id/status` | A | `{ status: ativa \| em_manutencao \| inativa }` |

### Projetos, atividades e categorias

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/projetos` | A S O V | Lista com filtros (`nome`, `codigo`, `unidade_id`, `status`, `categoria_id`, período, `ordenar`) |
| GET | `/api/projetos/:id` | A S O V | Detalhe com categorias e resumo |
| POST | `/api/projetos` | A S | Cria (status inicial `pendente`) |
| PUT | `/api/projetos/:id` | A S | Edita (não muda o status) |
| PATCH | `/api/projetos/:id/status` | A S | `{ status, motivo }` com transições controladas |
| GET | `/api/projetos/:id/historico` | A S O V | Alterações do projeto |
| GET | `/api/projetos/:id/atividades` | A S O V | Atividades do projeto |
| POST | `/api/projetos/:id/atividades` | A S O | `{ nome, data, turno }` |
| GET | `/api/atividades/:id` | A S O V | Detalhe da atividade |
| PUT | `/api/atividades/:id` | A S O | Edita nome, data e turno |
| PATCH | `/api/atividades/:id/status` | A S O | `{ concluida: true \| false }` |
| GET | `/api/categorias` | A S O V | Lista |
| POST | `/api/categorias` | A | `{ nome }` |

### Beneficiários

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/beneficiarios` | A S O | Lista (padrão: ativos). Filtros: `nome`, `status`, `projeto_id`, `cpf` (só admin) |
| GET | `/api/beneficiarios/dashboard` | A S O | **Resumo no formato da tela estática** (`?dias=30\|60\|90`, ver a [seção 11](#11-integração-com-o-frontendestatico)) |
| GET | `/api/beneficiarios/:id` | A S O | Detalhe com idade e vínculos |
| GET | `/api/beneficiarios/:id/historico` | A S O | Linha do tempo de atendimentos e frequências |
| POST | `/api/beneficiarios` | A S O | `{ nome, cpf?, data_nascimento?, contato? }` |
| PUT | `/api/beneficiarios/:id` | A S | Edita (só o admin altera o CPF) |
| PATCH | `/api/beneficiarios/:id/status` | A S | `{ status: ativo \| inativo }` |
| POST | `/api/beneficiarios/:id/projetos` | A S | `{ projeto_id, data_entrada }`: vincula |
| PATCH | `/api/beneficiarios/:id/projetos/:projetoId` | A S | `{ data_saida }`: encerra o vínculo |

### Atendimentos e frequência

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/atendimentos` | A S O | Lista com filtros |
| GET | `/api/atendimentos/:id` | A S O | Detalhe + correções |
| POST | `/api/atendimentos` | A S O | Registra |
| PUT | `/api/atendimentos/:id` | A S | Corrige |
| PATCH | `/api/atendimentos/:id/status` | A S | `{ situacao, motivo }` |
| GET | `/api/frequencia` | A S O | Lista com filtros; com `?atividade_id=` é a chamada da atividade, em ordem de nome |
| GET | `/api/frequencia/:id` | A S O | Detalhe + correções |
| POST | `/api/frequencia` | A S O | Chamada em lote `{ atividade_id, registros: [...] }`, tudo ou nada |
| PUT | `/api/frequencia/:id` | A S | Corrige status e justificativa |

### Patrimônio

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/patrimonio` | A S O V | Lista (padrão: sem os baixados) |
| GET | `/api/patrimonio/:id` | A S O V | Detalhe + 5 últimas movimentações |
| POST | `/api/patrimonio` | A S | Cadastra (`em_uso`) |
| PUT | `/api/patrimonio/:id` | A S | Edita nome, categoria, estado e data de aquisição |
| GET | `/api/patrimonio/:id/movimentacoes` | A S O V | Movimentações |
| POST | `/api/patrimonio/:id/movimentacoes` | A S | `transferencia`, `manutencao`, `retorno_manutencao` ou `baixa` |

### Visitas e refeições

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/visitas` | A S O | Lista com filtros |
| GET | `/api/visitas/:id` | A S O | Detalhe + correções |
| POST | `/api/visitas` | A S O | Agenda ou registra |
| PUT | `/api/visitas/:id` | A S | Edita |
| PATCH | `/api/visitas/:id/status` | A S O | `{ status, resultado, observacoes, motivo }` (o operador só nas próprias) |
| GET | `/api/refeicoes` | A S O V | Lista com filtros |
| GET | `/api/refeicoes/:id` | A S O V | Detalhe + correções |
| POST | `/api/refeicoes` | A S O | Registra (uma por unidade, data e tipo) |
| PUT | `/api/refeicoes/:id` | A S | Corrige |

### Espaços e reservas

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/espacos` | A S O V | Lista |
| GET | `/api/espacos/:id` | A S O V | Detalhe |
| POST | `/api/espacos` | A S | Cadastra |
| PUT | `/api/espacos/:id` | A S | Edita |
| PATCH | `/api/espacos/:id/status` | A S | `{ situacao }` |
| POST | `/api/espacos/:id/utilizacoes` | A S O | Reserva (sem conflito de horário) |
| GET | `/api/espacos/utilizacoes` | A S O V | Reservas (todas, ou de um espaço com `?espaco_id=`) |
| PUT | `/api/espacos/utilizacoes/:utilizacaoId` | A S O | Corrige a reserva (o operador só as próprias) |
| PATCH | `/api/espacos/utilizacoes/:utilizacaoId/status` | A S O | `{ status, qtd_participantes }` |

### Voluntários

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/voluntarios` | A S O | Lista com filtros |
| GET | `/api/voluntarios/:id` | A S O | Detalhe |
| POST | `/api/voluntarios` | A S O | Cadastra |
| PUT | `/api/voluntarios/:id` | A S | Edita |
| PATCH | `/api/voluntarios/:id/status` | A S | `{ situacao: ativo \| inativo \| em_validacao }` |
| GET | `/api/voluntarios/:id/participacoes` | A S O | Participações |
| POST | `/api/voluntarios/:id/participacoes` | A S O | `{ atividade_id, data, horas }` |
| PUT | `/api/voluntarios/:id/participacoes/:participacaoId` | A S | Corrige uma participação |

### Importação de CSV

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| POST | `/api/importar-csv` | A S | **Formulário do front:** `multipart/form-data` com `arquivo` e `tabela` (e `previa=true` opcional) |
| GET | `/api/importacao/tabelas` | A S | Tabelas aceitas e as colunas de cada uma |
| GET | `/api/importacao` | A S | Histórico (filtros: `tabela`, `status`), com `tem_arquivo` |
| GET | `/api/importacao/:id/arquivo` | A S | Baixa o arquivo original enviado (o supervisor, só os que ele enviou) |

### Relatórios (exportar CSV)

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/relatorios/tipos` | A S O V | O que o perfil pode exportar, com colunas e filtros |
| POST | `/api/relatorios` | A S O V | `{ tipo, data_inicio, data_fim, unidade_id, projeto_id, colunas, nome }`: gera e guarda o CSV |
| GET | `/api/relatorios` | A S O V | Relatórios gerados (cada um vê os próprios; o admin, todos) |
| GET | `/api/relatorios/:id` | A S O V | O relatório + as primeiras 20 linhas (`previa`) |
| GET | `/api/relatorios/:id/arquivo` | A S O V | Baixa o CSV guardado |

### Dashboards e auditoria

| Método | Caminho | Acesso | Descrição |
|---|---|---|---|
| GET | `/api/dashboard/inicio` | A S O V | KPIs gerais com comparação com o período anterior |
| GET | `/api/dashboard/institucional` | A S O V | Visão institucional |
| GET | `/api/dashboard/{atendimentos, frequencia, beneficiarios, patrimonio, visitas, refeicoes, espacos, voluntarios, unidades}` | A S O V | Um dashboard por módulo. `unidades`: status de hoje, evolução mensal (6 meses) e movimentações do período |
| GET | `/api/historico/meses` | A S O V | Tela Histórico: cada mês do ano como `enviado`, `pendente` ou `futuro` (`?ano=&unidade_id=`) |
| GET | `/api/historico/comparativo` | A S O V | Tela Histórico: indicadores de dois meses lado a lado (`?mes_a=AAAA-MM&mes_b=AAAA-MM&unidade_id=`) |
| GET | `/api/auditoria` | A S | Quem fez o quê e quando (sem período: últimos 30 dias) |
| GET | `/api/auditoria/:id` | A S | Um registro com `antes` e `depois` |

**Campos dos dashboards para os protótipos das telas** (além dos que cada dashboard já tinha):

| Tela | Rota | O que usar |
|---|---|---|
| Atendimentos | `/api/dashboard/atendimentos` | KPIs `registrados` (todas as situações), `concluidos`, `em_andamento`, `so_pendentes`, `cancelados`; gráficos `por_mes` e `por_situacao`; tabela dos últimos atendimentos |
| Início | `/api/dashboard/inicio` | KPIs `projetos_ativos`, `atendimentos`, `beneficiarios_atendidos` (+ `horas_voluntariado`); gráficos `atendimentos_por_mes` e `projetos_por_categoria`; tabela de projetos em andamento (iguais ao Institucional) |
| Espaços | `/api/dashboard/espacos` | KPIs `total_espacos`, `livres_hoje`, `reservados_hoje`, `em_manutencao` (livres + reservados + manutenção = total); gráficos `espacos_por_tipo` e `taxa_ocupacao_por_mes`; "Últimas reservas" = `GET /api/espacos/utilizacoes` |
| Voluntários | `/api/dashboard/voluntarios` | KPIs `total_voluntarios`, `voluntarios_ativos`, `participantes_no_periodo` ("Em atividades"), `inativos`; gráficos `por_area_atuacao` e `ativos_por_mes`; "Últimos cadastrados" = `GET /api/voluntarios?ordenar=recentes` |
| Refeições | `/api/dashboard/refeicoes` | KPIs `refeicoes_servidas`, `beneficiarios_atendidos`, `media_por_dia` ("Média diária"), `desperdicio_percentual` ("Desperdício %"); gráficos `por_tipo` e `evolucao` (6 meses); tabela com `responsavel`. O protótipo tem uma coluna Status, mas refeição não tem status: a coluna sai da tela |
| Patrimônio | `/api/dashboard/patrimonio` | KPIs `total_patrimonios` ("Patrimônios", inativos incluídos), `em_uso`, `em_manutencao`, `baixados` ("Inativos"); gráficos `patrimonios_por_categoria` e `evolucao_total` (6 meses); tabela com `descricao` (texto pronto) e `situacao` (Status) |
| Histórico | `/api/historico/meses` e `/api/historico/comparativo` | "Meses enviados" e o comparativo: cards com `valor_a`, `valor_b` e `variacao`; "Comparativo por categoria" = `por_categoria`; "Resumo da comparação" = a lista `indicadores` |

- **Desperdício %** = soma de `desperdicio_kg` ÷ soma de `producao_kg` × 100, só nos registros com os dois campos
  (migration 018). Sem nenhum, `null`. `producao_kg` é opcional, e o desperdício não pode passar da produção.
- **Evolução do total de patrimônios**: um bem conta a partir da data de aquisição; sem ela, a partir do cadastro
  (`patrimonio.criado_em`, migration 017). Inativos contam, como no card "Patrimônios".
- **Tabela do Patrimônio**: além das movimentações, traz os cadastros do período (`tipo` = `cadastro`, "Novo patrimônio
  cadastrado no sistema."), com quem cadastrou (pelo `log_auditoria`).
- **Mês enviado** (Histórico): o mês tem pelo menos um registro de atendimento, frequência, refeição ou visita. A regra
  fica em `MODULOS_DO_MES`, em `services/historico.js`. `GET /api/auditoria` continua existindo (quem fez o quê),
  mas a tela Histórico do protótipo é o comparativo.
- **Projetos ativos no mês** (Histórico): em andamento ou concluídos, com vigência (`data_inicio`–`data_fim`) que
  encosta no mês. **Frequência média**: presenças ÷ registros de frequência do mês, de 0 a 100; a variação vem em
  pontos percentuais.
- **Taxa de ocupação** = horas reservadas (confirmadas ou realizadas) ÷ (espaços não inativos × dias úteis do mês × 10 h).
  As 10 h por dia útil (08h–18h) ficam na constante `HORAS_DISPONIVEIS_POR_DIA_UTIL` de `services/espacos.js`.
- **Voluntários ativos por mês**: a situação no fim de cada mês é reconstruída pelo histórico de trocas de situação
  (`log_auditoria`). Quem nunca trocou conta com a situação atual.
- **Ainda sem dado no banco** (decisão do grupo): "Horas de atendimento" (Início e Histórico, sempre `null`) e
  "Unidades" na tabela de Voluntários.

## 10. Importação de CSV

Cada linha passa pelo mesmo `criar` do módulo dono, com as mesmas regras de um cadastro digitado.
A importação é **tudo ou nada**:

1. O arquivo é lido em UTF-8 (com fallback para Latin-1, o formato que o Excel costuma salvar). O separador
   (`;`, `,` ou tab) é detectado automaticamente. Aspas seguem o padrão RFC 4180.
2. O cabeçalho é comparado sem acento e sem diferenciar maiúsculas (`Data Nascimento` vira `data_nascimento`).
   Coluna desconhecida ou obrigatória ausente → 400 antes de processar qualquer linha.
3. As chaves naturais viram ids: `unidade` (nome), `projeto_codigo`, `beneficiario_cpf`, `responsavel_email`.
4. As datas aceitam `AAAA-MM-DD` ou `DD/MM/AAAA`. O desperdício aceita vírgula decimal (`3,5`).
5. Todas as linhas rodam numa única transação, cada uma num SAVEPOINT. Se qualquer linha falhar, nada é
   gravado, e a resposta (400) lista os erros como `linha_<n>.<coluna>`.
6. Toda tentativa de importação fica em `importacao_csv` (`concluida` ou `falhou`) e em `log_auditoria`.
   A prévia não grava nada.

Limites: 10 MB e 5000 linhas por arquivo.

| `tabela` (singular ou plural) | Colunas aceitas (**obrigatórias** em negrito) |
|---|---|
| `beneficiario` / `beneficiarios` | **nome**, data_nascimento, cpf, contato |
| `visita` / `visitas` | **unidade ou unidade_id**, **data**, **tipo**, **visitado**, **finalidade**, observacoes, resultado, status |
| `refeicao` / `refeicoes` | **unidade ou unidade_id**, **data**, **tipo_refeicao**, **quantidade_servida**, beneficiarios_atendidos, desperdicio_kg, producao_kg |
| `atendimento` / `atendimentos` | **beneficiario_id ou beneficiario_cpf**, **unidade ou unidade_id**, **data**, **tipo**, **situacao**, projeto_codigo ou projeto_id, observacoes |
| `frequencia` | **atividade_id**, **beneficiario_id ou beneficiario_cpf**, **status**, justificativa |
| `projeto` / `projetos` | **codigo**, **nome**, **unidade ou unidade_id**, **responsavel_email ou responsavel_id**, **data_inicio**, descricao, objetivos, data_fim, status |
| `voluntario` / `voluntarios` | **nome**, cpf, telefone, email, area_atuacao, disponibilidade |
| `patrimonio` | **codigo**, **nome**, **estado_conservacao**, **unidade ou unidade_id**, categoria, espaco_id, data_aquisicao |
| `unidade` / `unidades` (**só admin**) | **nome**, endereco |

Em visitas, refeições, atendimentos e frequência, o responsável é sempre quem importa.

Exemplo (`beneficiarios.csv`):

```csv
nome;data_nascimento;cpf;contato
Maria Souza;09/04/2012;529.982.247-25;(88) 99999-0000
João Lima;;;
```

```bash
# prévia (valida sem gravar)
curl -b cookies.txt -F tabela=beneficiarios -F previa=true -F arquivo=@beneficiarios.csv http://localhost:3000/api/importar-csv
# importação (tudo ou nada)
curl -b cookies.txt -F tabela=beneficiarios -F arquivo=@beneficiarios.csv http://localhost:3000/api/importar-csv
```

**Arquivo original guardado (migration 019).** Toda importação, concluída ou que falhou, guarda os bytes do arquivo
enviado em `importacao_csv.arquivo`. `GET /api/importacao/:id/arquivo` devolve o mesmo arquivo. O supervisor baixa só
os que ele enviou; o admin baixa todos, porque o arquivo pode ter CPF completo. As importações anteriores à 019 ficam
sem arquivo.

### Relatórios: exportar CSV (RF18, RF30, RF35–RF38, RF44)

`POST /api/relatorios` gera o CSV, guarda uma **cópia no banco** (`relatorio.conteudo`) e devolve o registro. Baixar de
novo (`GET /api/relatorios/:id/arquivo`) devolve o mesmo arquivo, mesmo que os dados mudem depois.

| Tipo | O que sai | Quem exporta | Filtros |
|---|---|---|---|
| `beneficiario`, `visita`, `atendimento`, `frequencia`, `voluntario` | Os registros, nas colunas da importação | A S O | período; unidade e projeto onde existem |
| `refeicao`, `projeto`, `patrimonio`, `unidade` | Os registros, nas colunas da importação | todos | período; unidade e projeto onde existem |
| `dashboard_<modulo>` (inicio, institucional, atendimentos, frequencia, beneficiarios, patrimonio, visitas, refeicoes, espacos, voluntarios, unidades) | Os indicadores e os pontos dos gráficos da tela: `secao;chave;rotulo;valor;unidade_medida` | todos | período e unidade (projeto em atendimentos e frequência) |

- **Volta pela importação:** nos tipos de dados, as colunas padrão são as da importação, com chaves naturais (nome da
  unidade, CPF, código do projeto, e-mail do responsável). O arquivo exportado entra de novo pela tela "Enviar CSV" sem
  ajuste. As `colunas_extras` (nome do beneficiário, responsável...) são só de leitura: com elas, o arquivo não reimporta.
- **Formato:** `;`, datas DD/MM/AAAA, decimais com vírgula e BOM UTF-8, para abrir direto no Excel em português.
  Texto que começa com `=`, `@`, `+` ou `-` (e não é número nem telefone) ganha um apóstrofo, para o Excel não executar
  como fórmula.
- **Privacidade:** o CPF completo só sai para o admin. Cada pessoa vê e baixa só os próprios relatórios; o admin vê
  todos. De outra pessoa = 404.
- **Limite:** 50.000 linhas por relatório (filtre por período ou unidade). A geração fica na auditoria (`exportar`).

## 11. Integração com o front em Vue (`frontend/`)

O front é uma SPA em **Vue 3 + Vue Router**, compilada com **Vite** (`frontend/`). A API serve o build
(`frontend/dist`) na mesma origem, então o cookie de sessão funciona sem CORS e a CSP estrita
(`script-src 'self'`, sem `unsafe-eval`) continua valendo: os templates `.vue` são compilados no build.

- **Build:** `npm run build:front` (na pasta `backend/`) instala as dependências do front e gera `frontend/dist`.
  Sem o build, as páginas respondem `503` com essa instrução; a API continua funcionando.
- **Desenvolvimento com recarga ao salvar:** `npm run dev` (API, porta 3000) e, em outro terminal,
  `npm run dev:front` (Vite, porta 5173). Abra `http://localhost:5173`: o Vite repassa `/api` para a API.
- **Rotas:** cada tela tem um endereço limpo (`/inicio`, `/beneficiarios`...) e continua abrindo pelos endereços
  antigos (`/login.html`, `/pages/login.html`), inclusive o link de recuperação de senha
  (`/recuperar-senha.html?token=...`). O Express devolve o `index.html` para qualquer GET de página que não seja
  `/api` nem arquivo existente (fallback do history mode); arquivos inexistentes continuam `404`.
- **Atualização automática:** cada tela refaz as suas consultas a cada 30 s (`VITE_ATUALIZACAO_SEGUNDOS` em
  `frontend/.env`; 0 desliga), sem esmaecer a tela, e pausa com a aba em segundo plano. Com várias pessoas usando,
  conte com cerca de 2 a 4 requisições por tela aberta a cada 30 s.
- **Sessão:** o router pergunta `GET /api/auth/sessao` ao abrir uma tela do painel; sem sessão, vai para
  `/login?voltar=<tela>` e volta para a tela depois de entrar. Qualquer `401` numa chamada da API (sessão vencida por
  inatividade) faz o mesmo.

Organização de `frontend/src`:

| Pasta / arquivo | O que tem |
|---|---|
| `api/cliente.js` | `api()` — o único `fetch` do front (JSON, `FormData`, cancelamento, 401 → login) e `descreverErro()` |
| `stores/sessao.js` | Estado reativo do usuário logado (`sessao.usuario`), `entrar()`, `sair()` |
| `router/index.js` | Rotas, aliases `.html`, guarda de sessão, título da aba e troca da folha de estilo |
| `layouts/LayoutPainel.vue` | Menu lateral (responsivo, "Usuários" só para o admin), barra do topo com o usuário e "Sair" |
| `composables/useConsulta.js` | Busca reativa: refaz a consulta quando o filtro muda, cancela a anterior e se atualiza sozinha; `lerDashboard()` lê `{ kpis, graficos, tabela }` |
| `composables/useAtualizacaoAutomatica.js` | Temporizador da atualização automática (pausa com a aba escondida) e o horário mostrado na barra do topo |
| `composables/usePeriodo.js` | Seletor "Últimos N dias" → `data_inicio`/`data_fim` |
| `components/graficos/` | Gráficos em SVG (barras, linha, rosca, barras agrupadas), reativos aos dados |
| `components/` | `KpiCard`, `TabelaPainel`, `EtiquetaSituacao`, `CabecalhoPainel`, `ModalBase`, `ModalImportarCsv` + `BotaoImportarCsv` (some para quem não importa), `PaginacaoLista` |
| `views/publico/`, `views/painel/` | Uma tela por arquivo |
| `styles/` | `publico.css` (landing, login, cadastro) e `painel.css` (telas logadas). Só a do layout atual fica ativa, porque as duas usam os mesmos nomes de classe |

Nenhum número ou nome fica escrito nas telas: tudo vem da API.

| Tela (rota) | Componente | O que chama | Situação |
|---|---|---|---|
| `/login` | `LoginPage.vue` | `POST /api/auth/login`; se 200, vai para `/inicio` (ou para `?voltar=`) | Ligada |
| `/cadastro` | `CadastroPage.vue` | `POST /api/auth/cadastro` com `{ nome, email, senha }` (a conta fica pendente) | Ligada |
| `/recuperar-senha` | `RecuperarSenhaPage.vue` | `POST /api/auth/recuperar-senha` (sempre 202); com `?token=`, `POST /api/auth/redefinir-senha` | Ligada |
| `/beneficiarios` | `BeneficiariosPage.vue` | `GET /api/beneficiarios/dashboard?dias=`; CSV: `POST /api/importar-csv` | Ligada |
| `/usuarios` | `UsuariosPage.vue` | `GET /api/usuarios?busca=&perfil=&status=&pagina=` · `GET /api/usuarios/{id}` · `PUT /api/usuarios/{id}` · `PATCH /api/usuarios/{id}/status` · `POST /api/usuarios/{id}/aprovar` | Ligada (só admin) |
| `/visitas` | `VisitasPage.vue` | `GET /api/dashboard/visitas?data_inicio=&data_fim=`; CSV de visitas (admin e supervisor) | Ligada |
| `/unidades` | `UnidadesPage.vue` | `GET /api/dashboard/unidades?data_inicio=&data_fim=` (mês escolhido); CSV de unidades (só admin) | Ligada |
| `/relatorios` | `RelatoriosPage.vue` | `GET /api/relatorios/tipos` (tipos, colunas e filtros do perfil); `POST /api/relatorios` + download de `/api/relatorios/{id}/arquivo`; `GET /api/relatorios` e `/api/relatorios/{id}` (prévia) | Ligada |
| Menu "Sair" | `LayoutPainel.vue` | `POST /api/auth/logout` e volta à página inicial (`GET /sair.html` continua funcionando) | Pronto |
| `/inicio` | `InicioPage.vue` | `GET /api/dashboard/inicio` (KPIs, atendimentos por mês, categorias e projetos em andamento) | Ligada |
| `/institucional` | `InstitucionalPage.vue` | `GET /api/dashboard/institucional`; CSV para atendimentos, beneficiários ou projetos; exportar CSV da tela | Ligada |
| `/atendimentos` | `AtendimentosPage.vue` | `GET /api/dashboard/atendimentos`; CSV de atendimentos | Ligada |
| `/frequencia` | `FrequenciaPage.vue` | `GET /api/dashboard/frequencia` (presenças e ausências em %, por turno); CSV de frequência | Ligada |
| `/refeicoes` | `RefeicoesPage.vue` | `GET /api/dashboard/refeicoes` (sem a coluna Status: refeição não tem status); CSV de refeições | Ligada |
| `/patrimonio` | `PatrimonioPage.vue` | `GET /api/dashboard/patrimonio`; CSV de patrimônio | Ligada |
| `/espacos` | `EspacosPage.vue` | `GET /api/dashboard/espacos` + `GET /api/espacos/utilizacoes` (últimas reservas) | Ligada |
| `/voluntarios` | `VoluntariosPage.vue` | `GET /api/dashboard/voluntarios` + `GET /api/voluntarios?ordenar=recentes` (lista: A S O); CSV de voluntários | Ligada |
| `/historico` | `HistoricoPage.vue` | `GET /api/historico/meses` e `/api/historico/comparativo` (meses enviados e comparativo); `GET /api/auditoria` (registros, só A S) | Ligada |

Como os protótipos viraram dados (o que não tem equivalente no banco):

- **Usuários:** "Último acesso" = `usuario.ultimo_acesso`, gravado a cada login. A busca única usa `?busca=`.
- **Visitas:** o protótipo mostra um "Período" e status Em andamento/Pendente/Concluído, mas uma visita tem uma
  data só e status `agendada`/`realizada`/`cancelada`. A tela mostra a data e esses três status.
- **Unidades:** "Últimas movimentações" vêm do histórico de alterações das unidades (cadastro, atualização,
  manutenção, inativação). A coluna Status é o status **atual** da unidade (Ativa, Em manutenção, Inativa).

Formato do resumo de Beneficiários, igual ao que as funções `atualizarKPIs`, `atualizarGraficoProjetos`,
`atualizarGraficoPerfil` e `atualizarTabela` recebem:

```jsonc
{ "dados": {
  "periodo": { "data_inicio": "2026-10-18", "data_fim": "2026-11-16", "unidade_id": null },
  "kpis": { "total": 40, "ativos": 37, "inativos": 3 },
  "projetos": [ { "nome": "Reforço Escolar", "total": 14, "percentual": 35 } ],
  "perfil": { "criancas": 19, "jovens": 50, "adultos": 31, "totais": { "criancas": 6, "jovens": 16, "adultos": 10 } },
  "lista": [ { "id": 11, "nome": "Lívia Cardoso Alves", "cpf": "***.628.536-**", "projeto": "Reforço Escolar", "status": "ativo" } ]
} }
```

- `perfil`: beneficiários ativos por faixa etária (crianças 0–11, jovens 12–29, adultos 30+), em percentuais
  inteiros que somam 100.
- `projetos`: beneficiários com vínculo ativo no período.
- `lista`: até 20 beneficiários com movimento no período (cadastro, atendimento ou vínculo).

O `fetch` precisa mandar o cookie. Na mesma origem esse já é o padrão (`credentials: 'same-origin'`). Trate
o 401 mandando a pessoa para `login.html`.

## 12. Swagger

- Tela: **http://localhost:3000/api/docs**. Use "Try it out" no `POST /api/auth/login`. Como o Swagger está na
  mesma origem, as chamadas seguintes já vão com o cookie da sessão.
- JSON: http://localhost:3000/api/docs/openapi.json (dá para importar no Postman ou no Insomnia).
- Fonte: [docs/openapi.yaml](docs/openapi.yaml). Ao criar ou mudar uma rota, atualize o YAML. O teste
  `tests/integration/front-e-docs.test.js` **falha** se alguma rota `/api` do Express não estiver documentada.

## 13. Testes

```bash
npm test                 # todos (unitários + integração)
npm run test:coverage    # com relatório de cobertura
npx jest tests/integration/importacao.routes.test.js   # um arquivo só
```

- O `npm test` **apaga e recria** o banco de `DATABASE_URL_TEST` e aplica as migrations. Por segurança, ele só
  roda se o nome do banco terminar em `_test` e for diferente do `DATABASE_URL`.
- Nos testes de integração, `jest.mock('../../src/middlewares/autenticacao', () => require('../helpers/autenticacao'))`
  e `comoPerfil(req, 'operador')` simulam o usuário logado sem fazer login.

Na versão atual são 45 arquivos e 723 testes, todos passando. Eles cobrem as rotas, as permissões por perfil,
a validação, as transações e o rollback, os dashboards sem dados, a importação de CSV, o front servido pela
API e a cobertura do Swagger.

## 14. Problemas comuns

| Sintoma | Causa e solução |
|---|---|
| `SESSION_SECRET não definido` ao subir | Preencha `SESSION_SECRET` no `.env` com um valor aleatório (não pode ser o de exemplo) |
| `Não foi possível conectar ao banco: ECONNREFUSED` | O Postgres não está rodando, ou a porta ou a senha do `DATABASE_URL` estão erradas |
| Login sempre 401 depois de rodar o `script.sql.sql` | Esse script não é compatível. Recrie o banco e aplique só as `migrations/` |
| Acentos corrompidos no banco (Windows) | Rode `chcp 65001` antes do `psql`, ou `set PGCLIENTENCODING=UTF8` (só a 002 e a 011 fixam o encoding sozinhas) |
| Testes de nome com acento falham (`ÇÃO`) | O banco de teste foi criado com locale `C`. Crie-o com locale pt-BR/UTF-8 (ex.: `--locale-provider=icu --icu-locale=pt-BR`) |
| `npm` bloqueado no PowerShell | Use `npm.cmd` |
| As páginas respondem 503 "o front-end ainda não foi compilado" | Rode `npm run build:front` na pasta `backend/` (ou `FRONTEND_DIR` aponta para uma pasta sem `index.html`; o padrão é `../frontend/dist`) |
| Mudei um arquivo `.vue` e nada mudou em `localhost:3000` | A porta 3000 serve o build. Rode `npm run build:front` de novo, ou use `npm run dev:front` e abra `localhost:5173` |
| Link de recuperação de senha não chega | Ainda não há envio de e-mail; o link sai no terminal da API (só fora de produção) |
