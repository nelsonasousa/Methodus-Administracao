import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import type { Pool, RowDataPacket } from "mysql2/promise";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "../src/administracao/montar.js";
import {
  cifrarConexao,
  cnpjValido,
  decifrarConexao,
  diasAtraso,
  errosSenhaNova,
  gerarChaveLicenca,
  gerarSenhaEquipe,
  hojeISO,
  lerChave,
  primeiroDiaMesSeguinte,
  primeiroVencimentoMensal,
  referenciaPagamento,
  somarMeses,
  trocarDia,
  vencimentoSeguinte,
} from "../src/administracao/regras.js";
import { criarApp } from "../src/app.js";
import { SEGREDO } from "./apoio.js";

describe("Administração: regras", () => {
  it("datas no fuso de Brasília", () => {
    expect(hojeISO(new Date("2026-12-07T02:30:00Z"))).toBe("2026-12-06");
    expect(somarMeses("2027-01-31", 1)).toBe("2027-02-28");
    expect(somarMeses("2026-12-15", 1)).toBe("2027-01-15");
    expect(primeiroDiaMesSeguinte("2026-12-06")).toBe("2027-01-01");
    expect(primeiroVencimentoMensal("2026-12-06", 10)).toBe("2026-12-10");
    expect(primeiroVencimentoMensal("2026-12-06", 5)).toBe("2027-01-05");
    expect(trocarDia("2027-02-10", 28)).toBe("2027-02-28");
    expect(diasAtraso("2026-12-10", "2026-12-21")).toBe(11);
    expect(diasAtraso("2026-12-10", "2026-12-01")).toBe(0);
    expect(vencimentoSeguinte("anual", "2026-12-10")).toBe("2027-12-10");
    expect(referenciaPagamento("mensal", "2026-12-10")).toBe("2026-12");
    expect(referenciaPagamento("anual", "2026-12-10")).toBe("2026-12-10 a 2027-12-09");
  });

  it("CNPJ numérico e alfanumérico", () => {
    expect(cnpjValido("11222333000181")).toBe(true);
    expect(cnpjValido("11222333000182")).toBe(false);
    expect(cnpjValido("11111111111111")).toBe(false);
    expect(cnpjValido("12ABC34501DE35")).toBe(true);
  });

  it("chave de licença, senha da equipe e cifra da conexão", () => {
    expect(gerarChaveLicenca()).toMatch(/^MTDS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(gerarSenhaEquipe()).toMatch(/^([A-Z][a-z]+-){4}\d{2}$/);
    const chave = lerChave(Buffer.alloc(32, 7).toString("base64"), "teste");
    const c = { host: "localhost", porta: 3306, banco: "igreja_x", usuario: "u_x", senha: "senha-ficticia-1" };
    const cifrada = cifrarConexao(c, chave);
    expect(cifrada.toString("utf8")).not.toContain("senha-ficticia-1");
    expect(decifrarConexao(cifrada, chave)).toEqual(c);
    expect(() => decifrarConexao(cifrada, lerChave(Buffer.alloc(32, 8).toString("base64"), "outra"))).toThrow();
  });
});

describe("Administração: senha escolhida pelo usuário", () => {
  it("aceita uma frase fácil de lembrar e recusa as fracas", () => {
    expect(errosSenhaNova("Casa azul na praia 7", "equipe", "Atual-Qualquer-1")).toEqual([]);
    expect(errosSenhaNova("curta", "equipe", "x")).toEqual(["A senha nova precisa ter pelo menos 10 caracteres."]);
    expect(errosSenhaNova("minha-Equipe-2026", "equipe", "x")).toContain("A senha nova não pode conter o seu usuário.");
    expect(errosSenhaNova("Mesma-Senha-Antiga", "equipe", "Mesma-Senha-Antiga")).toContain("A senha nova precisa ser diferente da atual.");
    expect(errosSenhaNova(" com espaço no início", "equipe", "x")).toContain("A senha nova não pode começar nem terminar com espaço.");
    expect(errosSenhaNova("aaaaaaaaaaaa", "equipe", "x")).toContain("A senha nova não pode ser um mesmo caractere repetido.");
  });
});

describe("Administração: sem banco configurado", () => {
  it("a API responde 503", async () => {
    const app = criarApp({ pastaPublica: ".", segredoSessao: SEGREDO, producao: false });
    const r = await request(app).get("/administracao/api/eu");
    expect(r.status).toBe(503);
  });
});

const configTeste = lerConfigAdmin(process.env["ADMIN_TESTE_DB_NOME"]);

describe.skipIf(!configTeste || !process.env["CHAVE_CONEXOES_TEMPLOS"])("Administração: API com o banco local de testes", () => {
  let pool: Pool;
  let instante = new Date("2026-12-06T15:00:00Z");
  let agente: ReturnType<typeof request.agent>;
  let appTeste: ReturnType<typeof criarApp>;
  const SENHA = "senha-de-teste-da-equipe";
  const SENHA_BANCO = "senha-ficticia-do-banco";
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    const multi = criarPoolAdmin(configTeste!, { multiplasInstrucoes: true });
    await multi.query(await readFile("banco/002_administracao.sql", "utf8"));
    await multi.query(`SET FOREIGN_KEY_CHECKS = 0;
      TRUNCATE empresas_pagamentos; TRUNCATE empresas_licencas; TRUNCATE empresas_computadores; TRUNCATE empresas_conexao;
      TRUNCATE empresas; TRUNCATE admin_registros; TRUNCATE admin_tentativas; TRUNCATE admin_usuarios;
      SET FOREIGN_KEY_CHECKS = 1;`);
    await multi.end();

    pool = criarPoolAdmin(configTeste!);
    const admin = montarAdministracao(pool, () => instante);
    await admin.dados.criarUsuario("equipe", "Equipe de Teste", bcrypt.hashSync(SENHA, 4));
    const app = criarApp(
      { pastaPublica: ".", segredoSessao: SEGREDO, producao: false, admin },
    );
    appTeste = app;
    agente = request.agent(app);
  });

  afterAll(async () => {
    await pool?.end();
  });

  const api = (caminho: string) => `/administracao/api${caminho}`;

  it("exige sessão e JSON", async () => {
    expect((await agente.get(api("/empresas"))).status).toBe(401);
    expect((await agente.post(api("/entrar")).type("form").send("usuario=equipe&senha=x")).status).toBe(415);
  });

  it("entra com usuário e senha da equipe", async () => {
    expect((await agente.post(api("/entrar")).send({ usuario: "equipe", senha: "errada" })).status).toBe(401);
    const r = await agente.post(api("/entrar")).send({ usuario: "Equipe", senha: SENHA });
    expect(r.status).toBe(200);
    expect(String(r.headers["set-cookie"])).toMatch(/methodus_admin=.*HttpOnly.*SameSite=Strict/i);
    const eu = await agente.get(api("/eu"));
    expect(eu.body).toMatchObject({ usuario: "equipe", nome: "Equipe de Teste", hoje: "2026-12-06" });
  });

  it("cria igreja do Templos (web) e empresa do Gerente (instalado)", async () => {
    const t = await agente.post(api("/empresas")).send({
      aplicativo: "templos", forma: "web", codigo: "igr01", razao: "Igreja Fictícia Um", cnpj: "11.222.333/0001-81",
      limiteComputadores: 3, plano: "mensal", valorCentavos: 9900, diaVencimento: 10,
    });
    expect(t.status).toBe(201);
    expect(t.body.empresa).toMatchObject({ codigo: "IGR01", situacao: "implantacao", proximoVencimento: "2026-12-10", possuiConexao: false });
    expect(t.body.chaveLicenca).toBeUndefined();
    ids["templos"] = t.body.empresa.id;

    const g = await agente.post(api("/empresas")).send({
      aplicativo: "gerente", forma: "instalado", codigo: "EMP01", razao: "Empresa Fictícia Um", cnpj: "11444777000161",
      limiteComputadores: 2, plano: "anual", valorCentavos: 120000, vencimentoAnual: "2027-01-15",
    });
    expect(g.status).toBe(201);
    expect(g.body.chaveLicenca).toMatch(/^MTDS-/);
    expect(g.body.empresa.possuiChave).toBe(true);
    ids["gerente"] = g.body.empresa.id;
    const [l] = await pool.query<RowDataPacket[]>("SELECT chave_hash FROM empresas_licencas WHERE empresa_id = ?", [ids["gerente"]]);
    expect(l[0]?.["chave_hash"]).toMatch(/^[0-9a-f]{64}$/);
    expect(l[0]?.["chave_hash"]).not.toContain(g.body.chaveLicenca);
  });

  it("recusa dados inválidos e repetidos", async () => {
    const r = await agente.post(api("/empresas")).send({
      aplicativo: "gerente", forma: "web", codigo: "igr01", razao: "X", cnpj: "11222333000182", limiteComputadores: 0, plano: "mensal", valorCentavos: 0, diaVencimento: 30,
    });
    expect(r.status).toBe(400);
    expect(r.body.erros).toEqual(expect.arrayContaining(["Este aplicativo não tem versão web.", "Confira o CNPJ: ele não é válido."]));
    const rep = await agente.post(api("/empresas")).send({
      aplicativo: "templos", forma: "web", codigo: "IGR01", razao: "Outra Igreja", cnpj: "11222333000181", limiteComputadores: 1, plano: "mensal", valorCentavos: 100, diaVencimento: 1,
    });
    expect(rep.status).toBe(400);
    expect(rep.body.erros).toEqual(["Já existe uma empresa com esse código neste aplicativo."]);
  });

  it("o mesmo CNPJ pode estar em outra empresa; só o código é único", async () => {
    const r = await agente.post(api("/empresas")).send({
      aplicativo: "templos", forma: "web", codigo: "IGR02", razao: "Igreja Fictícia Um (segundo banco)", cnpj: "11222333000181", limiteComputadores: 1, plano: "mensal", valorCentavos: 100, diaVencimento: 1,
    });
    expect(r.status).toBe(201);
    expect(r.body.empresa).toMatchObject({ codigo: "IGR02", cnpj: "11222333000181" });
    const ed = await agente.put(api(`/empresas/${ids["gerente"]}`)).send({
      razao: "Empresa Fictícia Um", cnpj: "11222333000181", limiteComputadores: 2, plano: "anual", valorCentavos: 120000, vencimentoAnual: "2027-01-15",
    });
    expect(ed.status).toBe(200);
    expect(ed.body.empresa.cnpj).toBe("11222333000181");
    await agente.put(api(`/empresas/${ids["gerente"]}`)).send({
      razao: "Empresa Fictícia Um", cnpj: "11444777000161", limiteComputadores: 2, plano: "anual", valorCentavos: 120000, vencimentoAnual: "2027-01-15",
    });
  });

  it("valor zero é aceito; o vencimento é quitado com pagamento de R$ 0,00, só para quem tem valor zero", async () => {
    const z = await agente.post(api("/empresas")).send({
      aplicativo: "gerente", forma: "instalado", codigo: "EMP00", razao: "Empresa Fictícia Sem Custo", cnpj: "11444777000161",
      limiteComputadores: 1, plano: "mensal", valorCentavos: 0, diaVencimento: 10,
    });
    expect(z.status).toBe(201);
    expect(z.body.empresa).toMatchObject({ valorCentavos: 0, proximoVencimento: "2026-12-10" });
    const negativo = await agente.put(api(`/empresas/${z.body.empresa.id}`)).send({
      razao: "Empresa Fictícia Sem Custo", cnpj: "11444777000161", limiteComputadores: 1, plano: "mensal", valorCentavos: -100, diaVencimento: 10,
    });
    expect(negativo.status).toBe(400);
    const p = await agente.post(api(`/empresas/${z.body.empresa.id}/pagamento`)).send({ valorCentavos: 0, dataPagamento: "2026-12-06" });
    expect(p.status).toBe(200);
    expect(p.body.empresa.proximoVencimento).toBe("2027-01-10");
    const pagante = await agente.post(api(`/empresas/${ids["gerente"]}/pagamento`)).send({ valorCentavos: 0, dataPagamento: "2026-12-06" });
    expect(pagante.status).toBe(400);
    expect(pagante.body.title).toBe("Informe o valor pago.");
  });

  it("ativa o aplicativo web só com a conexão cifrada gravada", async () => {
    const id = ids["templos"]!;
    expect((await agente.post(api(`/empresas/${id}/ativar`)).send({})).status).toBe(409);
    const c = await agente.post(api(`/empresas/${id}/conexao`)).send({ host: "localhost", porta: 3306, banco: "igreja_um", usuario: "u_igreja", senha: SENHA_BANCO });
    expect(c.status).toBe(200);
    expect(JSON.stringify(c.body)).not.toContain(SENHA_BANCO);
    const [l] = await pool.query<RowDataPacket[]>("SELECT conexao_cifrada FROM empresas_conexao WHERE empresa_id = ?", [id]);
    const chave = lerChave(process.env["CHAVE_CONEXOES_TEMPLOS"], "CHAVE_CONEXOES_TEMPLOS");
    expect(decifrarConexao(l[0]?.["conexao_cifrada"] as Buffer, chave).senha).toBe(SENHA_BANCO);
    const a = await agente.post(api(`/empresas/${id}/ativar`)).send({});
    expect(a.body.empresa.situacao).toBe("ativa");
    const [v] = await pool.query<RowDataPacket[]>("SELECT codigo, situacao FROM vw_templos_igrejas");
    expect(v.find((x) => x["codigo"] === "IGR01")).toEqual(expect.objectContaining({ codigo: "IGR01", situacao: "ativa" }));
  });

  it("troca de plano: primeiro vencimento no dia 1º do mês seguinte", async () => {
    const r = await agente.put(api(`/empresas/${ids["gerente"]}`)).send({
      razao: "Empresa Fictícia Um", cnpj: "11444777000161", limiteComputadores: 2, plano: "mensal", valorCentavos: 11000, diaVencimento: 20,
    });
    expect(r.status).toBe(200);
    expect(r.body.trocaPlano).toBe("2027-01-01");
    expect(r.body.empresa).toMatchObject({ plano: "mensal", diaVencimento: 1, proximoVencimento: "2027-01-01" });
  });

  it("bloqueia automaticamente depois de 10 dias e libera com o pagamento", async () => {
    const id = ids["templos"]!;
    instante = new Date("2026-12-21T15:00:00Z"); // 11 dias depois do vencimento de 10/12
    const l = await agente.get(api("/empresas"));
    const e = l.body.empresas.find((x: { id: number }) => x.id === id);
    expect(e).toMatchObject({ situacao: "bloqueada", bloqueioPorAtraso: true, diasAtraso: 11 });
    expect((await agente.post(api(`/empresas/${id}/desbloquear`)).send({})).status).toBe(409);
    expect((await agente.post(api(`/empresas/${id}/pagamento`)).send({ valorCentavos: 9900, dataPagamento: "2026-12-22" })).status).toBe(400);
    const p = await agente.post(api(`/empresas/${id}/pagamento`)).send({ valorCentavos: 9900, dataPagamento: "2026-12-21" });
    expect(p.body).toMatchObject({ liberou: true, empresa: { situacao: "ativa", proximoVencimento: "2027-01-10", diasAtraso: 0 } });
  });

  it("bloqueio manual exige motivo e não é liberado pelo pagamento", async () => {
    const id = ids["templos"]!;
    expect((await agente.post(api(`/empresas/${id}/bloquear`)).send({ motivo: "" })).status).toBe(400);
    const b = await agente.post(api(`/empresas/${id}/bloquear`)).send({ motivo: "Pedido do cliente" });
    expect(b.body.empresa).toMatchObject({ situacao: "bloqueada", motivoBloqueio: "Pedido do cliente", bloqueioPorAtraso: false });
    const p = await agente.post(api(`/empresas/${id}/pagamento`)).send({ valorCentavos: 9900, dataPagamento: "2026-12-21" });
    expect(p.body.liberou).toBe(false);
    expect((await agente.post(api(`/empresas/${id}/desbloquear`)).send({})).body.empresa.situacao).toBe("ativa");
  });

  it("nova chave só para instalado; registro das ações sem a senha do banco", async () => {
    expect((await agente.post(api(`/empresas/${ids["templos"]}/nova-chave`)).send({})).status).toBe(409);
    expect((await agente.post(api(`/empresas/${ids["gerente"]}/nova-chave`)).send({})).body.chaveLicenca).toMatch(/^MTDS-/);
    expect((await agente.post(api(`/empresas/${ids["templos"]}/suporte`)).send({})).status).toBe(204);
    const r = await agente.get(api("/registros"));
    const acoes = r.body.registros.map((x: { acao: string }) => x.acao);
    expect(acoes).toEqual(expect.arrayContaining(["entrar", "criar", "conexao", "ativar", "troca-plano", "bloqueio-automatico", "pagamento", "bloquear", "desbloquear", "nova-chave", "suporte"]));
    expect(JSON.stringify(r.body)).not.toContain(SENHA_BANCO);
  });

  it("troca a senha do usuário conectado", async () => {
    const SENHA_NOVA = "Frase fictícia de teste 42";
    expect((await request(appTeste).post(api("/trocar-senha")).send({ senhaAtual: SENHA, senhaNova: SENHA_NOVA })).status).toBe(401);
    const errada = await agente.post(api("/trocar-senha")).send({ senhaAtual: "nao-e-a-atual", senhaNova: SENHA_NOVA });
    expect(errada.status).toBe(400);
    expect(errada.body.title).toBe("A senha atual não confere.");
    const fraca = await agente.post(api("/trocar-senha")).send({ senhaAtual: SENHA, senhaNova: "curta" });
    expect(fraca.status).toBe(400);
    expect((await agente.post(api("/trocar-senha")).send({ senhaAtual: SENHA, senhaNova: SENHA_NOVA })).status).toBe(204);

    const [u] = await pool.query<RowDataPacket[]>("SELECT senha_hash FROM admin_usuarios WHERE usuario = ?", ["equipe"]);
    const hash = String(u[0]?.["senha_hash"]);
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(bcrypt.compareSync(SENHA_NOVA, hash)).toBe(true);
    expect(bcrypt.compareSync(SENHA, hash)).toBe(false);

    const outro = request.agent(appTeste);
    expect((await outro.post(api("/entrar")).send({ usuario: "equipe", senha: SENHA_NOVA })).status).toBe(200);
    const r = await agente.get(api("/registros"));
    expect(r.body.registros.map((x: { acao: string }) => x.acao)).toContain("trocar-senha");
    expect(JSON.stringify(r.body)).not.toContain(SENHA_NOVA);
  });

  it("sair apaga a sessão", async () => {
    expect((await agente.post(api("/sair")).send({})).status).toBe(204);
    expect((await agente.get(api("/eu"))).status).toBe(401);
  });

  it("depois de 5 erros, recusa novas tentativas por 15 minutos", async () => {
    for (let i = 0; i < 4; i++) await agente.post(api("/entrar")).send({ usuario: "equipe", senha: "errada" });
    const r = await agente.post(api("/entrar")).send({ usuario: "equipe", senha: SENHA });
    expect(r.status).toBe(429);
  });
});
