-- Administração Methodus: construção do banco único da contratação de todos os aplicativos (decisão de 06/12/2026).
-- MariaDB 10.5. Pode ser rodado de novo sem estragar nada (CREATE ... IF NOT EXISTS / OR REPLACE).
-- Só a Administração grava aqui. Os aplicativos web (Templos, Factoring) leem só as visões vw_*,
-- com um usuário só de leitura (ver o fim deste arquivo).
--
-- Como aplicar:
--   - no computador de desenvolvimento: npm run admin:banco (ou -- --teste);
--   - na Hostinger: criar o banco vazio no hPanel (Bancos de dados MySQL), abrir o phpMyAdmin desse banco,
--     Importar este arquivo. Não precisa de permissão especial: o ensaio de 08/12/2026, com um usuário que só tem
--     permissões no próprio banco (como o do hPanel), criou as 8 tabelas e as 2 visões, e a segunda importação
--     não mudou nada. LEIAME.md, seção 7.

SET NAMES utf8mb4;

-- 1. Equipe da Methodus que entra na Administração (todos com as mesmas permissões).
CREATE TABLE IF NOT EXISTS admin_usuarios (
  id            INT          NOT NULL AUTO_INCREMENT,
  usuario       VARCHAR(40)  NOT NULL,
  nome          VARCHAR(80)  NOT NULL,
  senha_hash    VARCHAR(100) NOT NULL,             -- bcrypt
  ativo         TINYINT(1)   NOT NULL DEFAULT 1,
  criado_em     DATETIME     NOT NULL,             -- UTC
  ultimo_acesso DATETIME     NULL,                 -- UTC
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_usuarios_usuario (usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Tentativas de entrada (no máximo 5 erros por usuário ou IP a cada 15 minutos).
CREATE TABLE IF NOT EXISTS admin_tentativas (
  id      BIGINT      NOT NULL AUTO_INCREMENT,
  usuario VARCHAR(40) NOT NULL,
  ip      VARCHAR(45) NOT NULL,
  sucesso TINYINT(1)  NOT NULL,
  momento DATETIME    NOT NULL,                    -- UTC
  PRIMARY KEY (id),
  KEY ix_admin_tentativas_usuario (usuario, momento),
  KEY ix_admin_tentativas_ip (ip, momento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Empresas e igrejas clientes, uma linha por aplicativo contratado.
CREATE TABLE IF NOT EXISTS empresas (
  id                   INT          NOT NULL AUTO_INCREMENT,
  aplicativo           VARCHAR(12)  NOT NULL,      -- factoring, gerente, templos
  forma                VARCHAR(10)  NOT NULL,      -- instalado, web
  codigo               VARCHAR(20)  NOT NULL,      -- definido na criação e nunca alterado (RN-H15-05)
  razao                VARCHAR(120) NOT NULL,
  cnpj                 VARCHAR(14)  NOT NULL,      -- numérico ou alfanumérico, sem pontuação; pode repetir (09/12/2026)
  situacao             VARCHAR(12)  NOT NULL DEFAULT 'implantacao', -- implantacao, ativa, bloqueada
  motivo_bloqueio      VARCHAR(200) NULL,
  bloqueio_por_atraso  TINYINT(1)   NOT NULL DEFAULT 0,
  limite_computadores  SMALLINT     NOT NULL DEFAULT 1,
  plano                VARCHAR(6)   NOT NULL,      -- mensal, anual
  valor_centavos       INT          NOT NULL,      -- dinheiro em centavos inteiros
  dia_vencimento       TINYINT      NULL,          -- plano mensal: 1 a 28
  proximo_vencimento   DATE         NOT NULL,      -- próxima parcela (mensal) ou anuidade (anual) a pagar
  criada_em            DATE         NOT NULL,
  atualizada_em        DATETIME     NOT NULL,      -- UTC
  PRIMARY KEY (id),
  UNIQUE KEY uq_empresas_codigo (aplicativo, codigo),
  KEY ix_empresas_cnpj (cnpj),
  KEY ix_empresas_situacao (situacao),
  CONSTRAINT ck_empresas_aplicativo CHECK (aplicativo IN ('factoring','gerente','templos')),
  CONSTRAINT ck_empresas_forma CHECK (forma IN ('instalado','web')),
  CONSTRAINT ck_empresas_situacao CHECK (situacao IN ('implantacao','ativa','bloqueada')),
  CONSTRAINT ck_empresas_plano CHECK (plano IN ('mensal','anual')),
  CONSTRAINT ck_empresas_valor CHECK (valor_centavos >= 0),   -- zero é aceito, com aviso na tela (09/12/2026)
  CONSTRAINT ck_empresas_limite CHECK (limite_computadores BETWEEN 1 AND 999)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 09/12/2026: o mesmo CNPJ pode estar em mais de uma empresa (por exemplo, dois bancos de dados);
-- só o código é único em cada aplicativo. Para os bancos criados antes desta data:
ALTER TABLE empresas DROP INDEX IF EXISTS uq_empresas_cnpj;
CREATE INDEX IF NOT EXISTS ix_empresas_cnpj ON empresas (cnpj);

-- 09/12/2026: o valor pode ser zero (a tela avisa). Para os bancos criados antes desta data:
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS ck_empresas_valor;
ALTER TABLE empresas ADD CONSTRAINT ck_empresas_valor CHECK (valor_centavos >= 0);

-- 4. Pagamentos registrados.
CREATE TABLE IF NOT EXISTS empresas_pagamentos (
  id               BIGINT       NOT NULL AUTO_INCREMENT,
  empresa_id       INT          NOT NULL,
  data_pagamento   DATE         NOT NULL,
  valor_centavos   INT          NOT NULL,
  referencia       VARCHAR(30)  NOT NULL,          -- "2026-12" (mensal) ou "2026-12-10 a 2027-12-09" (anual)
  vencimento_pago  DATE         NOT NULL,          -- o vencimento que este pagamento quitou
  registrado_por   VARCHAR(40)  NOT NULL,
  registrado_em    DATETIME     NOT NULL,          -- UTC
  PRIMARY KEY (id),
  KEY ix_pagamentos_empresa (empresa_id, data_pagamento),
  CONSTRAINT fk_pagamentos_empresa FOREIGN KEY (empresa_id) REFERENCES empresas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Chave de licença dos sistemas instalados (só o hash; a chave aparece uma única vez).
CREATE TABLE IF NOT EXISTS empresas_licencas (
  empresa_id  INT         NOT NULL,
  chave_hash  CHAR(64)    NOT NULL,                -- SHA-256 da chave MTDS-XXXX-XXXX-XXXX
  gerada_em   DATETIME    NOT NULL,                -- UTC
  gerada_por  VARCHAR(40) NOT NULL,
  PRIMARY KEY (empresa_id),
  CONSTRAINT fk_licencas_empresa FOREIGN KEY (empresa_id) REFERENCES empresas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Computadores ativados (preenchida pelo servidor de licenças, ainda a construir).
CREATE TABLE IF NOT EXISTS empresas_computadores (
  id             BIGINT      NOT NULL AUTO_INCREMENT,
  empresa_id     INT         NOT NULL,
  identificador  CHAR(64)    NOT NULL,             -- hash do identificador do computador
  ativado_em     DATETIME    NOT NULL,             -- UTC
  ultima_consulta DATETIME   NULL,                 -- UTC
  liberado_em    DATETIME    NULL,                 -- UTC: desligado da licença
  PRIMARY KEY (id),
  UNIQUE KEY uq_computadores (empresa_id, identificador),
  CONSTRAINT fk_computadores_empresa FOREIGN KEY (empresa_id) REFERENCES empresas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Conexão com o banco de cada cliente dos aplicativos web, cifrada (AES-256-GCM) com a chave do aplicativo.
CREATE TABLE IF NOT EXISTS empresas_conexao (
  empresa_id       INT            NOT NULL,
  conexao_cifrada  VARBINARY(1024) NOT NULL,
  atualizada_em    DATETIME       NOT NULL,        -- UTC
  atualizada_por   VARCHAR(40)    NOT NULL,
  PRIMARY KEY (empresa_id),
  CONSTRAINT fk_conexao_empresa FOREIGN KEY (empresa_id) REFERENCES empresas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Registro de cada ação da equipe (quem, quando, o quê).
CREATE TABLE IF NOT EXISTS admin_registros (
  id         BIGINT       NOT NULL AUTO_INCREMENT,
  momento    DATETIME     NOT NULL,                -- UTC
  usuario    VARCHAR(40)  NOT NULL,                -- "sistema" nas rotinas automáticas
  empresa_id INT          NULL,
  acao       VARCHAR(30)  NOT NULL,
  texto      VARCHAR(500) NOT NULL,
  ip         VARCHAR(45)  NULL,
  PRIMARY KEY (id),
  KEY ix_registros_momento (momento),
  KEY ix_registros_empresa (empresa_id, momento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Visões lidas pelos aplicativos web (contrato em Templos/Codigo/sistema/banco/administracao/LEIAME.md).
--    aviso_atraso: 1 quando o pagamento está atrasado há mais de 5 dias (aviso ao entrar).
CREATE OR REPLACE SQL SECURITY DEFINER VIEW vw_templos_igrejas AS
SELECT e.codigo, e.razao AS nome, e.situacao,
       CASE WHEN DATEDIFF(CURRENT_DATE, e.proximo_vencimento) > 5 THEN 1 ELSE 0 END AS aviso_atraso,
       c.conexao_cifrada
FROM empresas e
LEFT JOIN empresas_conexao c ON c.empresa_id = e.id
WHERE e.aplicativo = 'templos' AND e.forma = 'web';

CREATE OR REPLACE SQL SECURITY DEFINER VIEW vw_factoring_empresas AS
SELECT e.codigo, e.razao AS nome, e.cnpj, e.situacao,
       CASE WHEN DATEDIFF(CURRENT_DATE, e.proximo_vencimento) > 5 THEN 1 ELSE 0 END AS aviso_atraso,
       c.conexao_cifrada
FROM empresas e
LEFT JOIN empresas_conexao c ON c.empresa_id = e.id
WHERE e.aplicativo = 'factoring' AND e.forma = 'web';

-- 10. Usuários só de leitura dos aplicativos. NÃO fazem parte da importação: o usuário do banco do hPanel não cria
--     usuários pelo SQL (ensaio de 08/12/2026: acesso negado). Na Hostinger, ver se o hPanel cria um usuário só com
--     SELECT nas visões [a confirmar]; senão, a leitura passa por uma API da Administração (LEIAME.md, seção 7).
--     No computador de desenvolvimento, rodar como administrador do MariaDB, trocando as senhas:
-- CREATE USER 'leitura_templos'@'localhost' IDENTIFIED BY '<senha forte>';
-- GRANT SELECT ON <banco>.vw_templos_igrejas TO 'leitura_templos'@'localhost';
-- CREATE USER 'leitura_factoring'@'localhost' IDENTIFIED BY '<senha forte>';
-- GRANT SELECT ON <banco>.vw_factoring_empresas TO 'leitura_factoring'@'localhost';
