import path from "node:path";
import express, { type ErrorRequestHandler } from "express";
import { rotasLeitura, type TokensLeitura } from "./administracao/leitura.js";
import { type DependenciasAdmin, rotasAdministracao } from "./administracao/rotas.js";
import { SessoesAdministracao } from "./administracao/sessao.js";

export interface OpcoesApp {
  /** Pasta com as telas (publico/: administracao/ e assets/). */
  pastaPublica: string;
  /** Segredo que assina o cookie de sessão (32+ caracteres). */
  segredoSessao: string;
  /** Em produção, o cookie só trafega por HTTPS. */
  producao: boolean;
  /** Administração (banco único da contratação). Sem ela, /administracao/api responde 503. */
  admin?: DependenciasAdmin;
  /** Tokens com que os aplicativos web leem a Administração (leitura.ts). */
  tokensLeitura?: TokensLeitura;
}

/**
 * Web App da Administração Methodus (admin.methodus.inf.br), separado do site em 09/12/2026:
 * - telas da equipe em /administracao/ e API em /administracao/api;
 * - leitura pelos aplicativos web em /administracao/api/leitura (token, sem sessão);
 * - "/" leva à entrada da equipe. As páginas públicas ficam no domínio principal (projeto Methodus Site).
 * Os caminhos continuam os mesmos de antes da separação, para o Templos (ADMIN_API_URL) não mudar.
 */
export function criarApp(opcoes: OpcoesApp) {
  const app = express();
  app.disable("x-powered-by");
  // Atrás do proxy da Hostinger: req.ip e o cookie Secure dependem disso.
  app.set("trust proxy", 1);

  // Cabeçalhos de segurança. Área restrita: tudo fora do Google.
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  app.get("/saude", (_req, res) => {
    res.json({ status: "ok", servico: "methodus-administracao" });
  });

  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send("User-agent: *\nDisallow: /\n");
  });

  if (opcoes.admin) {
    app.use("/administracao/api/leitura", rotasLeitura(opcoes.admin.dados.pool, opcoes.tokensLeitura ?? {}));
    app.use("/administracao/api", rotasAdministracao(opcoes.admin, new SessoesAdministracao(opcoes.segredoSessao, opcoes.producao)));
  } else {
    app.use("/administracao/api", (_req, res) => {
      res.status(503).json({ title: "A Administração não está configurada neste servidor.", status: 503 });
    });
  }

  app.get("/", (_req, res) => res.redirect(302, "/administracao/"));

  // Telas. LEIAME e outros .md não são publicados.
  app.use((req, res, next) => {
    if (/\.md$/i.test(req.path)) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.use(express.static(path.resolve(opcoes.pastaPublica), { extensions: ["html"], index: "index.html" }));

  app.use((_req, res) => {
    res.status(404).type("text/plain; charset=utf-8").send("Página não encontrada.");
  });

  const tratarErro: ErrorRequestHandler = (err, req, res, _next) => {
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ title: "O corpo do pedido não é um JSON válido.", status: 400 });
      return;
    }
    console.error(`Erro em ${req.method} ${req.path}:`, err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(500).json({ title: "Erro inesperado. Tente de novo em instantes.", status: 500 });
  };
  app.use(tratarErro);

  return app;
}
