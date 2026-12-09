/**
 * npm run admin:sql-nova-senha
 *
 * Pergunta o usuário da equipe, gera uma senha nova e grava um .sql para importar pelo phpMyAdmin do banco da
 * Administração (nova-senha.ts). A senha aparece uma única vez, só aqui. Rodar no seu terminal.
 */
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import bcrypt from "bcryptjs";
import { gerarSqlNovaSenha } from "./nova-senha.js";
import { CUSTO_BCRYPT, gerarSenhaEquipe } from "./regras.js";

async function principal(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let usuario: string;
  try {
    usuario = (await rl.question("Usuário da equipe (o mesmo usado para entrar): ")).trim().toLowerCase();
  } finally {
    rl.close();
  }

  const senha = gerarSenhaEquipe();
  const sql = gerarSqlNovaSenha(usuario, await bcrypt.hash(senha, CUSTO_BCRYPT));

  const pasta = path.join(os.homedir(), ".methodus-local", "exportacoes");
  await mkdir(pasta, { recursive: true, mode: 0o700 });
  const arquivo = path.join(pasta, `administracao-nova-senha-${usuario}.sql`);
  await writeFile(arquivo, sql, { encoding: "utf8", mode: 0o600 });

  console.log("");
  console.log(`Senha nova de ${usuario} (aparece só agora; anote num lugar seguro): ${senha}`);
  console.log("");
  console.log(`Arquivo: ${arquivo}`);
  console.log("1. No hPanel, abra o phpMyAdmin do banco da ADMINISTRAÇÃO > Importar > escolha o arquivo > Executar.");
  console.log("   Se aparecer erro de \"texto\" nulo, o usuário não existe: nada foi alterado.");
  console.log(`2. Conferir: SELECT usuario, ativo FROM admin_usuarios WHERE usuario = '${usuario}';  (ativo deve ser 1)`);
  console.log("3. Entre em https://admin.methodus.inf.br/ com a senha nova.");
  console.log("4. Apague o arquivo.");
}

principal().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
