/**
 * Regras da Administração Methodus que não dependem de banco (LEIAME da administração, seções 1 e 2).
 * Datas sempre como texto ISO "AAAA-MM-DD", no fuso de Brasília, para não sofrer com horário de verão.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from "node:crypto";

/** Custo do bcrypt das senhas da equipe: 12 é um bom equilíbrio entre segurança e tempo na hospedagem compartilhada. */
export const CUSTO_BCRYPT = 12;

export const APLICATIVOS = ["factoring", "gerente", "templos"] as const;
export type Aplicativo = (typeof APLICATIVOS)[number];
export const FORMAS = ["instalado", "web"] as const;
export type Forma = (typeof FORMAS)[number];
export const PLANOS = ["mensal", "anual"] as const;
export type Plano = (typeof PLANOS)[number];
export type Situacao = "implantacao" | "ativa" | "bloqueada";

/** Aplicativos que têm versão web (decisões de 03/12/2026 e 06/12/2026). */
export const APLICATIVOS_WEB: readonly Aplicativo[] = ["factoring", "templos"];

export const NOMES_APLICATIVO: Record<Aplicativo, string> = {
  factoring: "Methodus Factoring",
  gerente: "Methodus Gerente",
  templos: "Methodus Templos",
};

/** Aviso ao entrar depois de 5 dias de atraso; bloqueio automático depois do 10º dia. */
export const DIAS_AVISO = 5;
export const DIAS_BLOQUEIO = 10;

/** Entrada: no máximo 5 erros por usuário ou IP a cada 15 minutos; sessão de 30 minutos sem uso. */
export const MAX_FALHAS = 5;
export const JANELA_FALHAS_MS = 15 * 60 * 1000;
export const DURACAO_SESSAO_MS = 30 * 60 * 1000;

export const FUSO = "America/Sao_Paulo";

// ---------- Datas ----------

/** Data de hoje (ou do instante dado) no fuso de Brasília. */
export function hojeISO(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

function partes(d: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error(`Data inválida: ${d}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function iso(ano: number, mes: number, dia: number): string {
  return `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function ultimoDia(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

export function dataValida(d: unknown): d is string {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [a, m, dia] = partes(d);
  return m >= 1 && m <= 12 && dia >= 1 && dia <= ultimoDia(a, m);
}

/** Soma meses mantendo o dia; se o mês não tiver o dia, usa o último dia do mês. */
export function somarMeses(d: string, meses: number): string {
  const [a, m, dia] = partes(d);
  const total = a * 12 + (m - 1) + meses;
  const na = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return iso(na, nm, Math.min(dia, ultimoDia(na, nm)));
}

export function diasEntre(de: string, ate: string): number {
  const [a1, m1, d1] = partes(de);
  const [a2, m2, d2] = partes(ate);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86_400_000);
}

/** Dia 1º do mês seguinte (regra da troca de plano, decisão de 03/12/2026). */
export function primeiroDiaMesSeguinte(hoje: string): string {
  const [a, m] = partes(hoje);
  return somarMeses(iso(a, m, 1), 1);
}

/** Primeiro vencimento de um plano mensal novo: o dia escolhido neste mês, ou no próximo se já passou [recomendação]. */
export function primeiroVencimentoMensal(hoje: string, dia: number): string {
  const [a, m, d] = partes(hoje);
  return d <= dia ? iso(a, m, dia) : somarMeses(iso(a, m, dia), 1);
}

/** Mesmo mês de uma data, com outro dia (troca do dia de vencimento do plano mensal). */
export function trocarDia(d: string, dia: number): string {
  const [a, m] = partes(d);
  return iso(a, m, Math.min(dia, ultimoDia(a, m)));
}

/** Dias de atraso: quanto tempo passou do vencimento não pago. */
export function diasAtraso(proximoVencimento: string, hoje: string): number {
  return Math.max(0, diasEntre(proximoVencimento, hoje));
}

/** Vencimento seguinte, depois de um pagamento. */
export function vencimentoSeguinte(plano: Plano, vencimento: string): string {
  return somarMeses(vencimento, plano === "anual" ? 12 : 1);
}

/** Referência do pagamento: "AAAA-MM" no mensal; período da anuidade no anual. */
export function referenciaPagamento(plano: Plano, vencimento: string): string {
  if (plano === "mensal") return vencimento.slice(0, 7);
  const fim = somarMeses(vencimento, 12);
  const [a, m, d] = partes(fim);
  const vespera = new Date(Date.UTC(a, m - 1, d - 1));
  return `${vencimento} a ${vespera.toISOString().slice(0, 10)}`;
}

// ---------- CNPJ e código ----------

/** Só letras e números, em maiúsculas: "11.222.333/0001-81" → "11222333000181". */
export function normalizarCnpj(valor: unknown): string {
  return String(valor ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** CNPJ numérico ou alfanumérico (IN RFB 2.229/2024): 12 posições com letras ou números e 2 dígitos verificadores. */
export function cnpjValido(valor: string): boolean {
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(valor) || /^(\d)\1{13}$/.test(valor)) return false;
  const dv = (base: string): number => {
    let soma = 0;
    let peso = 2;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(valor.slice(0, 12));
  const d2 = dv(valor.slice(0, 12) + d1);
  return valor.slice(12) === `${d1}${d2}`;
}

export function codigoValido(codigo: string): boolean {
  return /^[0-9A-Z]{3,20}$/.test(codigo);
}

// ---------- Chave de licença dos sistemas instalados ----------

const ALFABETO_CHAVE = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Chave MTDS-XXXX-XXXX-XXXX, sem letras parecidas com números. Mostrada uma única vez. */
export function gerarChaveLicenca(): string {
  const parte = () => Array.from({ length: 4 }, () => ALFABETO_CHAVE[randomInt(ALFABETO_CHAVE.length)]).join("");
  return `MTDS-${parte()}-${parte()}-${parte()}`;
}

/** O banco guarda só o SHA-256 da chave (a chave tem 60 bits aleatórios e é conferida pelo servidor de licenças). */
export function hashChave(chave: string): string {
  return createHash("sha256").update(chave.toUpperCase(), "utf8").digest("hex");
}

// ---------- Conexão com o banco do cliente (aplicativos web) ----------

export interface ConexaoBanco {
  host: string;
  porta: number;
  banco: string;
  usuario: string;
  senha: string;
}

export function conexaoValida(c: Partial<ConexaoBanco>): c is ConexaoBanco {
  return (
    typeof c.host === "string" && /^[A-Za-z0-9.-]{1,120}$/.test(c.host) &&
    typeof c.porta === "number" && Number.isInteger(c.porta) && c.porta >= 1 && c.porta <= 65535 &&
    typeof c.banco === "string" && /^[A-Za-z0-9_$]{1,64}$/.test(c.banco) &&
    typeof c.usuario === "string" && /^[A-Za-z0-9_.$-]{1,80}$/.test(c.usuario) &&
    typeof c.senha === "string" && c.senha.length >= 8 && c.senha.length <= 200
  );
}

/** Lê a chave de 32 bytes (base64) de um aplicativo. */
export function lerChave(base64: string | undefined, nome: string): Buffer {
  const chave = Buffer.from(base64 ?? "", "base64");
  if (chave.length !== 32) throw new Error(`${nome} precisa ter 32 bytes em base64.`);
  return chave;
}

/** AES-256-GCM: [12 bytes do IV][16 bytes da etiqueta][texto cifrado]. */
export function cifrarConexao(c: ConexaoBanco, chave: Buffer): Buffer {
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chave, iv);
  const corpo = Buffer.concat([cifra.update(JSON.stringify(c), "utf8"), cifra.final()]);
  return Buffer.concat([iv, cifra.getAuthTag(), corpo]);
}

export function decifrarConexao(dados: Buffer, chave: Buffer): ConexaoBanco {
  const decifra = createDecipheriv("aes-256-gcm", chave, dados.subarray(0, 12));
  decifra.setAuthTag(dados.subarray(12, 28));
  const texto = Buffer.concat([decifra.update(dados.subarray(28)), decifra.final()]).toString("utf8");
  return JSON.parse(texto) as ConexaoBanco;
}

// ---------- Senha da equipe ----------

const PALAVRAS = ["Sol", "Mar", "Rio", "Flor", "Casa", "Ponte", "Vento", "Pedra", "Lua", "Campo", "Trem", "Livro", "Nuvem", "Folha", "Farol", "Serra", "Praia", "Ilha", "Ouro", "Prata", "Cedro", "Vale", "Monte", "Areia"];

/** Senha inicial de um usuário da equipe: quatro palavras e dois números, fácil de digitar e difícil de adivinhar. */
export function gerarSenhaEquipe(): string {
  const p = Array.from({ length: 4 }, () => PALAVRAS[randomInt(PALAVRAS.length)]);
  return `${p.join("-")}-${randomInt(10, 100)}`;
}

/** Senha escolhida pelo próprio usuário da equipe: de 10 a 200 caracteres. Uma frase curta é fácil de lembrar. */
export const SENHA_MIN = 10;
export const SENHA_MAX = 200;

/** Confere a senha nova escolhida na troca de senha. Devolve as mensagens de erro (vazio = aceita). */
export function errosSenhaNova(nova: string, usuario: string, atual: string): string[] {
  const erros: string[] = [];
  if (nova.length < SENHA_MIN) erros.push(`A senha nova precisa ter pelo menos ${SENHA_MIN} caracteres.`);
  if (nova.length > SENHA_MAX) erros.push(`A senha nova pode ter no máximo ${SENHA_MAX} caracteres.`);
  if (nova.trim() !== nova) erros.push("A senha nova não pode começar nem terminar com espaço.");
  if (nova.toLowerCase().includes(usuario.toLowerCase())) erros.push("A senha nova não pode conter o seu usuário.");
  if (nova === atual) erros.push("A senha nova precisa ser diferente da atual.");
  if (/^(.)\1+$/.test(nova)) erros.push("A senha nova não pode ser um mesmo caractere repetido.");
  return erros;
}
