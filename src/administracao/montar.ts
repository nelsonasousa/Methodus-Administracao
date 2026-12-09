import mysql, { type Pool } from "mysql2/promise";
import { DadosAdministracao } from "./dados.js";
import { lerChave } from "./regras.js";
import type { DependenciasAdmin } from "./rotas.js";
import { ServicoAdministracao } from "./servico.js";
import { type ClienteTemplos, ClienteTemplosHttp } from "./templos.js";

/** Variáveis do banco único da Administração (modelo em .env.exemplo). */
export interface ConfigAdmin {
  host: string;
  porta: number;
  usuario: string;
  senha: string;
  banco: string;
}

/** Lê ADMIN_DB_*; devolve null quando a Administração não está configurada. */
export function lerConfigAdmin(banco = process.env["ADMIN_DB_NOME"]): ConfigAdmin | null {
  const host = process.env["ADMIN_DB_HOST"];
  const usuario = process.env["ADMIN_DB_USUARIO"];
  const senha = process.env["ADMIN_DB_SENHA"];
  if (!host || !usuario || !senha || !banco) return null;
  return { host, porta: Number(process.env["ADMIN_DB_PORTA"] ?? 3306), usuario, senha, banco };
}

export function criarPoolAdmin(c: ConfigAdmin, opcoes: { multiplasInstrucoes?: boolean } = {}): Pool {
  return mysql.createPool({
    host: c.host,
    port: c.porta,
    user: c.usuario,
    password: c.senha,
    database: c.banco,
    connectionLimit: 3,
    charset: "utf8mb4",
    timezone: "Z",
    multipleStatements: opcoes.multiplasInstrucoes ?? false,
  });
}

/** Chaves que cifram as conexões dos aplicativos web. Sem a chave, o aplicativo só não aceita gravar conexão. */
function chavesConexao(): { templos?: Buffer; factoring?: Buffer } {
  const r: { templos?: Buffer; factoring?: Buffer } = {};
  if (process.env["CHAVE_CONEXOES_TEMPLOS"]) r.templos = lerChave(process.env["CHAVE_CONEXOES_TEMPLOS"], "CHAVE_CONEXOES_TEMPLOS");
  if (process.env["CHAVE_CONEXOES_FACTORING"]) r.factoring = lerChave(process.env["CHAVE_CONEXOES_FACTORING"], "CHAVE_CONEXOES_FACTORING");
  return r;
}

/** Cliente do Templos, se TEMPLOS_API_URL e TEMPLOS_API_TOKEN estiverem configurados (templos.ts). */
function clienteTemplos(): ClienteTemplos | undefined {
  const url = process.env["TEMPLOS_API_URL"];
  const token = process.env["TEMPLOS_API_TOKEN"];
  return url && token ? new ClienteTemplosHttp(url, token) : undefined;
}

export function montarAdministracao(pool: Pool, agora?: () => Date, templos: ClienteTemplos | undefined = clienteTemplos()): DependenciasAdmin {
  const dados = new DadosAdministracao(pool);
  const servico = new ServicoAdministracao(dados, { chavesConexao: chavesConexao(), ...(agora ? { agora } : {}), ...(templos ? { templos } : {}) });
  return { dados, servico };
}
