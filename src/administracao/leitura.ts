/**
 * Leitura da Administração pelos aplicativos web, por API (decisão do usuário de 08/12/2026).
 * O hPanel só permite um usuário por banco, com acesso total, por isso os aplicativos não leem o banco da
 * Administração direto: eles pedem aqui, com um token próprio, e recebem só o que a visão do aplicativo mostra.
 *
 *   GET /administracao/api/leitura/templos/igrejas/:codigo  → a igreja (404 se não existe)
 *   GET /administracao/api/leitura/templos/igrejas          → { codigos: [...] } (backup e atualização dos bancos)
 *
 * - Autenticação: cabeçalho "Authorization: Bearer <token>"; o token fica só nas variáveis de ambiente
 *   (TOKEN_LEITURA_TEMPLOS aqui e ADMIN_API_TOKEN no Templos). Sem token configurado, as rotas respondem 503.
 * - Os dados vêm da visão vw_templos_igrejas (contrato em Templos/Codigo/sistema/banco/administracao/LEIAME.md).
 *   A conexão continua cifrada com a chave do Templos: este servidor nunca a decifra para responder.
 * - Só leitura; nada é gravado e nada vai para o registro de ações.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { type Request, type Response, Router } from "express";
import type { Pool, RowDataPacket } from "mysql2/promise";

/** Tokens de leitura por aplicativo (32 caracteres ou mais). */
export interface TokensLeitura {
  templos?: string;
}

export const TAMANHO_MINIMO_TOKEN = 32;

const resumo = (t: string): Buffer => createHash("sha256").update(t, "utf8").digest();

/** Confere o token sem revelar, pelo tempo de resposta, quanto dele está certo. */
export function tokenConfere(recebido: string, esperado: string): boolean {
  return timingSafeEqual(resumo(recebido), resumo(esperado));
}

export function rotasLeitura(pool: Pool, tokens: TokensLeitura): Router {
  const r = Router();
  const tokenTemplos = tokens.templos && tokens.templos.length >= TAMANHO_MINIMO_TOKEN ? tokens.templos : null;

  r.use((req: Request, res: Response, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.status(405).json({ title: "Só leitura.", status: 405 });
      return;
    }
    next();
  });

  const autorizado = (req: Request, res: Response): boolean => {
    if (!tokenTemplos) {
      res.status(503).json({ title: "A leitura do Templos não está configurada neste servidor.", status: 503 });
      return false;
    }
    const m = /^Bearer (.+)$/.exec(req.get("authorization") ?? "");
    if (!m || !tokenConfere(m[1]!, tokenTemplos)) {
      res.status(401).json({ title: "Não autorizado.", status: 401 });
      return false;
    }
    return true;
  };

  r.get("/templos/igrejas/:codigo", async (req, res, next) => {
    if (!autorizado(req, res)) return;
    const codigo = String(req.params["codigo"] ?? "").trim().toUpperCase();
    if (!/^[0-9A-Z]{3,20}$/.test(codigo)) {
      res.status(404).json({ title: "Igreja não encontrada.", status: 404 });
      return;
    }
    try {
      const [l] = await pool.query<RowDataPacket[]>(
        "SELECT codigo, nome, situacao, aviso_atraso, conexao_cifrada FROM vw_templos_igrejas WHERE codigo = ? LIMIT 1",
        [codigo],
      );
      const i = l[0];
      if (!i) {
        res.status(404).json({ title: "Igreja não encontrada.", status: 404 });
        return;
      }
      res.json({
        codigo: String(i["codigo"]),
        nome: String(i["nome"]),
        situacao: String(i["situacao"]),
        avisoAtraso: Number(i["aviso_atraso"]) === 1,
        conexaoCifrada: i["conexao_cifrada"] ? (i["conexao_cifrada"] as Buffer).toString("base64") : null,
      });
    } catch (e) {
      next(e);
    }
  });

  r.get("/templos/igrejas", async (req, res, next) => {
    if (!autorizado(req, res)) return;
    try {
      const [l] = await pool.query<RowDataPacket[]>("SELECT codigo FROM vw_templos_igrejas ORDER BY codigo");
      res.json({ codigos: l.map((x) => String(x["codigo"])) });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
