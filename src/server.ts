import { randomBytes } from "node:crypto";
import path from "node:path";
import { criarApp } from "./app.js";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "./administracao/montar.js";

/**
 * Entrada do Web App. Regras da hospedagem (aprendidas no Templos em 08/12/2026):
 * - sem "await" no topo do módulo: a Hostinger carrega a entrada com require() (lsnode.js);
 * - uma variável que falta ou está fora do formato desliga só a parte dela, nunca o servidor inteiro;
 *   as mensagens citam o nome da variável, nunca o valor.
 */

function tentar<T>(oQue: string, f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    console.error(`Configuração inválida (${oQue}): ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

function iniciar(): void {
  const porta = Number(process.env["PORT"] ?? 8081);
  const producao = process.env["NODE_ENV"] === "production";

  let segredoSessao = process.env["SESSAO_SEGREDO"] ?? "";
  if (segredoSessao.length < 32) {
    console.error("Configuração inválida (SESSAO_SEGREDO): precisa ter 32 caracteres ou mais. Usando um segredo provisório: as sessões caem a cada reinício.");
    segredoSessao = randomBytes(32).toString("base64url");
  }

  const admin = tentar("ADMIN_DB_* ou CHAVE_CONEXOES_*", () => {
    const c = lerConfigAdmin();
    return c ? montarAdministracao(criarPoolAdmin(c)) : null;
  });

  // Token com que o Templos lê a Administração (TOKEN_LEITURA_TEMPLOS; leitura.ts).
  const tokensLeitura = process.env["TOKEN_LEITURA_TEMPLOS"] ? { templos: process.env["TOKEN_LEITURA_TEMPLOS"] } : {};

  // Telas: publico/ ao lado de src/ ou dist/, calculado a partir deste arquivo (não da pasta de trabalho).
  const pastaPublica = path.resolve(import.meta.dirname, "..", "publico");

  criarApp({ pastaPublica, segredoSessao, producao, tokensLeitura, ...(admin ? { admin } : {}) }).listen(porta, () => {
    console.log(`Administração Methodus ouvindo na porta ${porta}`);
    console.log(admin ? `Administração ligada${producao ? "" : ` (banco ${process.env["ADMIN_DB_NOME"]})`}.` : "Administração desligada (sem ADMIN_DB_*): /administracao/api responde 503.");
  });
}

try {
  iniciar();
} catch (e) {
  console.error(`Administração Methodus não iniciou: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
