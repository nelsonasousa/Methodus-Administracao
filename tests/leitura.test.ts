// API de leitura dos aplicativos web (src/administracao/leitura.ts). Dados FICTÍCIOS.
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import type { Pool } from "mysql2/promise";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gerarSqlImplantacao } from "../src/administracao/implantacao.js";
import { tokenConfere } from "../src/administracao/leitura.js";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "../src/administracao/montar.js";
import { decifrarConexao, lerChave } from "../src/administracao/regras.js";
import { criarApp } from "../src/app.js";
import { SEGREDO } from "./apoio.js";

const TOKEN = "token-ficticio-de-leitura-do-templos-com-mais-de-32";
const CHAVE = lerChave(Buffer.alloc(32, 5).toString("base64"), "teste");
const URL = "/administracao/api/leitura/templos/igrejas";

describe("Leitura: token", () => {
  it("confere só o token exato", () => {
    expect(tokenConfere(TOKEN, TOKEN)).toBe(true);
    expect(tokenConfere(`${TOKEN}x`, TOKEN)).toBe(false);
    expect(tokenConfere("", TOKEN)).toBe(false);
  });
});

const configTeste = lerConfigAdmin(process.env["ADMIN_TESTE_DB_NOME"]);

describe.skipIf(!configTeste)("Leitura: API com o banco local de testes", () => {
  let pool: Pool;
  const app = (tokens: { templos?: string }) =>
    criarApp(
      { pastaPublica: ".", segredoSessao: SEGREDO, producao: false, admin: montarAdministracao(pool), tokensLeitura: tokens },
    );

  beforeAll(async () => {
    const multi = criarPoolAdmin(configTeste!, { multiplasInstrucoes: true });
    await multi.query(await readFile("banco/002_administracao.sql", "utf8"));
    await multi.query(`SET FOREIGN_KEY_CHECKS = 0;
      TRUNCATE empresas_pagamentos; TRUNCATE empresas_licencas; TRUNCATE empresas_computadores; TRUNCATE empresas_conexao;
      TRUNCATE empresas; TRUNCATE admin_registros; TRUNCATE admin_tentativas; TRUNCATE admin_usuarios;
      SET FOREIGN_KEY_CHECKS = 1;`);
    const sql = gerarSqlImplantacao(
      {
        equipe: { usuario: "equipe", nome: "Equipe de Teste", senhaHash: bcrypt.hashSync("x", 4) },
        igreja: { codigo: "TESTEA", razao: "Igreja Fictícia", cnpj: "11222333000181", plano: "mensal", valorCentavos: 10000, diaVencimento: 10, vencimentoAnual: null, ativar: true },
        conexao: { host: "localhost", porta: 3306, banco: "igreja_ficticia", usuario: "u_ficticio", senha: "senha-ficticia-1" },
      },
      CHAVE,
    );
    await multi.query(sql);
    // Uma empresa do Factoring, que o Templos não pode ver.
    await multi.query("INSERT INTO empresas (aplicativo, forma, codigo, razao, cnpj, plano, valor_centavos, dia_vencimento, proximo_vencimento, criada_em, atualizada_em) VALUES ('factoring','web','FACTA','Factoring Fictícia','12ABC34501DE35','mensal',10000,10,CURRENT_DATE,CURRENT_DATE,UTC_TIMESTAMP())");
    await multi.end();
    pool = criarPoolAdmin(configTeste!);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("sem token ou com token errado: 401; sem token configurado: 503", async () => {
    const a = app({ templos: TOKEN });
    expect((await request(a).get(`${URL}/TESTEA`)).status).toBe(401);
    expect((await request(a).get(`${URL}/TESTEA`).set("Authorization", "Bearer outro-token")).status).toBe(401);
    expect((await request(a).get(URL).set("Authorization", `Basic ${TOKEN}`)).status).toBe(401);
    expect((await request(app({})).get(`${URL}/TESTEA`).set("Authorization", `Bearer ${TOKEN}`)).status).toBe(503);
    expect((await request(app({ templos: "curto" })).get(`${URL}/TESTEA`).set("Authorization", "Bearer curto")).status).toBe(503);
  });

  it("devolve a igreja do Templos com a conexão ainda cifrada; 404 para o resto", async () => {
    const a = app({ templos: TOKEN });
    const r = await request(a).get(`${URL}/testea`).set("Authorization", `Bearer ${TOKEN}`);
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.body).toMatchObject({ codigo: "TESTEA", nome: "Igreja Fictícia", situacao: "ativa", avisoAtraso: false });
    expect(JSON.stringify(r.body)).not.toContain("senha-ficticia-1");
    expect(decifrarConexao(Buffer.from(r.body.conexaoCifrada, "base64"), CHAVE).banco).toBe("igreja_ficticia");

    expect((await request(a).get(`${URL}/FACTA`).set("Authorization", `Bearer ${TOKEN}`)).status).toBe(404);
    expect((await request(a).get(`${URL}/NAOEXISTE`).set("Authorization", `Bearer ${TOKEN}`)).status).toBe(404);
    expect((await request(a).get(`${URL}/x'1`).set("Authorization", `Bearer ${TOKEN}`)).status).toBe(404);
  });

  it("lista só os códigos do Templos e não aceita gravação", async () => {
    const a = app({ templos: TOKEN });
    const r = await request(a).get(URL).set("Authorization", `Bearer ${TOKEN}`);
    expect(r.body).toEqual({ codigos: ["TESTEA"] });
    expect((await request(a).post(URL).set("Authorization", `Bearer ${TOKEN}`).send({})).status).toBe(405);
  });
});
