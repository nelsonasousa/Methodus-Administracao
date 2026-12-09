# Administração Methodus — o que falta para funcionar de verdade

Versão v7 · 09/12/2026

**Situação em 06/12/2026:** as páginas `index.html` (entrada) e `empresas.html` (painel) deixaram de ser protótipo. Agora usam a API do servidor (LEIAME da raiz do projeto, seção 3) e o banco único da Administração. Na máquina: `npm run dev` na raiz do projeto Methodus Administracao, depois `http://localhost:8081/administracao/`. Não há mais empresas fictícias nem usuário `admin`/`demo123`: o usuário da equipe é criado com `npm run admin:usuario`.

Mudanças em relação ao protótipo descrito na seção 2:
- **"Primeiro Gerente" saiu do cadastro.** No lugar, o aplicativo web tem o botão **"Conexão do banco"**: servidor, porta, banco, usuário e senha do banco criado no hPanel, gravados cifrados. A empresa web só é ativada com a conexão gravada. Quem cria o primeiro usuário da empresa no aplicativo web fica [a confirmar]. **Templos (08/12/2026):** botão **"Primeiro Secretário"**, para igreja do Templos web com a conexão gravada e não bloqueada: usuário, nome e, opcionalmente, o código da pessoa no cadastro; o Templos cria o usuário (com a estrutura do banco, se a igreja for nova) e a mensagem de acesso inicial aparece uma única vez, com botão de copiar. Só se a igreja ainda não tiver um Secretário ativo.
- **Templos também tem versão web** (antes, só o Factoring).
- **Pagamento:** quita sempre o vencimento em aberto mais antigo; o campo de referência virou só informação.
- **Logotipo:** o campo saiu até haver onde guardar o arquivo [a confirmar].
- **Registro de ações:** vem do banco (últimas 50 ações de toda a equipe), não mais só da sessão.

## 1. Decisões do time (03/12/2026)

1. **Todos os sistemas.** O Administrador controla todos os sistemas da Methodus (Factoring, Gerente e Templos), que hoje são instalados e têm clientes; o Factoring também terá a versão web. Ele controla:
   - as **licenças de uso**;
   - o **pagamento**;
   - o **bloqueio**.
2. **Plano mensal ou anual**, à escolha do cliente.
3. **Valor por empresa**, e não por aplicativo.
4. **Mesmas permissões para toda a equipe** Methodus que tiver acesso à administração.
5. **Acesso** pelo botão "Gerenciar empresas", no rodapé da Área do cliente.
6. **Licença por empresa:** cada empresa tem a sua licença, usada nos computadores dela. O número de computadores fica limitado ao total registrado no cadastro.
7. **Sem internet:** um sistema instalado pode ficar até **5 dias** sem consultar o servidor de licenças. Depois disso, pede conexão.
8. **Plano anual:** valor livre por empresa, sem desconto fixo em relação ao mensal.
9. **Troca de plano:** o primeiro vencimento do novo plano é sempre o **dia 1º do mês seguinte**. Na troca para o mensal, as mensalidades passam a vencer todo dia 1º.

## 2. O que o protótipo mostra

- **Resumo:**
  - total de empresas, ativas, em implantação e bloqueadas;
  - pagamentos em atraso;
  - **receita mensal prevista**: soma das empresas ativas, com a anuidade dividida por 12.
- **Lista:**
  - filtros por aplicativo, por plano (mensal ou anual) e por situação ou atraso;
  - busca por nome, código ou CNPJ;
  - em cada empresa: aplicativo, forma de uso (instalado ou web), situação, computadores ativados frente ao limite ("3 de 5") e plano com valor, vencimento e atraso.
- **Nova empresa:**
  - campos: aplicativo, forma de uso, código, CNPJ (validado, inclusive o CNPJ com letras), razão social, limite de computadores, logotipo e plano;
  - plano **mensal**, com valor e dia de vencimento, ou **anual**, com valor e próximo vencimento;
  - **Sistema instalado:** o sistema gera a **chave de licença da empresa** (`MTDS-XXXX-XXXX-XXXX`), mostrada uma única vez e usada em cada computador, até o limite;
  - ao editar, o limite não pode ficar abaixo dos computadores já ativados;
  - **Aplicativo web (Factoring):** o sistema cria o primeiro Gerente e gera a senha inicial no formato duas palavras e um número, mostrada uma única vez (RF-H21-02). Também lembra de criar antes o banco no hPanel.
- **Pagamento:**
  - "Registrar pagamento" com valor, já preenchido com o valor contratado, e data;
  - no plano mensal, informa o mês de referência; no anual, o período, e o próximo vencimento avança um ano;
  - valor diferente do contratado fica anotado no registro.
- **Troca de plano:** ao editar e mudar de mensal para anual, ou o contrário, o primeiro vencimento do novo plano vai para o dia 1º do mês seguinte, com aviso na tela, e fica no registro. A regra vale mesmo que alguém altere o campo.
- **Atraso** (regra de H21 estendida a todos os sistemas):
  - aviso ao entrar no sistema após 5 dias de atraso;
  - **bloqueio automático** após o 10º dia;
  - o pagamento libera o uso;
  - anuidade vencida e não paga passa a contar atraso a partir do vencimento.
- **Ações:**
  - editar, ativar, **bloquear uso** (com motivo) e desbloquear;
  - **nova chave**, nos sistemas instalados: a chave antiga deixa de valer;
  - **entrar para suporte**, no aplicativo web, com registro (RF-H21-09).
- **Registro da sessão:** cada ação, com data, hora e usuário.

## 3. O que os sistemas precisam ter (recomendação)

### 3.1 Servidor de licenças (novo)

Para o Administrador controlar licenças e bloqueio dos **sistemas instalados**, eles precisam consultar um servidor da Methodus pela internet. Hoje, nada indica que façam isso.

1. **Ativação:** na instalação, o sistema pede a chave de licença da empresa e registra o computador no servidor. O servidor recusa quando a empresa já atingiu o total de computadores do cadastro.
2. **Conferência:** ao abrir e, depois, a cada poucas horas, o sistema pergunta ao servidor se a empresa está liberada. A resposta traz a situação (ativa ou bloqueada), o aviso de atraso e o limite de computadores.
3. **Sem internet:** a última resposta fica guardada, assinada pelo servidor, e vale por **5 dias** (decisão de 03/12/2026). Depois disso, o sistema pede conexão, para que um bloqueio não seja contornado desligando a internet.
4. **Liberar computadores:** o Administrador pode desligar um computador da licença, quando ele é trocado.
5. **Mudança nos sistemas instalados:** Gerente, Templos e o Factoring atual precisam ganhar essa conferência. É uma alteração em cada sistema, que hoje está em C#.

O servidor de licenças pode ficar no Web App da Administração (`admin.methodus.inf.br`), em Node.js com TypeScript, com banco próprio no MariaDB da hospedagem.

### 3.2 Administração

- **Login da equipe:**
  - separado dos clientes, com senhas em bcrypt e limite de tentativas;
  - de preferência, **verificação em duas etapas**, porque essa área controla o acesso de todas as empresas;
  - todos com as mesmas permissões (decisão do time).
- **Dados — banco único (decisão de 06/12/2026):**
  - um **só banco, o da Administração**, guarda a contratação de todos os aplicativos: empresas e igrejas, planos, pagamentos, licenças, computadores ativados, situação e, nos aplicativos web, a conexão criptografada do banco de cada cliente;
  - não há banco central por aplicativo. Cada aplicativo web (Templos, Factoring) lê da Administração só o que precisa, com um usuário só de leitura e uma visão própria (no Templos, `vw_templos_igrejas`: `Templos/Codigo/sistema/banco/administracao/LEIAME.md`) [recomendação];
  - só a Administração grava nesse banco;
  - os bancos de teste de todos os aplicativos ficam no computador de desenvolvimento, e não na hospedagem (decisão de 06/12/2026).
- **Dinheiro:** valores guardados em centavos inteiros (como o protótipo já faz), nunca em ponto flutuante.
- **Bloqueio automático:** feito pelo servidor, todos os dias, por tarefa agendada, e não pela tela.
- **Senha inicial e chaves:** geradas no servidor e mostradas uma vez; o banco guarda só o hash.
- **Endereço:** `admin.methodus.inf.br/administracao` (desde 09/12/2026, Web App próprio, projeto Methodus Administracao), fora das buscas: o servidor envia o cabeçalho `noindex` em tudo e um `robots.txt` que recusa todos.

## 4. Dúvidas para o time

Nenhuma em aberto (03/12/2026). O código-fonte do Gerente e do Templos será fornecido mais tarde. Por decisão do time, o foco agora é concluir e aprovar a Administração; depois, segue o projeto do Templos.
## Histórico de versões

- **v7 — 09/12/2026:** telas levadas para o projeto Methodus Administracao (Web App em `admin.methodus.inf.br`); os links de volta apontam para `https://www.methodus.inf.br/`.
- **v6 — 06/12/2026:** páginas ligadas à API real e ao banco único (só no computador de desenvolvimento); "Conexão do banco" no lugar do "Primeiro Gerente"; Templos com versão web; pagamento quita o vencimento mais antigo; logotipo retirado por ora.
- **v5 — 06/12/2026:** banco único da Administração para a contratação de todos os aplicativos, lido pelos aplicativos web com usuário só de leitura; bancos de teste só no computador de desenvolvimento.

- **v4 — 03/12/2026:** respostas do time: 5 dias sem internet, valor anual livre por empresa, e primeiro vencimento no dia 1º do mês seguinte na troca de plano (já aplicado no protótipo). Nenhuma dúvida em aberto. Próximo projeto, depois da aprovação da Administração: Templos.
- **v3 — 03/12/2026:** licença por empresa, usada nos computadores dela até o total do cadastro. A coluna "Licenças" virou "Computadores" ("3 de 5"), o cadastro pede o limite de computadores, e o limite não pode ficar abaixo dos já ativados.
- **v2 — 03/12/2026:** administração de todos os sistemas (instalados e web), com licenças de uso, plano mensal ou anual com valor por empresa, bloqueio, chave de licença dos sistemas instalados e receita mensal prevista. Recomendação do servidor de licenças (seção 3.1). Mesmas permissões para toda a equipe.
- **v1 — 03/12/2026:** protótipo do login e do painel de empresas, com dados fictícios.
