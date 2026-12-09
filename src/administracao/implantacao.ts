/**
 * Arquivo .sql para os primeiros cadastros da Administração na Hostinger, enquanto as telas dela não estão publicadas
 * (o site no ar ainda é o antigo; não há acesso remoto ao banco: decisão de 07/12/2026). Importado pelo phpMyAdmin
 * no banco da Administração, depois de banco/002_administracao.sql. Gera:
 *   1. o primeiro usuário da equipe (a senha é gerada aqui e o arquivo leva só o hash bcrypt);
 *   2. a igreja piloto do Templos (aplicativo web), com a conexão do banco dela cifrada pela chave do Templos
 *      (AES-256-GCM, a mesma das telas: regras.ts). O arquivo nunca leva a conexão em texto.
 * Segue as mesmas regras das telas (servico.ts: criar, gravarConexao, ativar) e grava os mesmos registros de ações.
 * Pode ser importado de novo: o que já existe não é duplicado, e a conexão é substituída pela do arquivo.
 * O comando que pergunta os dados fica em cli-implantacao.ts.
 */
import mysql from "mysql2";
import {
  cifrarConexao,
  cnpjValido,
  codigoValido,
  type ConexaoBanco,
  conexaoValida,
  dataValida,
  hojeISO,
  normalizarCnpj,
  type Plano,
  primeiroVencimentoMensal,
} from "./regras.js";

export interface DadosImplantacao {
  equipe: { usuario: string; nome: string; senhaHash: string };
  igreja: {
    codigo: string;
    razao: string;
    cnpj: string;
    plano: Plano;
    valorCentavos: number;
    /** Plano mensal: dia de 1 a 28. */
    diaVencimento: number | null;
    /** Plano anual: próximo vencimento (AAAA-MM-DD). */
    vencimentoAnual: string | null;
    ativar: boolean;
  };
  conexao: ConexaoBanco;
}

export const USUARIO_VALIDO = /^[a-z0-9._-]{3,40}$/;

/** Mesmas conferências das telas da Administração. Devolve a lista de problemas (vazia = tudo certo). */
export function conferirImplantacao(d: DadosImplantacao, hoje: string): string[] {
  const p: string[] = [];
  const i = d.igreja;
  if (!USUARIO_VALIDO.test(d.equipe.usuario)) p.push("Usuário da equipe: 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.");
  if (d.equipe.nome.trim().length < 2 || d.equipe.nome.length > 80) p.push("Informe o nome do usuário da equipe (até 80 caracteres).");
  if (!/^\$2[aby]\$\d\d\$/.test(d.equipe.senhaHash)) p.push("Hash da senha inválido.");
  if (!codigoValido(i.codigo)) p.push("Código da igreja: 3 a 20 letras maiúsculas ou números.");
  if (i.razao.trim().length < 3 || i.razao.length > 120) p.push("Informe a razão social da igreja (até 120 caracteres).");
  if (!cnpjValido(i.cnpj)) p.push("Confira o CNPJ: ele não é válido.");
  if (!Number.isInteger(i.valorCentavos) || i.valorCentavos <= 0) p.push("Informe o valor, por exemplo 350,00.");
  if (i.plano === "mensal" && (i.diaVencimento === null || !Number.isInteger(i.diaVencimento) || i.diaVencimento < 1 || i.diaVencimento > 28)) p.push("O dia de vencimento deve ser de 1 a 28.");
  if (i.plano === "anual" && !dataValida(i.vencimentoAnual)) p.push("Informe o próximo vencimento da anuidade (AAAA-MM-DD).");
  if (i.plano === "anual" && dataValida(i.vencimentoAnual) && i.vencimentoAnual < hoje) p.push("O vencimento da anuidade não pode estar no passado.");
  if (!conexaoValida(d.conexao)) p.push("Confira a conexão: servidor, porta, nome do banco, usuário e senha (8 caracteres ou mais).");
  return p;
}

const reais = (c: number): string => `R$ ${(c / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
const dataBR = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Monta o .sql. Recusa dados que as telas recusariam. */
export function gerarSqlImplantacao(bruto: DadosImplantacao, chaveTemplos: Buffer, agora: Date = new Date()): string {
  const d: DadosImplantacao = {
    ...bruto,
    equipe: { ...bruto.equipe, usuario: bruto.equipe.usuario.trim().toLowerCase(), nome: bruto.equipe.nome.trim() },
    igreja: { ...bruto.igreja, codigo: bruto.igreja.codigo.trim().toUpperCase(), razao: bruto.igreja.razao.trim(), cnpj: normalizarCnpj(bruto.igreja.cnpj) },
  };
  const hoje = hojeISO(agora);
  const problemas = conferirImplantacao(d, hoje);
  if (problemas.length) throw new Error(problemas.join(" "));
  const i = d.igreja;
  const u = d.equipe.usuario;
  const proximo = i.plano === "mensal" ? primeiroVencimentoMensal(hoje, i.diaVencimento!) : i.vencimentoAnual!;
  const cifrada = cifrarConexao(d.conexao, chaveTemplos).toString("hex");
  const e = (v: string | number | null): string => mysql.escape(v);
  const textoCriar = `Empresa criada (Templos, aplicativo web): ${i.razao}; até 1 computador(es); plano ${i.plano} de ${reais(i.valorCentavos)}; primeiro vencimento em ${dataBR(proximo)}`;
  const naoRegistrado = (acao: string) => `NOT EXISTS (SELECT 1 FROM admin_registros WHERE empresa_id = @empresa AND acao = ${e(acao)})`;

  const linhas = [
    `-- Methodus Administração: primeiros cadastros (usuário da equipe e igreja ${i.codigo} do Templos).`,
    `-- Gerado em ${agora.toISOString().slice(0, 19).replace("T", " ")} UTC. Importar no banco da Administração (phpMyAdmin > Importar),`,
    "-- depois de banco/002_administracao.sql. CONFIDENCIAL: apague este arquivo depois da importação conferida.",
    "-- A conexão vai cifrada com a chave do Templos; a senha da equipe, só em hash bcrypt.",
    "SET NAMES utf8mb4;",
    "SET time_zone = '+00:00';",
    "",
    "-- 1. Primeiro usuário da equipe",
    `INSERT IGNORE INTO admin_usuarios (usuario, nome, senha_hash, ativo, criado_em) VALUES (${e(u)}, ${e(d.equipe.nome)}, ${e(d.equipe.senhaHash)}, 1, UTC_TIMESTAMP());`,
    `INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) SELECT UTC_TIMESTAMP(), 'sistema', NULL, 'criar-usuario', ${e(`Usuário da equipe criado: ${u}`)}, NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM admin_registros WHERE acao = 'criar-usuario' AND texto = ${e(`Usuário da equipe criado: ${u}`)});`,
    "",
    "-- 2. Igreja do Templos (aplicativo web)",
    `INSERT IGNORE INTO empresas (aplicativo, forma, codigo, razao, cnpj, situacao, limite_computadores, plano, valor_centavos, dia_vencimento, proximo_vencimento, criada_em, atualizada_em) VALUES ('templos', 'web', ${e(i.codigo)}, ${e(i.razao)}, ${e(i.cnpj)}, 'implantacao', 1, ${e(i.plano)}, ${i.valorCentavos}, ${i.plano === "mensal" ? i.diaVencimento : "NULL"}, ${e(proximo)}, ${e(hoje)}, UTC_TIMESTAMP());`,
    `SET @empresa := (SELECT id FROM empresas WHERE aplicativo = 'templos' AND codigo = ${e(i.codigo)});`,
    // O código é único no Templos: se a igreja já existir (importação repetida), o INSERT IGNORE não cria outra
    // e @empresa aponta para ela, o que só troca a conexão. O CNPJ pode repetir em outra igreja (09/12/2026).
    `INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) SELECT UTC_TIMESTAMP(), ${e(u)}, @empresa, 'criar', ${e(textoCriar)}, NULL FROM DUAL WHERE @empresa IS NOT NULL AND ${naoRegistrado("criar")};`,
    "",
    "-- 3. Conexão com o banco da igreja (cifrada; nunca registrada em texto)",
    `INSERT INTO empresas_conexao (empresa_id, conexao_cifrada, atualizada_em, atualizada_por) VALUES (@empresa, X'${cifrada}', UTC_TIMESTAMP(), ${e(u)}) ON DUPLICATE KEY UPDATE conexao_cifrada = VALUES(conexao_cifrada), atualizada_em = VALUES(atualizada_em), atualizada_por = VALUES(atualizada_por);`,
    `INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) VALUES (UTC_TIMESTAMP(), ${e(u)}, @empresa, 'conexao', ${e(`Conexão com o banco gravada: ${i.razao}`)}, NULL);`,
  ];
  if (i.ativar) {
    linhas.push(
      "",
      "-- 4. Ativar (só a partir de 'implantacao', como nas telas)",
      `INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) SELECT UTC_TIMESTAMP(), ${e(u)}, @empresa, 'ativar', ${e(`Empresa ativada: ${i.razao}`)}, NULL FROM empresas WHERE id = @empresa AND situacao = 'implantacao';`,
      "UPDATE empresas SET situacao = 'ativa', motivo_bloqueio = NULL, bloqueio_por_atraso = 0, atualizada_em = UTC_TIMESTAMP() WHERE id = @empresa AND situacao = 'implantacao';",
    );
  }
  linhas.push("");
  return linhas.join("\n");
}
