import bcrypt from "bcryptjs";
import express, { type NextFunction, type Request, type RequestHandler, type Response, Router } from "express";
import { CUSTO_BCRYPT } from "./regras.js";
import type { DadosAdministracao } from "./dados.js";
import { DIAS_AVISO, DIAS_BLOQUEIO, errosSenhaNova, JANELA_FALHAS_MS, MAX_FALHAS, NOMES_APLICATIVO } from "./regras.js";
import { type Contexto, ErroRegra, type ServicoAdministracao } from "./servico.js";
import type { SessaoAdmin, SessoesAdministracao } from "./sessao.js";

export interface DependenciasAdmin {
  dados: DadosAdministracao;
  servico: ServicoAdministracao;
}

// Hash usado quando o usuário não existe, para a resposta levar o mesmo tempo (não revela quem existe).
let hashFicticio: string | undefined;
const obterHashFicticio = () => (hashFicticio ??= bcrypt.hashSync("usuario-inexistente", CUSTO_BCRYPT));

type Tratador = (req: Request, res: Response, sessao: SessaoAdmin) => Promise<void>;

/**
 * API da Administração, montada em /administracao/api.
 * Toda rota, exceto entrar, exige a sessão da equipe. Os pedidos que mudam algo só aceitam JSON,
 * o que, junto com o cookie SameSite=Strict, impede o envio por formulários de outros sites.
 */
export function rotasAdministracao(deps: DependenciasAdmin, sessoes: SessoesAdministracao): Router {
  const r = Router();
  r.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" && req.method !== "HEAD" && !req.is("application/json")) {
      res.status(415).json({ title: "Envie os dados em JSON.", status: 415 });
      return;
    }
    next();
  });
  r.use(express.json({ limit: "32kb" }));

  const ctx = (req: Request, s: SessaoAdmin): Contexto => ({ usuario: s.usuario, ip: req.ip ?? null });
  const idDe = (req: Request): number => {
    const id = Number(req.params["id"]);
    if (!Number.isInteger(id) || id <= 0) throw new ErroRegra(["Empresa não encontrada."], 404);
    return id;
  };
  const corpo = (req: Request): Record<string, unknown> =>
    req.body && typeof req.body === "object" && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};

  /** Exige sessão, renova o prazo e transforma ErroRegra em resposta. */
  const comSessao = (f: Tratador): RequestHandler => async (req: Request, res: Response, next: NextFunction) => {
    const s = sessoes.ler(req);
    if (!s) {
      res.status(401).json({ title: "Sessão expirada. Entre de novo.", status: 401 });
      return;
    }
    sessoes.gravar(res, s);
    try {
      await f(req, res, s);
    } catch (e) {
      if (e instanceof ErroRegra) {
        res.status(e.status).json({ title: e.mensagens[0], erros: e.mensagens, status: e.status });
        return;
      }
      next(e);
    }
  };

  // ---------- Entrar e sair ----------
  r.post("/entrar", async (req, res) => {
    const usuario = typeof req.body?.usuario === "string" ? req.body.usuario.trim().toLowerCase().slice(0, 40) : "";
    const senha = typeof req.body?.senha === "string" ? req.body.senha : "";
    const ip = req.ip ?? "";
    if (!usuario || !senha) {
      res.status(400).json({ title: "Informe o usuário e a senha.", status: 400 });
      return;
    }
    if ((await deps.dados.falhasRecentes(usuario, ip, JANELA_FALHAS_MS)) >= MAX_FALHAS) {
      res.status(429).json({ title: "Muitas tentativas sem sucesso. Aguarde alguns minutos.", status: 429 });
      return;
    }
    const u = await deps.dados.buscarUsuario(usuario);
    const ok = await bcrypt.compare(senha, u?.senhaHash ?? obterHashFicticio());
    if (!u || !u.ativo || !ok) {
      await deps.dados.registrarTentativa(usuario, ip, false);
      res.status(401).json({ title: "Usuário ou senha incorretos.", status: 401 });
      return;
    }
    await deps.dados.registrarTentativa(usuario, ip, true);
    await deps.dados.marcarAcesso(u.usuario);
    await deps.dados.registrar({ usuario: u.usuario, empresaId: null, acao: "entrar", texto: "Entrada na Administração", ip });
    sessoes.gravar(res, { usuario: u.usuario, nome: u.nome });
    res.json({ usuario: u.usuario, nome: u.nome });
  });

  r.post("/sair", (_req, res) => {
    sessoes.apagar(res);
    res.status(204).end();
  });

  r.get(
    "/eu",
    comSessao(async (_req, res, s) => {
      res.json({ usuario: s.usuario, nome: s.nome, hoje: deps.servico.hoje(), diasAviso: DIAS_AVISO, diasBloqueio: DIAS_BLOQUEIO, aplicativos: NOMES_APLICATIVO });
    }),
  );

  // Troca de senha pelo próprio usuário da equipe. A senha atual errada conta como tentativa sem sucesso,
  // com o mesmo limite da entrada, para a sessão aberta não servir para adivinhar a senha.
  r.post(
    "/trocar-senha",
    comSessao(async (req, res, s) => {
      const c = corpo(req);
      const atual = typeof c["senhaAtual"] === "string" ? c["senhaAtual"] : "";
      const nova = typeof c["senhaNova"] === "string" ? c["senhaNova"] : "";
      const ip = req.ip ?? "";
      if (!atual || !nova) throw new ErroRegra(["Informe a senha atual e a senha nova."]);
      if ((await deps.dados.falhasRecentes(s.usuario, ip, JANELA_FALHAS_MS)) >= MAX_FALHAS) {
        throw new ErroRegra(["Muitas tentativas sem sucesso. Aguarde alguns minutos."], 429);
      }
      const u = await deps.dados.buscarUsuario(s.usuario);
      if (!u || !u.ativo) throw new ErroRegra(["Sessão expirada. Entre de novo."], 401);
      if (!(await bcrypt.compare(atual, u.senhaHash))) {
        await deps.dados.registrarTentativa(u.usuario, ip, false);
        throw new ErroRegra(["A senha atual não confere."]);
      }
      const erros = errosSenhaNova(nova, u.usuario, atual);
      if (erros.length) throw new ErroRegra(erros);
      await deps.dados.trocarSenha(u.usuario, await bcrypt.hash(nova, CUSTO_BCRYPT));
      await deps.dados.registrar({ usuario: u.usuario, empresaId: null, acao: "trocar-senha", texto: "Senha trocada pelo próprio usuário", ip });
      res.status(204).end();
    }),
  );

  // TEMPORÁRIO (09/12/2026): mostra só para a equipe conectada os cabeçalhos de IP que chegam pelo CDN da
  // Hostinger, para descobrir onde vem o IP real do visitante (correção do bloqueio por IP). Retirar depois.
  r.get(
    "/diagnostico-ip",
    comSessao(async (req, res) => {
      const nomes = ["x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip", "x-client-ip", "x-cluster-client-ip", "forwarded", "via", "x-forwarded-proto", "x-forwarded-host"];
      const cabecalhos: Record<string, string> = {};
      for (const n of nomes) {
        const v = req.headers[n];
        if (v !== undefined) cabecalhos[n] = Array.isArray(v) ? v.join(", ") : v;
      }
      for (const [n, v] of Object.entries(req.headers)) {
        if (/ip|forward|client|cdn|hcdn/i.test(n) && !(n in cabecalhos) && v !== undefined) cabecalhos[n] = Array.isArray(v) ? v.join(", ") : String(v);
      }
      res.json({ reqIp: req.ip ?? null, ips: req.ips, remoto: req.socket.remoteAddress ?? null, cabecalhos });
    }),
  );

  // ---------- Empresas ----------
  r.get(
    "/empresas",
    comSessao(async (_req, res) => {
      res.json({ hoje: deps.servico.hoje(), empresas: await deps.servico.listar() });
    }),
  );

  r.post(
    "/empresas",
    comSessao(async (req, res, s) => {
      res.status(201).json(await deps.servico.criar(corpo(req), ctx(req, s)));
    }),
  );

  r.put(
    "/empresas/:id",
    comSessao(async (req, res, s) => {
      res.json(await deps.servico.editar(idDe(req), corpo(req), ctx(req, s)));
    }),
  );

  r.post(
    "/empresas/:id/ativar",
    comSessao(async (req, res, s) => {
      res.json({ empresa: await deps.servico.ativar(idDe(req), ctx(req, s)) });
    }),
  );

  r.post(
    "/empresas/:id/bloquear",
    comSessao(async (req, res, s) => {
      res.json({ empresa: await deps.servico.bloquear(idDe(req), corpo(req)["motivo"], ctx(req, s)) });
    }),
  );

  r.post(
    "/empresas/:id/desbloquear",
    comSessao(async (req, res, s) => {
      res.json({ empresa: await deps.servico.desbloquear(idDe(req), ctx(req, s)) });
    }),
  );

  r.post(
    "/empresas/:id/pagamento",
    comSessao(async (req, res, s) => {
      res.json(await deps.servico.pagar(idDe(req), corpo(req), ctx(req, s)));
    }),
  );

  r.post(
    "/empresas/:id/nova-chave",
    comSessao(async (req, res, s) => {
      res.json(await deps.servico.novaChave(idDe(req), ctx(req, s)));
    }),
  );

  r.post(
    "/empresas/:id/conexao",
    comSessao(async (req, res, s) => {
      res.json({ empresa: await deps.servico.gravarConexao(idDe(req), corpo(req), ctx(req, s)) });
    }),
  );

  r.post(
    "/empresas/:id/primeiro-usuario",
    comSessao(async (req, res, s) => {
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json(await deps.servico.primeiroUsuario(idDe(req), corpo(req), ctx(req, s)));
    }),
  );

  r.post(
    "/empresas/:id/suporte",
    comSessao(async (req, res, s) => {
      await deps.servico.registrarSuporte(idDe(req), ctx(req, s));
      res.status(204).end();
    }),
  );

  r.get(
    "/registros",
    comSessao(async (_req, res) => {
      res.json({ registros: await deps.dados.ultimosRegistros(50) });
    }),
  );

  r.use((_req, res) => {
    res.status(404).json({ title: "Recurso não encontrado.", status: 404 });
  });

  return r;
}
