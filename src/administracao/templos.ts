/**
 * Chamadas da Administração ao Templos (decisão do usuário de 08/12/2026): o primeiro Secretário de cada igreja é
 * criado pelas telas da Administração, mas quem grava é o próprio Templos, que conhece o banco e as regras dele
 * (Templos/Codigo/sistema/servidor/rotas/administracao.ts). A Administração não acessa o banco da igreja.
 *
 * Variáveis: TEMPLOS_API_URL (https://<Templos>/api/v1) e TEMPLOS_API_TOKEN (o mesmo TOKEN_ADMINISTRACAO do Templos).
 */
export interface PedidoSecretario {
  identificacao: string;
  nome: string;
  idPessoa: number | null;
}

/** Resposta do Templos: ok, com a mensagem de acesso; ou recusa, com o status e o motivo dado pelo Templos. */
export type RespostaSecretario =
  | { ok: true; identificacao: string; mensagem: string }
  | { ok: false; status: number; motivo: string };

export interface ClienteTemplos {
  criarPrimeiroSecretario(codigoIgreja: string, pedido: PedidoSecretario, pedidoPor: string): Promise<RespostaSecretario>;
}

const TEMPO_LIMITE_MS = 60_000; // a primeira abertura de uma igreja nova cria a estrutura do banco

/** Endereço: HTTPS, ou HTTP só na própria máquina (desenvolvimento). Sem barra no fim. */
export function enderecoTemplos(bruto: string): string {
  const u = new URL(bruto);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("TEMPLOS_API_URL precisa usar https://.");
  return u.toString().replace(/\/+$/, "");
}

export class ClienteTemplosHttp implements ClienteTemplos {
  private readonly base: string;

  constructor(base: string, private readonly token: string, private readonly buscar: typeof fetch = fetch) {
    this.base = enderecoTemplos(base);
  }

  async criarPrimeiroSecretario(codigoIgreja: string, pedido: PedidoSecretario, pedidoPor: string): Promise<RespostaSecretario> {
    let r: Response;
    try {
      r = await this.buscar(`${this.base}/administracao/primeiro-secretario`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ codigoIgreja, ...pedido, pedidoPor }),
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
    } catch {
      return { ok: false, status: 502, motivo: "Não foi possível falar com o Templos. Tente de novo em instantes." };
    }
    const corpo = (await r.json().catch(() => ({}))) as { title?: unknown; identificacao?: unknown; mensagem?: unknown };
    if (r.status === 201 && typeof corpo.mensagem === "string" && typeof corpo.identificacao === "string") {
      return { ok: true, identificacao: corpo.identificacao, mensagem: corpo.mensagem };
    }
    if (r.status === 401) return { ok: false, status: 502, motivo: "O Templos recusou o token da Administração (TEMPLOS_API_TOKEN)." };
    const motivo = typeof corpo.title === "string" ? corpo.title : `O Templos respondeu HTTP ${r.status}.`;
    return { ok: false, status: r.status >= 400 && r.status < 500 ? r.status : 502, motivo };
  }
}
