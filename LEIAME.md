# Administração Methodus (Node.js + TypeScript)

Versão v1.4 · 09/12/2026

Web App da **Administração Methodus** em `admin.methodus.inf.br`, no plano Premium da Hostinger: a equipe da Methodus gerencia as empresas que contratam os aplicativos (Factoring, Gerente, Templos), e os aplicativos web leem dela a situação e a conexão do banco de cada cliente.

Separada do projeto **Methodus Site** em 09/12/2026 (decisão do usuário): o site fica com as páginas públicas, enviadas por FTP ao domínio principal, e com o Repositório XML; a Administração tem projeto, repositório GitHub (`Methodus-Administracao`) e Web App próprios. Os caminhos (`/administracao/` e `/administracao/api`) continuam os mesmos de antes, então o contrato com o Templos não mudou; só o endereço passou a ser `admin.methodus.inf.br`.

| Pasta | O que tem |
|-------|-----------|
| `src/administracao/` | Regras, banco, serviço, sessão, rotas, leitura pelos aplicativos, ligação com o Templos, comandos |
| `src/app.ts`, `src/server.ts` | Web App |
| `publico/` | Telas da equipe (`administracao/`) e os arquivos delas (`assets/`, cópia dos estilos do site) |
| `banco/002_administracao.sql` | Construção do banco da Administração |
| `tests/` | Testes automáticos (dados fictícios; os de banco usam o banco local de testes) |

## 1. Comandos

| Comando | O que faz |
|---------|-----------|
| `npm install` | Instala as dependências |
| `npm run dev` | Roda na máquina, com o `.env` (porta 8081): http://localhost:8081/ |
| `npm test` | Testes automáticos. Os que usam banco precisam de `ADMIN_TESTE_DB_NOME` e `CHAVE_CONEXOES_TEMPLOS` no `.env`; sem eles, são pulados |
| `npm run typecheck` | Confere os tipos |
| `npm run build` | Compila para `dist/` |
| `npm run admin:banco` | Aplica `banco/002_administracao.sql` no banco do `.env` (`--teste`: no banco de testes) |
| `npm run admin:usuario` | Cria um usuário da equipe |
| `npm run admin:rotina` | Rotina diária (bloqueio automático por atraso) |
| `npm run admin:sql-implantacao` | Gera o .sql dos primeiros cadastros (seção 5.1). Rodar **no seu terminal** |
| `npm run admin:sql-nova-senha` | Gera uma senha nova para um usuário da equipe e o .sql para o phpMyAdmin (seção 5.2). Rodar **no seu terminal** |

Na máquina, a Administração usa o MariaDB local (`ADMIN_DB_NOME`), e os testes usam outro banco local (`ADMIN_TESTE_DB_NOME`), apagado a cada execução.

## 2. Variáveis de ambiente

Modelo em `.env.exemplo`. Os valores reais ficam só no `.env` da máquina (ignorado pelo Git) e no hPanel. Cada parte liga sozinha quando as variáveis dela estão certas; o que falta só desliga aquela parte, e o log diz qual variável conferir, sem mostrar o valor.

| Variável | Para quê |
|----------|----------|
| `NODE_ENV=production` | Cookie Secure (só HTTPS) |
| `SESSAO_SEGREDO` | Assina o cookie da equipe (32+ caracteres). Sem ele, as sessões caem a cada reinício |
| `ADMIN_DB_*` | Banco da Administração. Sem elas, `/administracao/api` responde 503. Na hospedagem, `ADMIN_DB_HOST=localhost` |
| `CHAVE_CONEXOES_TEMPLOS` | A mesma `CHAVE_CONEXOES` do Web App do Templos |
| `TOKEN_LEITURA_TEMPLOS` | O mesmo `ADMIN_API_TOKEN` do Templos |
| `TEMPLOS_API_URL`, `TEMPLOS_API_TOKEN` | `https://templos.methodus.inf.br/api/v1` e o mesmo `TOKEN_ADMINISTRACAO` do Templos (botão "Primeiro Secretário") |

## 3. Como funciona

Contrato das telas e regras: `publico/administracao/LEIAME.md`. Banco: `banco/002_administracao.sql`, banco **único** para a contratação de todos os aplicativos.

| Parte | Arquivo | O que faz |
|-------|---------|-----------|
| Regras | `src/administracao/regras.ts` | Datas no fuso de Brasília, vencimentos, CNPJ, chave de licença, cifra AES-256-GCM da conexão |
| Banco | `src/administracao/dados.ts` | SQL parametrizado; transações; registro de ações |
| Serviço | `src/administracao/servico.ts` | Criar, editar, troca de plano, ativar, bloquear, desbloquear, pagamento, nova chave, conexão, suporte, bloqueio automático |
| Sessão | `src/administracao/sessao.ts` | Cookie `methodus_admin` assinado, caminho `/administracao`, 30 minutos renovados a cada pedido |
| Rotas | `src/administracao/rotas.ts` | API em `/administracao/api` |
| Comandos | `src/administracao/cli.ts` | aplicar o banco, criar usuário da equipe, rotina diária |
| App | `src/app.ts`, `src/server.ts` | Junta as telas (`publico/`), a API e os cabeçalhos de segurança; `/` leva à entrada da equipe |

**API** (todas exigem a sessão, menos `entrar`; os pedidos que mudam algo só aceitam JSON):

| Pedido | O que faz |
|--------|-----------|
| `POST /entrar`, `POST /sair`, `GET /eu` | Entrada da equipe (5 erros por usuário ou IP a cada 15 minutos) |
| `POST /trocar-senha` | O próprio usuário conectado troca a senha: pede a atual e a nova (de 10 a 200 caracteres, sem o usuário, diferente da atual). A senha atual errada conta como tentativa sem sucesso, com o mesmo limite da entrada |
| `GET /empresas` | Lista, aplicando antes o bloqueio automático por atraso |
| `POST /empresas`, `PUT /empresas/:id` | Cria (situação "Em implantação") e edita |
| `POST /empresas/:id/ativar` · `bloquear` · `desbloquear` | Situação. O aplicativo web só é ativado com a conexão gravada; o desbloqueio é recusado com mais de 10 dias de atraso |
| `POST /empresas/:id/pagamento` | Quita o vencimento em aberto mais antigo e libera o bloqueio por atraso |
| `POST /empresas/:id/nova-chave` | Sistema instalado: nova chave, mostrada uma vez; o banco guarda só o SHA-256 |
| `POST /empresas/:id/conexao` | Aplicativo web: grava a conexão cifrada com a chave do aplicativo; nunca é devolvida |
| `POST /empresas/:id/suporte` | Registra a entrada para suporte |
| `POST /empresas/:id/primeiro-usuario` | **Primeiro Secretário do Templos web** (decisão de 08/12/2026): confere a empresa (Templos web, com conexão, não bloqueada) e pede ao Templos, que grava no banco da igreja e devolve a mensagem de acesso inicial, mostrada uma única vez. Registra a ação sem a senha. `src/administracao/templos.ts` (`TEMPLOS_API_URL`, `TEMPLOS_API_TOKEN`) |
| `GET /registros` | Últimas 50 ações |
| `GET /leitura/templos/igrejas/:codigo` · `GET /leitura/templos/igrejas` | **Leitura pelo Templos** (sem sessão; token `TOKEN_LEITURA_TEMPLOS` no cabeçalho `Authorization: Bearer`). Devolve só o que a visão `vw_templos_igrejas` mostra, com a conexão ainda cifrada. Só GET. `src/administracao/leitura.ts` |

**Segurança:** a senha da equipe é guardada em bcrypt; usuário inexistente leva o mesmo tempo que senha errada; a conexão do banco do cliente e a chave de licença nunca vão para o registro de ações.

**Ainda não feito:** o primeiro usuário no Factoring web (no Templos, feito em 08/12/2026: botão "Primeiro Secretário"); o servidor de licenças que preenche `empresas_computadores`; a abertura do aplicativo em modo suporte; o logotipo da empresa.

## 4. Publicação no Web App da Hostinger

**Regras da hospedagem** (aprendidas no Templos em 08/12/2026): a Hostinger carrega o arquivo de entrada com `require()`, então **nunca** usar `await` no topo do módulo de entrada (o Web App não sobe e a hospedagem mostra só "503"); uma variável errada nunca pode derrubar o servidor. Com `NODE_ENV=production`, o `npm install` da hospedagem pula as dependências de desenvolvimento: o que a compilação usa (`typescript`, `@types/node`, `@types/express`) fica em `dependencies` (09/12/2026). Se o log mostrar `Build command: none`, preencher `npm run build` (aconteceu no Templos e aqui).

1. No GitHub, o repositório privado `Methodus-Administracao` (branch `main`). Cada push na main reimplanta.
2. No hPanel, criar o Web App Node.js no subdomínio `admin.methodus.inf.br`, pelo GitHub:
   - versão do Node.js: 24;
   - comando de build: `npm run build`;
   - arquivo de entrada: `dist/server.js`.
3. Variáveis de ambiente (seção 2), com os valores reais só no hPanel. Reimplantar depois de mudar.
4. No Web App do Templos: `ADMIN_API_URL=https://admin.methodus.inf.br/administracao/api/leitura/templos`.
5. **Testar:** `https://admin.methodus.inf.br/saude` responde `ok`; `https://admin.methodus.inf.br/` leva à entrada da equipe; a entrada funciona com o usuário da equipe cadastrado na seção 5.1.

## 5. Construir o banco da Administração na Hostinger

O script de construção é `banco/002_administracao.sql`: as 8 tabelas da contratação e as visões `vw_templos_igrejas` e `vw_factoring_empresas`. Não há acesso remoto ao banco (decisão de 07/12/2026), então ele é importado pelo phpMyAdmin.

1. **No hPanel > Bancos de dados MySQL,** criar o banco da Administração e o usuário dele. O nome segue a regra das iniciais (Templos, roteiro, seção 4.1) e **não vai para documentos nem para o Git**.
2. **No phpMyAdmin desse banco > Importar,** escolher `banco/002_administracao.sql` e executar. O arquivo pode ser importado de novo sem estragar nada.
3. **Conferir:** aparecem as tabelas `admin_registros`, `admin_tentativas`, `admin_usuarios`, `empresas`, `empresas_computadores`, `empresas_conexao`, `empresas_licencas`, `empresas_pagamentos` e as visões `vw_factoring_empresas` e `vw_templos_igrejas`. A consulta `SELECT * FROM vw_templos_igrejas` responde sem erro (vazia).
4. **Leitura pelo Templos:** o hPanel só permite um usuário por banco, com acesso total (usuário, 08/12/2026), e o usuário do banco não cria usuários pelo SQL (ensaio de 08/12/2026). Por isso a seção 10 do script fica de fora, e o Templos lê pela **API de leitura** (seção 3, `GET /leitura/templos/...`), com o token `TOKEN_LEITURA_TEMPLOS` (decisão do usuário de 08/12/2026). Isso exige o Web App da Administração publicado (seção 4).

**Ensaio de 08/12/2026 (computador de desenvolvimento):** o script foi importado instrução por instrução, como faz o phpMyAdmin, no banco de testes da Administração, com um usuário sem permissões globais (só no próprio banco, como no hPanel): 11 instruções, duas vezes, sem erro; a visão do Templos devolveu uma igreja fictícia com as colunas do contrato (`codigo`, `nome`, `situacao`, `aviso_atraso`, `conexao_cifrada`); `CREATE USER` foi recusado.

### 5.1 Primeiros cadastros por arquivo .sql (antes das telas publicadas)

Enquanto as telas da Administração não estavam publicadas, o primeiro usuário da equipe e a igreja piloto do Templos entram por um segundo arquivo, gerado na máquina e importado pelo phpMyAdmin **depois** do `002_administracao.sql`:

1. **No seu terminal** (não pelo Claude), na pasta do projeto: `npm run admin:sql-implantacao`. O comando pergunta:
   - o usuário e o nome da equipe;
   - o código da igreja (definitivo), razão social, CNPJ, plano, valor, vencimento e se já fica ativa;
   - a conexão do banco da igreja criado no hPanel (servidor, porta, banco, usuário e senha; a senha não aparece ao digitar);
   - a chave de conexões do Templos (não aparece ao digitar). **Deixe vazio para gerar uma nova**: não use a do `.env` do computador de desenvolvimento.
2. Ao terminar, ele mostra **uma única vez** a senha inicial da equipe e, se foi gerada, a chave nova. Anote num lugar seguro. A chave vai para `CHAVE_CONEXOES` no Web App do Templos e para `CHAVE_CONEXOES_TEMPLOS` no Web App da Administração.
3. O arquivo fica em `~/.methodus-local/exportacoes/administracao-implantacao-<codigo>.sql`. Importe no phpMyAdmin do banco da Administração e **apague o arquivo** depois de conferir.
4. **Conferir:** `SELECT codigo, nome, situacao, aviso_atraso, conexao_cifrada IS NOT NULL AS tem_conexao FROM vw_templos_igrejas` mostra a igreja, com `tem_conexao = 1`.

**Regras** (`src/administracao/implantacao.ts`): as mesmas conferências das telas (CNPJ, código, plano, vencimento, conexão); o arquivo leva só o hash bcrypt da senha e a conexão cifrada (AES-256-GCM, o mesmo formato que o Templos decifra); grava os mesmos registros de ações; pode ser importado de novo sem duplicar, e um arquivo novo troca a conexão. O código é a identificação única da igreja; o mesmo CNPJ pode estar em mais de uma igreja (por exemplo, dois bancos de dados, decisão de 09/12/2026). Testes em `tests/implantacao.test.ts`, com dados fictícios e importação instrução por instrução, como o phpMyAdmin.

### 5.2 Nova senha de um usuário da equipe

Para quem **esqueceu a senha** e não consegue entrar. Quem consegue entrar troca a senha pelo botão “Trocar Senha”, no quadro da lateral esquerda da página Empresas. Sem acesso remoto ao banco, a senha nova vai por arquivo .sql (09/12/2026):

1. **No seu terminal** (não pelo Claude), na pasta do projeto: `npm run admin:sql-nova-senha`. Ele pergunta o usuário, mostra **uma única vez** a senha nova e grava `~/.methodus-local/exportacoes/administracao-nova-senha-<usuario>.sql`.
2. Importar no phpMyAdmin do banco da **Administração**. Se o usuário não existir, a importação para na primeira instrução, com erro de "texto" nulo, sem mudar nada.
3. O arquivo grava só o hash bcrypt, apaga as tentativas erradas dos últimos 15 minutos (libera a entrada bloqueada) e registra a ação sem a senha. Não muda o campo "ativo".
4. Entrar com a senha nova e **apagar o arquivo**.

Testes em `tests/nova-senha.test.ts`, com importação instrução por instrução, como o phpMyAdmin.

## Histórico de versões

- **v1.4 — 09/12/2026:** o CNPJ pode repetir (só o código é único em cada aplicativo); o valor da empresa pode ser zero, com aviso na tela. Com valor zero, os vencimentos continuam e cada um é quitado com um pagamento de R$ 0,00 (permitido só para quem tem valor zero); sem ele, vale o bloqueio automático. Bancos já criados: rodar os `ALTER TABLE` do fim da seção 3 de `banco/002_administracao.sql`.
- **v1.3 — 09/12/2026:** quadro na lateral esquerda da página Empresas com o usuário conectado e o botão “Trocar Senha” (`POST /trocar-senha`, regra em `errosSenhaNova`, `src/administracao/regras.ts`); testes em `tests/administracao.test.ts`.
- **v1.2 — 09/12/2026:** `admin:sql-nova-senha` (seção 5.2). Web App: o banco conecta com `ADMIN_DB_HOST=localhost` (pelo endereço do servidor do banco, a conexão chegava de fora e era recusada).
- **v1.1 — 09/12/2026:** compilador nas dependências (o build falhava com `NODE_ENV=production`); Web App criado e no ar em `admin.methodus.inf.br`.
- **v1 — 09/12/2026:** projeto separado do Methodus Site (servidor/LEIAME.md v6, seções 6, 7 e 7.1). Web App próprio em `admin.methodus.inf.br`; telas em `publico/`, com os links de volta apontando para `https://www.methodus.inf.br/`; custo do bcrypt da equipe em `src/administracao/regras.ts`.
