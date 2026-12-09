import type { DadosAdministracao, Empresa } from "./dados.js";
import {
  APLICATIVOS,
  APLICATIVOS_WEB,
  cifrarConexao,
  cnpjValido,
  codigoValido,
  conexaoValida,
  DIAS_BLOQUEIO,
  dataValida,
  diasAtraso,
  FORMAS,
  gerarChaveLicenca,
  hashChave,
  hojeISO,
  NOMES_APLICATIVO,
  normalizarCnpj,
  PLANOS,
  primeiroDiaMesSeguinte,
  primeiroVencimentoMensal,
  referenciaPagamento,
  trocarDia,
  vencimentoSeguinte,
  type Aplicativo,
  type ConexaoBanco,
  type Forma,
  type Plano,
} from "./regras.js";
import type { ClienteTemplos } from "./templos.js";

/** Erro de regra: vira resposta 400 (ou 404/409) com a mensagem para a tela. */
export class ErroRegra extends Error {
  constructor(
    readonly mensagens: string[],
    readonly status = 400,
  ) {
    super(mensagens.join(" "));
  }
}

export interface Contexto {
  usuario: string;
  ip: string | null;
}

export interface OpcoesServico {
  /** Chave (32 bytes) que cifra as conexões dos bancos de cada aplicativo web. */
  chavesConexao: Partial<Record<Aplicativo, Buffer>>;
  /** Cliente que chama o Templos (primeiro Secretário). Sem ele, a função responde que não está configurada. */
  templos?: ClienteTemplos;
  /** Relógio injetável, para os testes. */
  agora?: () => Date;
}

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

function texto(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function inteiro(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) ? v : null;
}

/** Empresa pronta para a tela, com o atraso calculado. */
export interface EmpresaTela extends Empresa {
  diasAtraso: number;
}

export class ServicoAdministracao {
  private readonly agora: () => Date;

  constructor(
    private readonly dados: DadosAdministracao,
    private readonly opcoes: OpcoesServico,
  ) {
    this.agora = opcoes.agora ?? (() => new Date());
  }

  hoje(): string {
    return hojeISO(this.agora());
  }

  private tela(e: Empresa): EmpresaTela {
    return { ...e, diasAtraso: diasAtraso(e.proximoVencimento, this.hoje()) };
  }

  private async obter(id: number): Promise<Empresa> {
    const e = await this.dados.buscarEmpresa(id);
    if (!e) throw new ErroRegra(["Empresa não encontrada."], 404);
    return e;
  }

  /** Lista, aplicando antes o bloqueio automático por atraso. */
  async listar(): Promise<EmpresaTela[]> {
    await this.aplicarBloqueiosAutomaticos();
    return (await this.dados.listarEmpresas()).map((e) => this.tela(e));
  }

  /** Bloqueio automático depois do 10º dia de atraso (RF-H21-10, estendido a todos os sistemas). */
  async aplicarBloqueiosAutomaticos(): Promise<number> {
    const hoje = this.hoje();
    const lista = await this.dados.atrasadasParaBloquear(hoje, DIAS_BLOQUEIO);
    for (const e of lista) {
      const dias = diasAtraso(e.proximoVencimento, hoje);
      await this.dados.transacao(async (c) => {
        await this.dados.mudarSituacao(e.id, "bloqueada", "Pagamento em atraso (bloqueio automático)", true, c);
        await this.dados.registrar(
          { usuario: "sistema", empresaId: e.id, acao: "bloqueio-automatico", texto: `Bloqueio automático por atraso: ${e.razao} (${dias} dias)`, ip: null },
          c,
        );
      });
    }
    return lista.length;
  }

  // ----- Criar e editar -----

  async criar(corpo: Record<string, unknown>, ctx: Contexto): Promise<{ empresa: EmpresaTela; chaveLicenca?: string }> {
    const aplicativo = corpo["aplicativo"] as Aplicativo;
    const forma = corpo["forma"] as Forma;
    const plano = corpo["plano"] as Plano;
    const codigo = texto(corpo["codigo"], 20).toUpperCase();
    const razao = texto(corpo["razao"], 120);
    const cnpj = normalizarCnpj(corpo["cnpj"]);
    const limite = inteiro(corpo["limiteComputadores"]);
    const valor = inteiro(corpo["valorCentavos"]);
    const dia = inteiro(corpo["diaVencimento"]);
    const vencAnual = corpo["vencimentoAnual"];
    const hoje = this.hoje();

    const p: string[] = [];
    if (!APLICATIVOS.includes(aplicativo)) p.push("Escolha o aplicativo.");
    if (!FORMAS.includes(forma)) p.push("Escolha a forma de uso.");
    else if (forma === "web" && !APLICATIVOS_WEB.includes(aplicativo)) p.push("Este aplicativo não tem versão web.");
    if (!PLANOS.includes(plano)) p.push("Escolha o plano.");
    if (!codigoValido(codigo)) p.push("Informe um código com 3 a 20 letras ou números.");
    else if (APLICATIVOS.includes(aplicativo) && (await this.dados.existeCodigo(aplicativo, codigo))) p.push("Já existe uma empresa com esse código neste aplicativo.");
    if (razao.length < 3) p.push("Informe a razão social.");
    if (!cnpjValido(cnpj)) p.push("Confira o CNPJ: ele não é válido.");
    else if (APLICATIVOS.includes(aplicativo) && (await this.dados.existeCnpj(aplicativo, cnpj, null))) p.push("Esse CNPJ já está cadastrado neste aplicativo.");
    if (limite === null || limite < 1 || limite > 999) p.push("Informe de 1 a 999 computadores.");
    if (valor === null || valor <= 0) p.push("Informe o valor, por exemplo 350,00.");
    if (plano === "mensal" && (dia === null || dia < 1 || dia > 28)) p.push("O dia de vencimento deve ser de 1 a 28.");
    if (plano === "anual" && !dataValida(vencAnual)) p.push("Informe o próximo vencimento da anuidade.");
    if (p.length) throw new ErroRegra(p);

    const proximo = plano === "mensal" ? primeiroVencimentoMensal(hoje, dia!) : (vencAnual as string);
    const chave = forma === "instalado" ? gerarChaveLicenca() : undefined;
    const id = await this.dados.transacao(async (c) => {
      const novo = await this.dados.inserirEmpresa(
        { aplicativo, forma, codigo, razao, cnpj, limiteComputadores: limite!, plano, valorCentavos: valor!, diaVencimento: plano === "mensal" ? dia : null, proximoVencimento: proximo, criadaEm: hoje },
        c,
      );
      if (chave) await this.dados.gravarChave(novo, hashChave(chave), ctx.usuario, c);
      await this.dados.registrar(
        {
          usuario: ctx.usuario, empresaId: novo, acao: "criar", ip: ctx.ip,
          texto: `Empresa criada (${NOMES_APLICATIVO[aplicativo]}, ${forma === "web" ? "aplicativo web" : "sistema instalado"}): ${razao}; até ${limite} computador(es); plano ${plano} de ${reais(valor!)}; primeiro vencimento em ${dataBR(proximo)}`,
        },
        c,
      );
      return novo;
    });
    const empresa = this.tela(await this.obter(id));
    return chave ? { empresa, chaveLicenca: chave } : { empresa };
  }

  async editar(id: number, corpo: Record<string, unknown>, ctx: Contexto): Promise<{ empresa: EmpresaTela; trocaPlano: string | null }> {
    const e = await this.obter(id);
    const plano = corpo["plano"] as Plano;
    const razao = texto(corpo["razao"], 120);
    const cnpj = normalizarCnpj(corpo["cnpj"]);
    const limite = inteiro(corpo["limiteComputadores"]);
    const valor = inteiro(corpo["valorCentavos"]);
    const dia = inteiro(corpo["diaVencimento"]);
    const vencAnual = corpo["vencimentoAnual"];
    const trocou = PLANOS.includes(plano) && plano !== e.plano;

    const p: string[] = [];
    if (!PLANOS.includes(plano)) p.push("Escolha o plano.");
    if (razao.length < 3) p.push("Informe a razão social.");
    if (!cnpjValido(cnpj)) p.push("Confira o CNPJ: ele não é válido.");
    else if (await this.dados.existeCnpj(e.aplicativo, cnpj, e.id)) p.push("Esse CNPJ já está cadastrado neste aplicativo.");
    if (limite === null || limite < 1 || limite > 999) p.push("Informe de 1 a 999 computadores.");
    else if (limite < e.emUso) p.push(`A empresa já tem ${e.emUso} computadores ativados. Libere computadores antes de reduzir o limite.`);
    if (valor === null || valor <= 0) p.push("Informe o valor, por exemplo 350,00.");
    if (!trocou && plano === "mensal" && (dia === null || dia < 1 || dia > 28)) p.push("O dia de vencimento deve ser de 1 a 28.");
    if (!trocou && plano === "anual" && !dataValida(vencAnual)) p.push("Informe o próximo vencimento da anuidade.");
    if (p.length) throw new ErroRegra(p);

    // Troca de plano (decisão de 03/12/2026): o primeiro vencimento do novo plano é sempre o dia 1º do
    // mês seguinte, e no mensal as parcelas passam a vencer todo dia 1º. Vale mesmo que o pedido traga outra data.
    let proximo: string;
    let novoDia: number | null;
    if (trocou) {
      proximo = primeiroDiaMesSeguinte(this.hoje());
      novoDia = plano === "mensal" ? 1 : null;
    } else if (plano === "mensal") {
      novoDia = dia!;
      proximo = novoDia === e.diaVencimento ? e.proximoVencimento : trocarDia(e.proximoVencimento, novoDia);
    } else {
      novoDia = null;
      proximo = vencAnual as string;
    }

    await this.dados.transacao(async (c) => {
      await this.dados.atualizarDados(id, { razao, cnpj, limiteComputadores: limite!, plano, valorCentavos: valor!, diaVencimento: novoDia, proximoVencimento: proximo }, c);
      if (trocou) {
        await this.dados.registrar(
          { usuario: ctx.usuario, empresaId: id, acao: "troca-plano", ip: ctx.ip, texto: `Troca de plano: ${razao}, de ${e.plano} para ${plano} (${reais(valor!)}), primeiro vencimento em ${dataBR(proximo)}` },
          c,
        );
      }
      const mudancas: string[] = [];
      if (razao !== e.razao) mudancas.push("razão social");
      if (cnpj !== e.cnpj) mudancas.push("CNPJ");
      if (limite !== e.limiteComputadores) mudancas.push(`limite de ${limite} computador(es)`);
      if (valor !== e.valorCentavos && !trocou) mudancas.push(`valor ${reais(valor!)}`);
      if (!trocou && proximo !== e.proximoVencimento) mudancas.push(`vencimento em ${dataBR(proximo)}`);
      if (mudancas.length) {
        await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "editar", ip: ctx.ip, texto: `Dados alterados: ${razao} (${mudancas.join(", ")})` }, c);
      }
    });
    return { empresa: this.tela(await this.obter(id)), trocaPlano: trocou ? proximo : null };
  }

  // ----- Situação -----

  async ativar(id: number, ctx: Contexto): Promise<EmpresaTela> {
    const e = await this.obter(id);
    if (e.situacao !== "implantacao") throw new ErroRegra(["Só uma empresa em implantação pode ser ativada."], 409);
    if (e.forma === "web" && !e.possuiConexao) throw new ErroRegra(["Cadastre antes a conexão com o banco da empresa (criado no hPanel)."], 409);
    await this.dados.transacao(async (c) => {
      await this.dados.mudarSituacao(id, "ativa", null, false, c);
      await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "ativar", ip: ctx.ip, texto: `Empresa ativada: ${e.razao}` }, c);
    });
    return this.tela(await this.obter(id));
  }

  async bloquear(id: number, motivoBruto: unknown, ctx: Contexto): Promise<EmpresaTela> {
    const e = await this.obter(id);
    const motivo = texto(motivoBruto, 200);
    if (motivo.length < 3) throw new ErroRegra(["Informe o motivo do bloqueio."]);
    if (e.situacao === "bloqueada") throw new ErroRegra(["A empresa já está bloqueada."], 409);
    await this.dados.transacao(async (c) => {
      await this.dados.mudarSituacao(id, "bloqueada", motivo, false, c);
      await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "bloquear", ip: ctx.ip, texto: `Uso bloqueado: ${e.razao} — ${motivo}` }, c);
    });
    return this.tela(await this.obter(id));
  }

  async desbloquear(id: number, ctx: Contexto): Promise<EmpresaTela> {
    const e = await this.obter(id);
    if (e.situacao !== "bloqueada") throw new ErroRegra(["A empresa não está bloqueada."], 409);
    const atraso = diasAtraso(e.proximoVencimento, this.hoje());
    if (atraso > DIAS_BLOQUEIO) throw new ErroRegra([`Registre o pagamento de ${e.razao} para desbloquear: está em atraso há ${atraso} dias.`], 409);
    await this.dados.transacao(async (c) => {
      await this.dados.mudarSituacao(id, "ativa", null, false, c);
      await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "desbloquear", ip: ctx.ip, texto: `Uso desbloqueado: ${e.razao}` }, c);
    });
    return this.tela(await this.obter(id));
  }

  // ----- Pagamento -----

  async pagar(id: number, corpo: Record<string, unknown>, ctx: Contexto): Promise<{ empresa: EmpresaTela; liberou: boolean }> {
    const e = await this.obter(id);
    const valor = inteiro(corpo["valorCentavos"]);
    const data = corpo["dataPagamento"];
    const p: string[] = [];
    if (valor === null || valor <= 0) p.push("Informe o valor pago.");
    if (!dataValida(data)) p.push("Informe a data do pagamento.");
    else if (data > this.hoje()) p.push("A data do pagamento não pode ser futura.");
    if (p.length) throw new ErroRegra(p);

    const quitado = e.proximoVencimento;
    const proximo = vencimentoSeguinte(e.plano, quitado);
    const referencia = referenciaPagamento(e.plano, quitado);
    const liberou = e.situacao === "bloqueada" && e.bloqueioPorAtraso && diasAtraso(proximo, this.hoje()) <= DIAS_BLOQUEIO;
    await this.dados.transacao(async (c) => {
      await this.dados.registrarPagamento({ empresaId: id, data: data as string, valorCentavos: valor!, referencia, vencimentoPago: quitado, proximoVencimento: proximo, por: ctx.usuario }, c);
      if (liberou) await this.dados.mudarSituacao(id, "ativa", null, false, c);
      const ref = e.plano === "anual" ? `anuidade ${referencia.split(" a ").map(dataBR).join(" a ")}` : `ref. ${referencia.slice(5, 7)}/${referencia.slice(0, 4)}`;
      await this.dados.registrar(
        {
          usuario: ctx.usuario, empresaId: id, acao: "pagamento", ip: ctx.ip,
          texto: `Pagamento registrado: ${e.razao}, ${reais(valor!)} (${ref})` +
            (valor !== e.valorCentavos ? ` — valor diferente do contratado (${reais(e.valorCentavos)})` : "") +
            `; próximo vencimento em ${dataBR(proximo)}` + (liberou ? "; uso liberado" : ""),
        },
        c,
      );
    });
    return { empresa: this.tela(await this.obter(id)), liberou };
  }

  // ----- Chave de licença e conexão -----

  async novaChave(id: number, ctx: Contexto): Promise<{ chaveLicenca: string }> {
    const e = await this.obter(id);
    if (e.forma !== "instalado") throw new ErroRegra(["Só os sistemas instalados usam chave de licença."], 409);
    const chave = gerarChaveLicenca();
    await this.dados.transacao(async (c) => {
      await this.dados.gravarChave(id, hashChave(chave), ctx.usuario, c);
      await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "nova-chave", ip: ctx.ip, texto: `Nova chave de licença gerada: ${e.razao} (a anterior deixou de valer)` }, c);
    });
    return { chaveLicenca: chave };
  }

  async gravarConexao(id: number, corpo: Record<string, unknown>, ctx: Contexto): Promise<EmpresaTela> {
    const e = await this.obter(id);
    if (e.forma !== "web") throw new ErroRegra(["Só os aplicativos web têm banco na hospedagem."], 409);
    const chave = this.opcoes.chavesConexao[e.aplicativo];
    if (!chave) throw new ErroRegra([`A chave de conexões do ${NOMES_APLICATIVO[e.aplicativo]} não está configurada no servidor.`], 500);
    const c: Partial<ConexaoBanco> = {
      host: texto(corpo["host"], 120),
      porta: inteiro(corpo["porta"]) ?? 3306,
      banco: texto(corpo["banco"], 64),
      usuario: texto(corpo["usuario"], 80),
      senha: typeof corpo["senha"] === "string" ? corpo["senha"] : "",
    };
    if (!conexaoValida(c)) throw new ErroRegra(["Confira a conexão: servidor, porta, nome do banco, usuário e senha (8 caracteres ou mais)."]);
    await this.dados.transacao(async (x) => {
      await this.dados.gravarConexao(id, cifrarConexao(c, chave), ctx.usuario, x);
      // Nunca registrar a senha nem os dados da conexão: só o fato.
      await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "conexao", ip: ctx.ip, texto: `Conexão com o banco gravada: ${e.razao}` }, x);
    });
    return this.tela(await this.obter(id));
  }

  /**
   * Primeiro Secretário de uma igreja do Templos web (decisão do usuário de 08/12/2026). Quem grava é o Templos
   * (templos.ts); aqui só se confere a empresa e se registra a ação, sem a senha. A mensagem de acesso inicial,
   * com a senha, volta para a tela uma única vez.
   */
  async primeiroUsuario(id: number, corpo: Record<string, unknown>, ctx: Contexto): Promise<{ identificacao: string; mensagem: string }> {
    const e = await this.obter(id);
    if (e.aplicativo !== "templos" || e.forma !== "web") throw new ErroRegra(["O primeiro usuário pelas telas existe só para o Templos web."], 409);
    if (!e.possuiConexao) throw new ErroRegra(["Grave antes a conexão com o banco da igreja."], 409);
    if (e.situacao === "bloqueada") throw new ErroRegra(["Desbloqueie a igreja antes de criar o primeiro Secretário."], 409);
    const cliente = this.opcoes.templos;
    if (!cliente) throw new ErroRegra(["A ligação com o Templos não está configurada no servidor (TEMPLOS_API_URL e TEMPLOS_API_TOKEN)."], 500);
    const identificacao = texto(corpo["identificacao"], 60).toLowerCase();
    const nome = texto(corpo["nome"], 150);
    const brutoPessoa = corpo["idPessoa"];
    const idPessoa = brutoPessoa === undefined || brutoPessoa === null || brutoPessoa === "" ? null : inteiro(brutoPessoa);
    const p: string[] = [];
    if (!/^[a-z0-9][a-z0-9._-]{2,59}$/.test(identificacao)) p.push("Usuário: 3 a 60 letras minúsculas, números, ponto, hífen ou sublinhado.");
    if (brutoPessoa !== undefined && brutoPessoa !== null && brutoPessoa !== "" && (idPessoa === null || idPessoa <= 0)) p.push("O código da pessoa (IDPessoa) precisa ser um número inteiro positivo.");
    if (idPessoa === null && nome.length < 2) p.push("Informe o nome do Secretário.");
    if (p.length) throw new ErroRegra(p);
    const r = await cliente.criarPrimeiroSecretario(e.codigo, { identificacao, nome, idPessoa }, ctx.usuario);
    if (!r.ok) throw new ErroRegra([r.motivo], r.status);
    await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "primeiro-usuario", ip: ctx.ip, texto: `Primeiro Secretário criado no Templos: ${e.razao} (${r.identificacao})` });
    return { identificacao: r.identificacao, mensagem: r.mensagem };
  }

  async registrarSuporte(id: number, ctx: Contexto): Promise<void> {
    const e = await this.obter(id);
    if (e.forma !== "web") throw new ErroRegra(["A entrada para suporte existe só nos aplicativos web."], 409);
    await this.dados.registrar({ usuario: ctx.usuario, empresaId: id, acao: "suporte", ip: ctx.ip, texto: `Entrada para suporte pedida: ${e.razao} (${e.codigo})` });
  }
}
