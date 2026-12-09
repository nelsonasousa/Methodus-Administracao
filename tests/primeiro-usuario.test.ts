// Primeiro Secretário do Templos pelas telas da Administração (templos.ts e servico.primeiroUsuario). Dados FICTÍCIOS.
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import type { Pool, RowDataPacket } from "mysql2/promise";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gerarSqlImplantacao } from "../src/administracao/implantacao.js";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "../src/administracao/montar.js";
import { lerChave } from "../src/administracao/regras.js";
import { type ClienteTemplos, ClienteTemplosHttp, enderecoTemplos, type PedidoSecretario, type RespostaSecretario } from "../src/administracao/templos.js";
import { criarApp } from "../src/app.js";
import { SEGREDO } from "./apoio.js";

const BASE = "https://templos.exemplo/api/v1";
const TOKEN = "token-ficticio-da-administracao-com-mais-de-32";
const MENSAGEM = "Olá, Secretária Fictícia.\nSenha inicial: senhaficticia2";

function templosFalso(respostas: (() => Response | Promise<Response>)[]) {
  const pedidos: { url: string; init: RequestInit | undefined }[] = [];
  let i = 0;
  const buscar = (async (url: string | URL | Request, init?: RequestInit) => {
    pedidos.push({ url: String(url), init });
    return respostas[Math.min(i++, respostas.length - 1)]!();
  }) as typeof fetch;
  return { buscar, pedidos };
}
const json = (corpo: unknown, status: number) => () => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

describe("Cliente do Templos", () => {
  it("envia o pedido com o token e devolve a mensagem; repassa as recusas do Templos", async () => {
    const { buscar, pedidos } = templosFalso([
      json({ identificacao: "sec.ficticia", mensagem: MENSAGEM }, 201),
      json({ title: "A igreja já tem um Secretário ativo." }, 409),
      json({ title: "Não autorizado." }, 401),
      () => Promise.reject(new TypeError("fetch failed")),
      json({}, 500),
    ]);
    const c = new ClienteTemplosHttp(`${BASE}/`, TOKEN, buscar);
    const pedido = { identificacao: "sec.ficticia", nome: "Secretária Fictícia", idPessoa: null };
    expect(await c.criarPrimeiroSecretario("TESTEA", pedido, "equipe")).toEqual({ ok: true, identificacao: "sec.ficticia", mensagem: MENSAGEM });
    expect(pedidos[0]!.url).toBe(`${BASE}/administracao/primeiro-secretario`);
    expect(new Headers(pedidos[0]!.init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(pedidos[0]!.init?.body))).toEqual({ codigoIgreja: "TESTEA", ...pedido, pedidoPor: "equipe" });
    expect(await c.criarPrimeiroSecretario("TESTEA", pedido, "equipe")).toEqual({ ok: false, status: 409, motivo: "A igreja já tem um Secretário ativo." });
    expect(await c.criarPrimeiroSecretario("TESTEA", pedido, "equipe")).toMatchObject({ ok: false, status: 502, motivo: expect.stringMatching(/token/) });
    expect(await c.criarPrimeiroSecretario("TESTEA", pedido, "equipe")).toMatchObject({ ok: false, status: 502 });
    expect(await c.criarPrimeiroSecretario("TESTEA", pedido, "equipe")).toMatchObject({ ok: false, status: 502 });
  });

  it("endereço: HTTPS, ou HTTP só na própria máquina", () => {
    expect(enderecoTemplos("http://localhost:5090/api/v1/")).toBe("http://localhost:5090/api/v1");
    expect(() => enderecoTemplos("http://templos.exemplo/api/v1")).toThrow(/https/);
  });
});

const configTeste = lerConfigAdmin(process.env["ADMIN_TESTE_DB_NOME"]);

describe.skipIf(!configTeste)("Primeiro Secretário pela tela, com o banco local de testes", () => {
  let pool: Pool;
  const pedidos: { codigo: string; pedido: PedidoSecretario; por: string }[] = [];
  let resposta: RespostaSecretario = { ok: true, identificacao: "sec.ficticia", mensagem: MENSAGEM };
  const falso: ClienteTemplos = {
    async criarPrimeiroSecretario(codigo, pedido, por) {
      pedidos.push({ codigo, pedido, por });
      return resposta;
    },
  };
  let agente: ReturnType<typeof request.agent>;
  let semCliente: ReturnType<typeof request.agent>;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    const multi = criarPoolAdmin(configTeste!, { multiplasInstrucoes: true });
    await multi.query(await readFile("banco/002_administracao.sql", "utf8"));
    await multi.query(`SET FOREIGN_KEY_CHECKS = 0;
      TRUNCATE empresas_pagamentos; TRUNCATE empresas_licencas; TRUNCATE empresas_computadores; TRUNCATE empresas_conexao;
      TRUNCATE empresas; TRUNCATE admin_registros; TRUNCATE admin_tentativas; TRUNCATE admin_usuarios;
      SET FOREIGN_KEY_CHECKS = 1;`);
    const base = {
      equipe: { usuario: "equipe", nome: "Equipe de Teste", senhaHash: bcrypt.hashSync("senha-da-equipe", 4) },
      conexao: { host: "localhost", porta: 3306, banco: "igreja_ficticia", usuario: "u_ficticio", senha: "senha-ficticia-1" },
    };
    const chave = lerChave(Buffer.alloc(32, 4).toString("base64"), "teste");
    await multi.query(gerarSqlImplantacao({ ...base, igreja: { codigo: "TESTEA", razao: "Igreja Fictícia", cnpj: "11222333000181", plano: "mensal", valorCentavos: 10000, diaVencimento: 10, vencimentoAnual: null, ativar: false } }, chave));
    await multi.query("INSERT INTO empresas (aplicativo, forma, codigo, razao, cnpj, plano, valor_centavos, dia_vencimento, proximo_vencimento, criada_em, atualizada_em) VALUES ('templos','web','SEMCON','Igreja Sem Conexão','12ABC34501DE35','mensal',10000,10,CURRENT_DATE,CURRENT_DATE,UTC_TIMESTAMP()), ('factoring','web','FACTA','Factoring Fictícia','11222333000181','mensal',10000,10,CURRENT_DATE,CURRENT_DATE,UTC_TIMESTAMP())");
    await multi.end();
    pool = criarPoolAdmin(configTeste!);
    const [l] = await pool.query<RowDataPacket[]>("SELECT id, codigo FROM empresas");
    for (const r of l) ids[String(r["codigo"])] = Number(r["id"]);

    const app = (cliente: ClienteTemplos | undefined) =>
      criarApp(
        { pastaPublica: ".", segredoSessao: SEGREDO, producao: false, admin: montarAdministracao(pool, undefined, cliente) },
      );
    agente = request.agent(app(falso));
    semCliente = request.agent(app(undefined));
    for (const a of [agente, semCliente]) expect((await a.post("/administracao/api/entrar").send({ usuario: "equipe", senha: "senha-da-equipe" })).status).toBe(200);
  });

  afterAll(async () => {
    await pool?.end();
  });

  const url = (codigo: string) => `/administracao/api/empresas/${ids[codigo]}/primeiro-usuario`;

  it("sem sessão: 401", async () => {
    expect((await request.agent(criarApp({ pastaPublica: ".", segredoSessao: SEGREDO, producao: false, admin: montarAdministracao(pool, undefined, falso) })).post(url("TESTEA")).send({})).status).toBe(401);
  });

  it("cria pelo Templos, devolve a mensagem uma vez e registra a ação sem a senha", async () => {
    const r = await agente.post(url("TESTEA")).send({ identificacao: "Sec.Ficticia", nome: "Secretária Fictícia", idPessoa: 7 });
    expect(r.status).toBe(201);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.body).toEqual({ identificacao: "sec.ficticia", mensagem: MENSAGEM });
    expect(pedidos.at(-1)).toEqual({ codigo: "TESTEA", pedido: { identificacao: "sec.ficticia", nome: "Secretária Fictícia", idPessoa: 7 }, por: "equipe" });
    const [reg] = await pool.query<RowDataPacket[]>("SELECT acao, texto FROM admin_registros WHERE acao = 'primeiro-usuario'");
    expect(reg).toEqual([{ acao: "primeiro-usuario", texto: "Primeiro Secretário criado no Templos: Igreja Fictícia (sec.ficticia)" }]);
  });

  it("recusas: dados inválidos, sem conexão, outro aplicativo, sem ligação configurada e a recusa do próprio Templos", async () => {
    const n = pedidos.length;
    expect((await agente.post(url("TESTEA")).send({ identificacao: "x", nome: "Alguém" })).status).toBe(400);
    expect((await agente.post(url("TESTEA")).send({ identificacao: "sec.dois", nome: "" })).status).toBe(400);
    expect((await agente.post(url("TESTEA")).send({ identificacao: "sec.dois", idPessoa: -3 })).status).toBe(400);
    expect((await agente.post(url("SEMCON")).send({ identificacao: "sec.dois", nome: "Alguém" })).status).toBe(409);
    expect((await agente.post(url("FACTA")).send({ identificacao: "sec.dois", nome: "Alguém" })).status).toBe(409);
    expect((await semCliente.post(url("TESTEA")).send({ identificacao: "sec.dois", nome: "Alguém" })).status).toBe(500);
    expect(pedidos.length).toBe(n); // nada disso chegou ao Templos

    resposta = { ok: false, status: 409, motivo: "A igreja já tem um Secretário ativo. Os demais usuários são criados por ele." };
    const r = await agente.post(url("TESTEA")).send({ identificacao: "sec.dois", nome: "Alguém" });
    expect(r.status).toBe(409);
    expect(r.body.title).toMatch(/já tem um Secretário/);
    const [reg] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM admin_registros WHERE acao = 'primeiro-usuario'");
    expect(Number(reg[0]!["n"])).toBe(1);
  });
});
