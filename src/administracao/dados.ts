import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type { Aplicativo, Forma, Plano, Situacao } from "./regras.js";

/** Empresa como sai do banco (tabelas em banco/002_administracao.sql). */
export interface Empresa {
  id: number;
  aplicativo: Aplicativo;
  forma: Forma;
  codigo: string;
  razao: string;
  cnpj: string;
  situacao: Situacao;
  motivoBloqueio: string | null;
  bloqueioPorAtraso: boolean;
  limiteComputadores: number;
  emUso: number;
  plano: Plano;
  valorCentavos: number;
  diaVencimento: number | null;
  proximoVencimento: string;
  criadaEm: string;
  possuiConexao: boolean;
  possuiChave: boolean;
}

export interface NovaEmpresa {
  aplicativo: Aplicativo;
  forma: Forma;
  codigo: string;
  razao: string;
  cnpj: string;
  limiteComputadores: number;
  plano: Plano;
  valorCentavos: number;
  diaVencimento: number | null;
  proximoVencimento: string;
  criadaEm: string;
}

export interface UsuarioEquipe {
  id: number;
  usuario: string;
  nome: string;
  senhaHash: string;
  ativo: boolean;
}

export interface Registro {
  momento: string;
  usuario: string;
  empresaId: number | null;
  acao: string;
  texto: string;
}

type Executor = Pool | PoolConnection;

const SELECT_EMPRESA = `
  SELECT e.*, DATE_FORMAT(e.proximo_vencimento, '%Y-%m-%d') AS prox, DATE_FORMAT(e.criada_em, '%Y-%m-%d') AS criada,
         (SELECT COUNT(*) FROM empresas_computadores c WHERE c.empresa_id = e.id AND c.liberado_em IS NULL) AS em_uso,
         EXISTS (SELECT 1 FROM empresas_conexao x WHERE x.empresa_id = e.id) AS tem_conexao,
         EXISTS (SELECT 1 FROM empresas_licencas l WHERE l.empresa_id = e.id) AS tem_chave
  FROM empresas e`;

function paraEmpresa(l: RowDataPacket): Empresa {
  return {
    id: Number(l["id"]),
    aplicativo: l["aplicativo"] as Aplicativo,
    forma: l["forma"] as Forma,
    codigo: String(l["codigo"]),
    razao: String(l["razao"]),
    cnpj: String(l["cnpj"]),
    situacao: l["situacao"] as Situacao,
    motivoBloqueio: l["motivo_bloqueio"] ? String(l["motivo_bloqueio"]) : null,
    bloqueioPorAtraso: Number(l["bloqueio_por_atraso"]) === 1,
    limiteComputadores: Number(l["limite_computadores"]),
    emUso: Number(l["em_uso"]),
    plano: l["plano"] as Plano,
    valorCentavos: Number(l["valor_centavos"]),
    diaVencimento: l["dia_vencimento"] === null ? null : Number(l["dia_vencimento"]),
    proximoVencimento: String(l["prox"]),
    criadaEm: String(l["criada"]),
    possuiConexao: Number(l["tem_conexao"]) === 1,
    possuiChave: Number(l["tem_chave"]) === 1,
  };
}

/** Acesso ao banco único da Administração. Só SQL parametrizado; datas e momentos em UTC. */
export class DadosAdministracao {
  constructor(readonly pool: Pool) {}

  /** Executa várias operações numa transação: tudo ou nada. */
  async transacao<T>(f: (c: PoolConnection) => Promise<T>): Promise<T> {
    const c = await this.pool.getConnection();
    try {
      await c.beginTransaction();
      const r = await f(c);
      await c.commit();
      return r;
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      c.release();
    }
  }

  // ----- Equipe -----

  async buscarUsuario(usuario: string): Promise<UsuarioEquipe | null> {
    const [l] = await this.pool.query<RowDataPacket[]>(
      "SELECT id, usuario, nome, senha_hash, ativo FROM admin_usuarios WHERE usuario = ? LIMIT 1",
      [usuario],
    );
    const u = l[0];
    if (!u) return null;
    return { id: Number(u["id"]), usuario: String(u["usuario"]), nome: String(u["nome"]), senhaHash: String(u["senha_hash"]), ativo: Number(u["ativo"]) === 1 };
  }

  async criarUsuario(usuario: string, nome: string, senhaHash: string): Promise<void> {
    await this.pool.query(
      "INSERT INTO admin_usuarios (usuario, nome, senha_hash, ativo, criado_em) VALUES (?, ?, ?, 1, UTC_TIMESTAMP())",
      [usuario, nome, senhaHash],
    );
  }

  async trocarSenha(usuario: string, senhaHash: string): Promise<void> {
    await this.pool.query("UPDATE admin_usuarios SET senha_hash = ? WHERE usuario = ?", [senhaHash, usuario]);
  }

  async marcarAcesso(usuario: string): Promise<void> {
    await this.pool.query("UPDATE admin_usuarios SET ultimo_acesso = UTC_TIMESTAMP() WHERE usuario = ?", [usuario]);
  }

  async falhasRecentes(usuario: string, ip: string, janelaMs: number): Promise<number> {
    const [l] = await this.pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM admin_tentativas
       WHERE sucesso = 0 AND momento > (UTC_TIMESTAMP() - INTERVAL ? SECOND) AND (usuario = ? OR ip = ?)`,
      [Math.round(janelaMs / 1000), usuario, ip],
    );
    return Number(l[0]?.["n"] ?? 0);
  }

  async registrarTentativa(usuario: string, ip: string, sucesso: boolean): Promise<void> {
    await this.pool.query(
      "INSERT INTO admin_tentativas (usuario, ip, sucesso, momento) VALUES (?, ?, ?, UTC_TIMESTAMP())",
      [usuario.slice(0, 40), ip, sucesso ? 1 : 0],
    );
  }

  // ----- Empresas -----

  async listarEmpresas(): Promise<Empresa[]> {
    const [l] = await this.pool.query<RowDataPacket[]>(`${SELECT_EMPRESA} ORDER BY e.razao`);
    return l.map(paraEmpresa);
  }

  async buscarEmpresa(id: number, ex: Executor = this.pool): Promise<Empresa | null> {
    const [l] = await ex.query<RowDataPacket[]>(`${SELECT_EMPRESA} WHERE e.id = ?`, [id]);
    return l[0] ? paraEmpresa(l[0]) : null;
  }

  async existeCodigo(aplicativo: Aplicativo, codigo: string): Promise<boolean> {
    const [l] = await this.pool.query<RowDataPacket[]>("SELECT 1 FROM empresas WHERE aplicativo = ? AND codigo = ?", [aplicativo, codigo]);
    return l.length > 0;
  }

  async existeCnpj(aplicativo: Aplicativo, cnpj: string, excetoId: number | null): Promise<boolean> {
    const [l] = await this.pool.query<RowDataPacket[]>(
      "SELECT 1 FROM empresas WHERE aplicativo = ? AND cnpj = ? AND id <> ?",
      [aplicativo, cnpj, excetoId ?? 0],
    );
    return l.length > 0;
  }

  async inserirEmpresa(e: NovaEmpresa, ex: Executor = this.pool): Promise<number> {
    const [r] = await ex.query<ResultSetHeader>(
      `INSERT INTO empresas (aplicativo, forma, codigo, razao, cnpj, situacao, limite_computadores, plano, valor_centavos,
                             dia_vencimento, proximo_vencimento, criada_em, atualizada_em)
       VALUES (?, ?, ?, ?, ?, 'implantacao', ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [e.aplicativo, e.forma, e.codigo, e.razao, e.cnpj, e.limiteComputadores, e.plano, e.valorCentavos, e.diaVencimento, e.proximoVencimento, e.criadaEm],
    );
    return r.insertId;
  }

  async atualizarDados(
    id: number,
    d: { razao: string; cnpj: string; limiteComputadores: number; plano: Plano; valorCentavos: number; diaVencimento: number | null; proximoVencimento: string },
    ex: Executor = this.pool,
  ): Promise<void> {
    await ex.query(
      `UPDATE empresas SET razao = ?, cnpj = ?, limite_computadores = ?, plano = ?, valor_centavos = ?, dia_vencimento = ?,
                           proximo_vencimento = ?, atualizada_em = UTC_TIMESTAMP() WHERE id = ?`,
      [d.razao, d.cnpj, d.limiteComputadores, d.plano, d.valorCentavos, d.diaVencimento, d.proximoVencimento, id],
    );
  }

  async mudarSituacao(id: number, situacao: Situacao, motivo: string | null, porAtraso: boolean, ex: Executor = this.pool): Promise<void> {
    await ex.query(
      "UPDATE empresas SET situacao = ?, motivo_bloqueio = ?, bloqueio_por_atraso = ?, atualizada_em = UTC_TIMESTAMP() WHERE id = ?",
      [situacao, motivo, porAtraso ? 1 : 0, id],
    );
  }

  async registrarPagamento(
    p: { empresaId: number; data: string; valorCentavos: number; referencia: string; vencimentoPago: string; proximoVencimento: string; por: string },
    ex: Executor,
  ): Promise<void> {
    await ex.query(
      `INSERT INTO empresas_pagamentos (empresa_id, data_pagamento, valor_centavos, referencia, vencimento_pago, registrado_por, registrado_em)
       VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [p.empresaId, p.data, p.valorCentavos, p.referencia, p.vencimentoPago, p.por],
    );
    await ex.query("UPDATE empresas SET proximo_vencimento = ?, atualizada_em = UTC_TIMESTAMP() WHERE id = ?", [p.proximoVencimento, p.empresaId]);
  }

  async gravarChave(empresaId: number, chaveHash: string, por: string, ex: Executor = this.pool): Promise<void> {
    await ex.query(
      `INSERT INTO empresas_licencas (empresa_id, chave_hash, gerada_em, gerada_por) VALUES (?, ?, UTC_TIMESTAMP(), ?)
       ON DUPLICATE KEY UPDATE chave_hash = VALUES(chave_hash), gerada_em = VALUES(gerada_em), gerada_por = VALUES(gerada_por)`,
      [empresaId, chaveHash, por],
    );
  }

  async gravarConexao(empresaId: number, cifrada: Buffer, por: string, ex: Executor = this.pool): Promise<void> {
    await ex.query(
      `INSERT INTO empresas_conexao (empresa_id, conexao_cifrada, atualizada_em, atualizada_por) VALUES (?, ?, UTC_TIMESTAMP(), ?)
       ON DUPLICATE KEY UPDATE conexao_cifrada = VALUES(conexao_cifrada), atualizada_em = VALUES(atualizada_em), atualizada_por = VALUES(atualizada_por)`,
      [empresaId, cifrada, por],
    );
  }

  /** Empresas não bloqueadas com mais de N dias de atraso na data dada. */
  async atrasadasParaBloquear(hoje: string, dias: number): Promise<Empresa[]> {
    const [l] = await this.pool.query<RowDataPacket[]>(
      `${SELECT_EMPRESA} WHERE e.situacao <> 'bloqueada' AND DATEDIFF(?, e.proximo_vencimento) > ?`,
      [hoje, dias],
    );
    return l.map(paraEmpresa);
  }

  // ----- Registro de ações -----

  async registrar(r: { usuario: string; empresaId: number | null; acao: string; texto: string; ip: string | null }, ex: Executor = this.pool): Promise<void> {
    await ex.query(
      "INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) VALUES (UTC_TIMESTAMP(), ?, ?, ?, ?, ?)",
      [r.usuario, r.empresaId, r.acao, r.texto.slice(0, 500), r.ip],
    );
  }

  async ultimosRegistros(limite: number): Promise<Registro[]> {
    const [l] = await this.pool.query<RowDataPacket[]>(
      "SELECT DATE_FORMAT(momento, '%Y-%m-%dT%H:%i:%sZ') AS m, usuario, empresa_id, acao, texto FROM admin_registros ORDER BY id DESC LIMIT ?",
      [limite],
    );
    return l.map((r) => ({
      momento: String(r["m"]),
      usuario: String(r["usuario"]),
      empresaId: r["empresa_id"] === null ? null : Number(r["empresa_id"]),
      acao: String(r["acao"]),
      texto: String(r["texto"]),
    }));
  }
}
