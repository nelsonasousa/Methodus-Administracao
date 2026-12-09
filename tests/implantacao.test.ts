// Gerador do .sql dos primeiros cadastros da Administração (src/administracao/implantacao.ts). Dados FICTÍCIOS.
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conferirImplantacao, type DadosImplantacao, gerarSqlImplantacao } from "../src/administracao/implantacao.js";
import { criarPoolAdmin, lerConfigAdmin } from "../src/administracao/montar.js";
import { decifrarConexao, lerChave } from "../src/administracao/regras.js";

const CHAVE = lerChave(Buffer.alloc(32, 9).toString("base64"), "teste");
const SENHA_EQUIPE = "Sol-Mar-Rio-Flor-42";
const SENHA_BANCO = "senha-ficticia-do-banco-piloto";
const AGORA = new Date("2026-12-08T15:00:00Z");

function dados(mudar: (d: DadosImplantacao) => void = () => undefined): DadosImplantacao {
  const d: DadosImplantacao = {
    equipe: { usuario: "Equipe.Teste", nome: "Equipe de Teste", senhaHash: bcrypt.hashSync(SENHA_EQUIPE, 4) },
    igreja: { codigo: "testea", razao: "Igreja Fictícia D'Ávila", cnpj: "11.222.333/0001-81", plano: "mensal", valorCentavos: 35000, diaVencimento: 10, vencimentoAnual: null, ativar: true },
    conexao: { host: "localhost", porta: 3306, banco: "igreja_ficticia", usuario: "u_ficticio", senha: SENHA_BANCO },
  };
  mudar(d);
  return d;
}

/** Como o phpMyAdmin: uma instrução por vez, numa conexão só (as variáveis @ valem para a importação inteira). */
function instrucoes(sql: string): string[] {
  return sql.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join("\n").split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
}

describe("Primeiros cadastros: regras (sem banco)", () => {
  it("recusa o que as telas recusam", () => {
    expect(conferirImplantacao(dados((d) => { d.igreja.cnpj = "11222333000182"; }), "2026-12-08")).toContain("Confira o CNPJ: ele não é válido.");
    expect(conferirImplantacao(dados((d) => { d.igreja.diaVencimento = 29; }), "2026-12-08")).toContain("O dia de vencimento deve ser de 1 a 28.");
    expect(conferirImplantacao(dados((d) => { d.igreja.valorCentavos = -1; }), "2026-12-08")).toContain("Informe o valor, por exemplo 350,00.");
    expect(conferirImplantacao(dados((d) => { d.igreja.valorCentavos = 0; }), "2026-12-08")).not.toContain("Informe o valor, por exemplo 350,00.");
    expect(conferirImplantacao(dados((d) => { d.conexao.senha = "curta"; }), "2026-12-08").join(" ")).toMatch(/Confira a conexão/);
    expect(conferirImplantacao(dados((d) => { d.igreja.plano = "anual"; d.igreja.vencimentoAnual = "2026-12-01"; }), "2026-12-08").join(" ")).toMatch(/passado/);
    expect(() => gerarSqlImplantacao(dados((d) => { d.igreja.codigo = "x"; }), CHAVE, AGORA)).toThrow(/Código da igreja/);
  });

  it("o arquivo não leva a senha da equipe nem a conexão em texto", () => {
    const sql = gerarSqlImplantacao(dados(), CHAVE, AGORA);
    for (const segredo of [SENHA_EQUIPE, SENHA_BANCO, "igreja_ficticia", "u_ficticio"]) expect(sql).not.toContain(segredo);
    expect(sql).toMatch(/X'[0-9a-f]{80,}'/);
    expect(sql).toContain("'TESTEA'"); // código em maiúsculas
    expect(sql).toContain("'11222333000181'"); // CNPJ sem pontuação
    expect(sql).toContain("'equipe.teste'"); // usuário em minúsculas
    expect(sql).toContain("'2026-12-10'"); // primeiro vencimento mensal
    expect(sql).toContain("D\\'Ávila"); // texto escapado
  });
});

const configTeste = lerConfigAdmin(process.env["ADMIN_TESTE_DB_NOME"]);

describe.skipIf(!configTeste)("Primeiros cadastros: importação no banco local de testes", () => {
  let pool: Pool;
  const q = async (sql: string) => (await pool.query<RowDataPacket[]>(sql))[0];
  const importar = async (sql: string) => {
    const c = await pool.getConnection();
    try {
      for (const i of instrucoes(sql)) await c.query(i);
    } finally {
      c.release();
    }
  };

  beforeAll(async () => {
    const multi = criarPoolAdmin(configTeste!, { multiplasInstrucoes: true });
    await multi.query(await readFile("banco/002_administracao.sql", "utf8"));
    await multi.query(`SET FOREIGN_KEY_CHECKS = 0;
      TRUNCATE empresas_pagamentos; TRUNCATE empresas_licencas; TRUNCATE empresas_computadores; TRUNCATE empresas_conexao;
      TRUNCATE empresas; TRUNCATE admin_registros; TRUNCATE admin_tentativas; TRUNCATE admin_usuarios;
      SET FOREIGN_KEY_CHECKS = 1;`);
    await multi.end();
    pool = criarPoolAdmin(configTeste!);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("cria o usuário da equipe e a igreja ativa com a conexão cifrada; importar de novo não duplica", async () => {
    const sql = gerarSqlImplantacao(dados(), CHAVE, AGORA);
    await importar(sql);
    await importar(sql);

    const [u] = await q("SELECT usuario, nome, senha_hash, ativo FROM admin_usuarios");
    expect(await q("SELECT COUNT(*) AS n FROM admin_usuarios")).toEqual([{ n: 1 }]);
    expect(u!["usuario"]).toBe("equipe.teste");
    expect(await bcrypt.compare(SENHA_EQUIPE, String(u!["senha_hash"]))).toBe(true);

    const [e] = await q("SELECT aplicativo, forma, codigo, razao, cnpj, situacao, plano, valor_centavos, dia_vencimento, DATE_FORMAT(proximo_vencimento, '%Y-%m-%d') AS venc FROM empresas");
    expect(e).toEqual({ aplicativo: "templos", forma: "web", codigo: "TESTEA", razao: "Igreja Fictícia D'Ávila", cnpj: "11222333000181", situacao: "ativa", plano: "mensal", valor_centavos: 35000, dia_vencimento: 10, venc: "2026-12-10" });

    // O que o Templos lê: a visão, com a conexão que só a chave do Templos abre.
    const [v] = await q("SELECT codigo, nome, situacao, aviso_atraso, conexao_cifrada FROM vw_templos_igrejas");
    expect(v!["codigo"]).toBe("TESTEA");
    expect(decifrarConexao(v!["conexao_cifrada"] as Buffer, CHAVE)).toEqual(dados().conexao);

    const acoes = await q("SELECT acao, COUNT(*) AS n FROM admin_registros GROUP BY acao ORDER BY acao");
    expect(acoes).toEqual([
      { acao: "ativar", n: 1 },
      { acao: "conexao", n: 2 }, // cada importação grava a conexão de novo
      { acao: "criar", n: 1 },
      { acao: "criar-usuario", n: 1 },
    ]);
    const textos = (await q("SELECT texto FROM admin_registros")).map((r) => String(r["texto"])).join(" ");
    expect(textos).not.toContain(SENHA_BANCO);
    expect(textos).not.toContain("igreja_ficticia");
  });

  it("um arquivo novo troca a conexão; sem ativar, a igreja fica em implantação", async () => {
    await importar(gerarSqlImplantacao(dados((d) => { d.conexao.senha = "outra-senha-ficticia"; }), CHAVE, AGORA));
    const [v] = await q("SELECT conexao_cifrada FROM vw_templos_igrejas WHERE codigo = 'TESTEA'");
    expect(decifrarConexao(v!["conexao_cifrada"] as Buffer, CHAVE).senha).toBe("outra-senha-ficticia");

    await importar(gerarSqlImplantacao(dados((d) => { d.igreja.codigo = "TESTEB"; d.igreja.cnpj = "12ABC34501DE35"; d.igreja.ativar = false; }), CHAVE, AGORA));
    expect(await q("SELECT codigo, situacao FROM empresas ORDER BY codigo")).toEqual([{ codigo: "TESTEA", situacao: "ativa" }, { codigo: "TESTEB", situacao: "implantacao" }]);
  });

  it("o mesmo CNPJ em outra igreja do Templos (outro banco): cria a igreja com a conexão dela, sem mexer na outra", async () => {
    const antes = await q("SELECT c.empresa_id, HEX(c.conexao_cifrada) AS c FROM empresas_conexao c JOIN empresas e ON e.id = c.empresa_id WHERE e.codigo = 'TESTEA'");
    await importar(gerarSqlImplantacao(dados((d) => { d.igreja.codigo = "TESTEC"; }), CHAVE, AGORA));
    expect(await q("SELECT codigo, cnpj FROM empresas WHERE cnpj = '11222333000181' ORDER BY codigo")).toEqual([{ codigo: "TESTEA", cnpj: "11222333000181" }, { codigo: "TESTEC", cnpj: "11222333000181" }]);
    expect(await q("SELECT COUNT(*) AS n FROM empresas_conexao c JOIN empresas e ON e.id = c.empresa_id WHERE e.codigo = 'TESTEC'")).toEqual([{ n: 1 }]);
    expect(await q("SELECT c.empresa_id, HEX(c.conexao_cifrada) AS c FROM empresas_conexao c JOIN empresas e ON e.id = c.empresa_id WHERE e.codigo = 'TESTEA'")).toEqual(antes);
  });
});
