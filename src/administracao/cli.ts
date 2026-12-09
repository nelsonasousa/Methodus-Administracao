/**
 * Comandos da Administração, rodados na máquina (ou pelo cron da hospedagem, no caso da rotina diária):
 *   npm run admin:banco                          aplica banco/002_administracao.sql no banco ADMIN_DB_NOME
 *   npm run admin:usuario -- <usuario> "<Nome>"  cria um usuário da equipe; a senha inicial aparece uma única vez
 *   npm run admin:rotina                         bloqueio automático das empresas com mais de 10 dias de atraso
 * Opção --teste: usa o banco ADMIN_TESTE_DB_NOME em vez de ADMIN_DB_NOME.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { CUSTO_BCRYPT } from "./regras.js";
import { DadosAdministracao } from "./dados.js";
import { criarPoolAdmin, lerConfigAdmin, montarAdministracao } from "./montar.js";
import { gerarSenhaEquipe } from "./regras.js";

const args = process.argv.slice(2).filter((a) => a !== "--teste");
const teste = process.argv.includes("--teste");
const comando = args[0];

async function principal(): Promise<void> {
  const config = lerConfigAdmin(teste ? process.env["ADMIN_TESTE_DB_NOME"] : process.env["ADMIN_DB_NOME"]);
  if (!config) throw new Error("Configure ADMIN_DB_HOST, ADMIN_DB_USUARIO, ADMIN_DB_SENHA e ADMIN_DB_NOME (ou ADMIN_TESTE_DB_NOME) no .env.");

  if (comando === "aplicar-banco") {
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const sql = await readFile(path.join(raiz, "banco", "002_administracao.sql"), "utf8");
    const pool = criarPoolAdmin(config, { multiplasInstrucoes: true });
    try {
      await pool.query(sql);
      console.log(`Banco da Administração atualizado (${config.banco}).`);
    } finally {
      await pool.end();
    }
    return;
  }

  const pool = criarPoolAdmin(config);
  try {
    if (comando === "criar-usuario") {
      const usuario = (args[1] ?? "").trim().toLowerCase();
      const nome = (args[2] ?? "").trim();
      if (!/^[a-z0-9._-]{3,40}$/.test(usuario) || nome.length < 2) {
        throw new Error('Uso: npm run admin:usuario -- <usuario> "<Nome>"  (usuário com 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado)');
      }
      const dados = new DadosAdministracao(pool);
      if (await dados.buscarUsuario(usuario)) throw new Error(`O usuário ${usuario} já existe.`);
      const senha = gerarSenhaEquipe();
      await dados.criarUsuario(usuario, nome, await bcrypt.hash(senha, CUSTO_BCRYPT));
      await dados.registrar({ usuario: "sistema", empresaId: null, acao: "criar-usuario", texto: `Usuário da equipe criado: ${usuario}`, ip: null });
      // A senha aparece só aqui, uma vez. Anote-a num lugar seguro; o banco guarda apenas o hash.
      console.log(`Usuário ${usuario} criado. Senha inicial (aparece só agora): ${senha}`);
      return;
    }

    if (comando === "rotina-diaria") {
      const { servico } = montarAdministracao(pool);
      const n = await servico.aplicarBloqueiosAutomaticos();
      console.log(`Rotina diária: ${n} empresa(s) bloqueada(s) por atraso.`);
      return;
    }

    throw new Error("Comando desconhecido. Use aplicar-banco, criar-usuario ou rotina-diaria.");
  } finally {
    await pool.end();
  }
}

principal().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
