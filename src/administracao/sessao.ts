import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { DURACAO_SESSAO_MS } from "./regras.js";

/**
 * Sessão da equipe na Administração: cookie assinado (HMAC-SHA256), sem nada guardado no servidor.
 * HttpOnly, SameSite=Strict, caminho /administracao e, em produção, Secure.
 * Expira após 30 minutos sem uso: cada pedido válido renova o prazo.
 */
export const COOKIE_ADMIN = "methodus_admin";
const CAMINHO = "/administracao";

export interface SessaoAdmin {
  usuario: string;
  nome: string;
}

interface Conteudo {
  u: string;
  n: string;
  x: number;
}

export class SessoesAdministracao {
  constructor(
    private readonly segredo: string,
    private readonly producao: boolean,
    private readonly agora: () => number = Date.now,
  ) {
    if (segredo.length < 32) throw new Error("SESSAO_SEGREDO precisa ter 32 caracteres ou mais.");
  }

  // O prefixo separa as assinaturas da Administração das do Repositório XML, que usam o mesmo segredo.
  private assinar(dados: string): string {
    return createHmac("sha256", this.segredo).update(`admin:${dados}`).digest("base64url");
  }

  gravar(res: Response, s: SessaoAdmin): void {
    const c: Conteudo = { u: s.usuario, n: s.nome, x: this.agora() + DURACAO_SESSAO_MS };
    const dados = Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
    res.cookie(COOKIE_ADMIN, `${dados}.${this.assinar(dados)}`, {
      httpOnly: true,
      secure: this.producao,
      sameSite: "strict",
      path: CAMINHO,
      maxAge: DURACAO_SESSAO_MS,
    });
  }

  ler(req: Request): SessaoAdmin | null {
    const bruto = lerCookie(req.headers.cookie, COOKIE_ADMIN);
    if (!bruto) return null;
    const [dados, assinatura] = bruto.split(".");
    if (!dados || !assinatura) return null;
    const esperada = Buffer.from(this.assinar(dados));
    const recebida = Buffer.from(assinatura);
    if (esperada.length !== recebida.length || !timingSafeEqual(esperada, recebida)) return null;
    try {
      const c = JSON.parse(Buffer.from(dados, "base64url").toString("utf8")) as Conteudo;
      if (typeof c.u !== "string" || typeof c.n !== "string" || typeof c.x !== "number") return null;
      if (c.x < this.agora()) return null;
      return { usuario: c.u, nome: c.n };
    } catch {
      return null;
    }
  }

  apagar(res: Response): void {
    res.clearCookie(COOKIE_ADMIN, { path: CAMINHO, httpOnly: true, secure: this.producao, sameSite: "strict" });
  }
}

function lerCookie(cabecalho: string | undefined, nome: string): string | null {
  if (!cabecalho) return null;
  for (const parte of cabecalho.split(";")) {
    const i = parte.indexOf("=");
    if (i > 0 && parte.slice(0, i).trim() === nome) {
      try {
        return decodeURIComponent(parte.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
