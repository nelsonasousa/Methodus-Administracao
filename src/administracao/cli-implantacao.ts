/**
 * npm run admin:sql-implantacao
 * Pergunta os dados do primeiro usuário da equipe e da igreja piloto do Templos e grava um .sql para importar pelo
 * phpMyAdmin no banco da Administração (regras em implantacao.ts).
 *
 * Rode no SEU terminal: a senha inicial da equipe (e a chave nova, se for gerada) aparecem só uma vez, na tela.
 * Não usa o .env: a chave do Templos e a conexão do banco da igreja são digitadas aqui, sem aparecer na tela, para não
 * misturar com as do computador de desenvolvimento.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface, type Interface } from "node:readline";
import bcrypt from "bcryptjs";
import { CUSTO_BCRYPT } from "./regras.js";
import { conferirImplantacao, type DadosImplantacao, gerarSqlImplantacao } from "./implantacao.js";
import { gerarSenhaEquipe, hojeISO, lerChave, normalizarCnpj } from "./regras.js";

let rl: Interface;
let oculto = false;
// Linhas lidas uma a uma: funciona digitando e também com as respostas vindas de um pipe.
const fila: string[] = [];
const esperando: ((linha: string) => void)[] = [];
let terminou = false;

function proximaLinha(): Promise<string> {
  const pronta = fila.shift();
  if (pronta !== undefined) return Promise.resolve(pronta);
  if (terminou) return Promise.reject(new Error("A entrada terminou antes de todas as respostas."));
  return new Promise((ok) => esperando.push(ok));
}

async function perguntar(texto: string, padrao = ""): Promise<string> {
  process.stdout.write(`${texto}${padrao ? ` [${padrao}]` : ""}: `);
  return (await proximaLinha()).trim() || padrao;
}

/** Pergunta sem mostrar o que é digitado. */
async function perguntarOculto(texto: string): Promise<string> {
  process.stdout.write(`${texto}: `);
  oculto = true;
  try {
    return await proximaLinha();
  } finally {
    oculto = false;
    process.stdout.write("\n");
  }
}

function centavos(v: string): number {
  const limpo = v.replace(/[R$\s.]/g, "").replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(limpo) ? Math.round(Number(limpo) * 100) : NaN;
}

async function principal(): Promise<void> {
  const terminal = Boolean(process.stdin.isTTY);
  rl = createInterface({ input: process.stdin, output: process.stdout, terminal });
  if (terminal) {
    // No terminal, o eco do que é digitado passa por aqui: na pergunta oculta, nada é mostrado.
    const escrever = rl as unknown as { _writeToOutput: (s: string) => void };
    const original = escrever._writeToOutput.bind(rl);
    escrever._writeToOutput = (t: string) => {
      if (!oculto) original(t);
    };
  }
  rl.on("line", (l) => {
    const ok = esperando.shift();
    if (ok) ok(l);
    else fila.push(l);
  });
  rl.on("close", () => {
    terminou = true;
    for (const ok of esperando.splice(0)) ok("");
  });

  console.log("Primeiros cadastros da Administração (usuário da equipe e igreja do Templos).");
  console.log("Nada do que for digitado é guardado em texto: o arquivo leva só o hash da senha e a conexão cifrada.\n");

  console.log("1. Usuário da equipe");
  const usuario = (await perguntar("   Usuário (minúsculas, ex.: nelson)")).toLowerCase();
  const nome = await perguntar("   Nome");

  console.log("\n2. Igreja do Templos");
  const codigo = (await perguntar("   Código da igreja (definitivo; 3 a 20 letras ou números)")).toUpperCase();
  const razao = await perguntar("   Razão social");
  const cnpj = normalizarCnpj(await perguntar("   CNPJ"));
  const plano = (await perguntar("   Plano (mensal ou anual)", "mensal")).toLowerCase() as "mensal" | "anual";
  const valorCentavos = centavos(await perguntar("   Valor (ex.: 350,00)"));
  const diaVencimento = plano === "mensal" ? Number(await perguntar("   Dia de vencimento (1 a 28)")) : null;
  const vencimentoAnual = plano === "anual" ? await perguntar("   Próximo vencimento da anuidade (AAAA-MM-DD)") : null;
  const ativar = /^s/i.test(await perguntar("   Ativar já? (s/n; 'n' deixa em implantação)", "n"));

  console.log("\n3. Conexão com o banco da igreja (criado no hPanel)");
  const host = await perguntar("   Servidor", "localhost");
  const porta = Number(await perguntar("   Porta", "3306"));
  const banco = await perguntar("   Nome do banco");
  const usuarioBanco = await perguntar("   Usuário do banco");
  const senha = await perguntarOculto("   Senha do banco (não aparece)");

  console.log("\n4. Chave de conexões do Templos (a mesma de CHAVE_CONEXOES no Web App do Templos)");
  let chaveTexto = (await perguntarOculto("   Chave em base64 (não aparece; deixe vazio para gerar uma nova)")).trim();
  let chaveNova = false;
  if (!chaveTexto) {
    chaveTexto = randomBytes(32).toString("base64");
    chaveNova = true;
  }
  const chave = lerChave(chaveTexto, "Chave de conexões do Templos");

  const senhaEquipe = gerarSenhaEquipe();
  const dados: DadosImplantacao = {
    equipe: { usuario, nome, senhaHash: await bcrypt.hash(senhaEquipe, CUSTO_BCRYPT) },
    igreja: { codigo, razao, cnpj, plano, valorCentavos, diaVencimento, vencimentoAnual, ativar },
    conexao: { host, porta, banco, usuario: usuarioBanco, senha },
  };
  const problemas = conferirImplantacao(dados, hojeISO());
  if (problemas.length) throw new Error(`Nada foi gerado. Confira:\n- ${problemas.join("\n- ")}`);

  const sql = gerarSqlImplantacao(dados, chave);
  const pasta = path.join(os.homedir(), ".methodus-local", "exportacoes");
  await mkdir(pasta, { recursive: true, mode: 0o700 });
  const arquivo = path.join(pasta, `administracao-implantacao-${codigo.toLowerCase()}.sql`);
  await writeFile(arquivo, sql, { encoding: "utf8", mode: 0o600 });

  console.log(`\nArquivo gerado: ${arquivo}`);
  console.log("Importe no phpMyAdmin do banco da Administração (depois do 002_administracao.sql) e apague o arquivo em seguida.\n");
  console.log("ANOTE AGORA, num lugar seguro (aparece só desta vez):");
  console.log(`- senha inicial do usuário ${usuario} na Administração: ${senhaEquipe}`);
  if (chaveNova) {
    console.log(`- chave de conexões do Templos (nova): ${chaveTexto}`);
    console.log("  Cadastre-a como CHAVE_CONEXOES no Web App do Templos e, quando a Administração for publicada,");
    console.log("  como CHAVE_CONEXOES_TEMPLOS no Web App do site. Sem ela, o Templos não abre a conexão da igreja.");
  }
}

principal()
  .catch((e: unknown) => {
    console.error(`\n${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
