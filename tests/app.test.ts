import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { criarApp } from "../src/app.js";
import { SEGREDO } from "./apoio.js";

/** O Web App com as telas reais de publico/ e sem banco. */
const app = criarApp({ pastaPublica: path.resolve(import.meta.dirname, "..", "publico"), segredoSessao: SEGREDO, producao: false });

describe("Web App da Administração (admin.methodus.inf.br)", () => {
  it("responde à saúde e leva / para a entrada da equipe", async () => {
    expect((await request(app).get("/saude")).body).toEqual({ status: "ok", servico: "methodus-administracao" });
    const r = await request(app).get("/");
    expect(r.status).toBe(302);
    expect(r.headers["location"]).toBe("/administracao/");
  });

  it("entrega as telas e os arquivos delas, fora do Google", async () => {
    const entrada = await request(app).get("/administracao/");
    expect(entrada.status).toBe(200);
    expect(entrada.text).toContain("administracao.js");
    expect(entrada.headers["x-robots-tag"]).toContain("noindex");
    expect((await request(app).get("/administracao/empresas.html")).status).toBe(200);
    expect((await request(app).get("/assets/css/site.css")).status).toBe(200);
    expect((await request(app).get("/robots.txt")).text).toContain("Disallow: /");
  });

  it("não publica os .md e, sem banco, a API responde 503", async () => {
    expect((await request(app).get("/administracao/LEIAME.md")).status).toBe(404);
    expect((await request(app).get("/administracao/api/eu")).status).toBe(503);
  });

  it("as telas levam de volta ao site no domínio principal", async () => {
    const r = await request(app).get("/administracao/");
    expect(r.text).toContain('href="https://www.methodus.inf.br/"');
    expect(r.text).not.toContain('href="../"');
  });
});
