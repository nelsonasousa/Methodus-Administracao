// Nova senha de um usuário da equipe por .sql (src/administracao/nova-senha.ts). Dados FICTÍCIOS.
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import type { Pool, RowDataPacket } from "mysql2/promise";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "../src/administracao/montar.js";
import { gerarSqlNovaSenha } from "../src/administracao/nova-senha.js";
import { criarApp } from "../src/app.js";
import { SEGREDO } from "./apoio.js";

const SENHA_ANTIGA = "Pedra-Lua-Campo-Trem-17";
const SENHA_NOVA = "Sol-Mar-Rio-Flor-42";

/** Como o phpMyAdmin: uma instrução por vez, numa conexão só, parando no primeiro erro. */
function instrucoes(sql: string): string[] {
  return sql.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join("\n").split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
}

describe("Nova senha: regras (sem banco)", () => {
  it("leva só o hash, recusa usuário fora do formato e hash que não é bcrypt", () => {
    const sql = gerarSqlNovaSenha("  Equipe.Teste ", bcrypt.hashSync(SENHA_NOVA, 4));
    expect(sql).not.toContain(SENHA_NOVA);
    expect(sql).toContain("'equipe.teste'");
    expect(sql).toMatch(/\$2[aby]\$04\$/);
    expect(() => gerarSqlNovaSenha("x", bcrypt.hashSync(SENHA_NOVA, 4))).toThrow(/Usuário/);
    expect(() => gerarSqlNovaSenha("equipe'; DROP TABLE admin_usuarios; --", bcrypt.hashSync(SENHA_NOVA, 4))).toThrow(/Usuário/);
    expect(() => gerarSqlNovaSenha("equipe.teste", SENHA_NOVA)).toThrow(/bcrypt/);
  });
});

const configTeste = lerConfigAdmin(process.env["ADMIN_TESTE_DB_NOME"]);

describe.skipIf(!configTeste)("Nova senha: importação no banco local de testes", () => {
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
  const entrar = (senha: string) =>
    request(criarApp({ pastaPublica: ".", segredoSessao: SEGREDO, producao: false, admin: montarAdministracao(pool) }))
      .post("/administracao/api/entrar")
      .send({ usuario: "equipe.teste", senha });

  beforeAll(async () => {
    const multi = criarPoolAdmin(configTeste!, { multiplasInstrucoes: true });
    await multi.query(await readFile("banco/002_administracao.sql", "utf8"));
    await multi.query(`SET FOREIGN_KEY_CHECKS = 0;
      TRUNCATE empresas_pagamentos; TRUNCATE empresas_licencas; TRUNCATE empresas_computadores; TRUNCATE empresas_conexao;
      TRUNCATE empresas; TRUNCATE admin_registros; TRUNCATE admin_tentativas; TRUNCATE admin_usuarios;
      SET FOREIGN_KEY_CHECKS = 1;`);
    await multi.end();
    pool = criarPoolAdmin(configTeste!);
    await pool.query("INSERT INTO admin_usuarios (usuario, nome, senha_hash, ativo, criado_em) VALUES ('equipe.teste', 'Equipe de Teste', ?, 1, UTC_TIMESTAMP())", [bcrypt.hashSync(SENHA_ANTIGA, 4)]);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("usuário que não existe: a importação para na primeira instrução e nada muda", async () => {
    await expect(importar(gerarSqlNovaSenha("nao.existe", bcrypt.hashSync(SENHA_NOVA, 4)))).rejects.toThrow(/texto/);
    expect((await q("SELECT COUNT(*) AS n FROM admin_registros"))[0]!["n"]).toBe(0);
    expect(bcrypt.compareSync(SENHA_ANTIGA, String((await q("SELECT senha_hash FROM admin_usuarios"))[0]!["senha_hash"]))).toBe(true);
  });

  it("troca a senha, libera a entrada bloqueada e registra a ação sem a senha", async () => {
    for (let i = 0; i < 5; i++) expect((await entrar("senha-errada")).status).toBe(401);
    expect((await entrar(SENHA_ANTIGA)).status).toBe(429);

    await importar(gerarSqlNovaSenha("equipe.teste", bcrypt.hashSync(SENHA_NOVA, 4)));

    expect((await entrar(SENHA_ANTIGA)).status).toBe(401);
    expect((await entrar(SENHA_NOVA)).status).toBe(200);
    const registros = await q("SELECT acao, texto FROM admin_registros WHERE acao = 'nova-senha'");
    expect(registros).toHaveLength(1);
    expect(String(registros[0]!["texto"])).toContain("equipe.teste");
    expect(String(registros[0]!["texto"])).not.toContain(SENHA_NOVA);
  });
});
