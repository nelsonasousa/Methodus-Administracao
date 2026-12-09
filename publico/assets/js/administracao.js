// Methodus Tecnologia — Administração (gestão das empresas que contratam os aplicativos)
// Usa a API do servidor em /administracao/api (servidor/src/administracao). As regras valem no servidor;
// aqui ficam só as conferências que ajudam a preencher o formulário.
//
// Decisões do time (03/12/2026 e 06/12/2026):
// - A Administração controla TODOS os sistemas (Factoring, Gerente, Templos), instalados ou web:
//   licenças de uso, pagamento e bloqueio. Um banco único guarda a contratação de todos os aplicativos.
// - O valor é por empresa, com plano mensal ou anual. Toda a equipe Methodus tem as mesmas permissões.
// - Aviso após 5 dias de atraso, bloqueio automático após o 10º dia, pagamento libera o uso,
//   entrada para suporte registrada (só no aplicativo web).
(function () {
  "use strict";

  var NOMES_APP = { factoring: "Methodus Factoring", gerente: "Methodus Gerente", templos: "Methodus Templos" };
  var APPS_WEB = ["factoring", "templos"];
  var NOMES_SITUACAO = { ativa: "Ativa", implantacao: "Em implantação", bloqueada: "Bloqueada" };
  var NOMES_FORMA = { instalado: "Sistema instalado", web: "Aplicativo web" };
  var DIAS_AVISO = 5;
  var DIAS_BLOQUEIO = 10;

  function $(sel, raiz) { return (raiz || document).querySelector(sel); }

  // ---------- API ----------
  /** Chama a API. Devolve { ok, status, dados }. Sessão expirada no painel leva de volta à entrada. */
  function api(metodo, caminho, corpo) {
    var opcoes = { method: metodo, credentials: "same-origin", headers: { Accept: "application/json" } };
    if (metodo !== "GET") {
      opcoes.headers["Content-Type"] = "application/json";
      opcoes.body = JSON.stringify(corpo || {});
    }
    return fetch("api" + caminho, opcoes).then(function (r) {
      if (r.status === 204) return { ok: true, status: 204, dados: null };
      return r.json().catch(function () { return {}; }).then(function (dados) { return { ok: r.ok, status: r.status, dados: dados }; });
    }, function () {
      return { ok: false, status: 0, dados: { title: "Sem conexão com o servidor. Tente de novo." } };
    });
  }
  function mensagemErro(r) {
    var d = r.dados || {};
    if (d.erros && d.erros.length) return d.erros.join(" ");
    return d.title || "Não foi possível concluir. Tente de novo.";
  }

  // ---------- Datas (texto AAAA-MM-DD; "hoje" vem do servidor, no fuso de Brasília) ----------
  function partes(d) { return d.split("-").map(Number); }
  function iso(a, m, d) { return a + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }
  function somarMeses(d, meses) {
    var p = partes(d), total = p[0] * 12 + (p[1] - 1) + meses, a = Math.floor(total / 12), m = (total % 12) + 1;
    var ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    return iso(a, m, Math.min(p[2], ultimo));
  }
  function primeiroDiaMesSeguinte(hoje) { var p = partes(hoje); return somarMeses(iso(p[0], p[1], 1), 1); }
  function dataBR(d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "—"; }

  // ---------- Dinheiro (centavos inteiros, nunca ponto flutuante) ----------
  function lerValor(texto) {
    var t = String(texto || "").trim().replace(/\s|R\$/g, "");
    if (t.indexOf(",") !== -1) t = t.replace(/\./g, "").replace(",", ".");
    var m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(t);
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] || "0").padEnd(2, "0"));
  }
  function reais(centavos) { return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); }
  function valorCampo(centavos) { return (centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  // ---------- CNPJ ----------
  function normalizarCnpj(v) { return String(v || "").toUpperCase().replace(/[^0-9A-Z]/g, ""); }
  function mascararCnpj(v) {
    var c = normalizarCnpj(v).slice(0, 14);
    var s = c.slice(0, 2);
    if (c.length > 2) s += "." + c.slice(2, 5);
    if (c.length > 5) s += "." + c.slice(5, 8);
    if (c.length > 8) s += "/" + c.slice(8, 12);
    if (c.length > 12) s += "-" + c.slice(12, 14);
    return s;
  }

  // ---------- Entrada ----------
  function iniciarLogin(form) {
    // Se já há sessão, vai direto para as empresas.
    api("GET", "/eu").then(function (r) { if (r.ok) window.location.replace("empresas.html"); });

    var campoSenha = $("#senha", form);
    var ver = $(".ver-senha", form);
    ver.addEventListener("click", function () {
      var mostrar = campoSenha.type === "password";
      campoSenha.type = mostrar ? "text" : "password";
      ver.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
      ver.setAttribute("aria-pressed", mostrar ? "true" : "false");
    });
    var enviando = false;
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (enviando) return;
      var alerta = $("#alerta-login");
      alerta.hidden = true;
      var usuario = $("#usuario", form).value.trim();
      if (!usuario || !campoSenha.value) { alerta.textContent = "Informe o usuário e a senha."; alerta.hidden = false; return; }
      enviando = true;
      api("POST", "/entrar", { usuario: usuario, senha: campoSenha.value }).then(function (r) {
        enviando = false;
        if (r.ok) { window.location.href = "empresas.html"; return; }
        campoSenha.value = "";
        alerta.textContent = mensagemErro(r);
        alerta.hidden = false;
        campoSenha.focus();
      });
    });
  }

  // ---------- Painel ----------
  function iniciarPainel() {
    var empresas = [];
    var hoje = "";
    var corpo = $("#lista-empresas");
    var busca = $("#busca"), filtroApp = $("#filtro-app"), filtroPlano = $("#filtro-plano"), filtroSituacao = $("#filtro-situacao");
    var alertaAcao = $("#alerta-acao");

    function avisar(texto, erro) {
      alertaAcao.textContent = texto;
      alertaAcao.className = "alerta " + (erro ? "alerta-erro" : "alerta-info");
      alertaAcao.hidden = false;
    }
    /** Trata a resposta: 401 volta à entrada; erro aparece no aviso (ou no elemento dado). */
    function conferir(r, elementoErro) {
      if (r.status === 401) { window.location.replace("./"); return false; }
      if (!r.ok) {
        if (elementoErro) { elementoErro.textContent = mensagemErro(r); elementoErro.hidden = false; }
        else avisar(mensagemErro(r), true);
        return false;
      }
      return true;
    }

    function carregar() {
      return api("GET", "/empresas").then(function (r) {
        if (!conferir(r)) return;
        empresas = r.dados.empresas;
        hoje = r.dados.hoje;
        desenhar();
        carregarRegistro();
      });
    }

    $("#botao-sair").addEventListener("click", function () {
      api("POST", "/sair").then(function () { window.location.href = "./"; });
    });

    // ----- Usuário conectado e troca de senha -----
    function iniciais(nome) {
      var p = String(nome || "").trim().split(/\s+/).filter(Boolean);
      if (!p.length) return "?";
      return (p[0].charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : "")).toUpperCase();
    }
    api("GET", "/eu").then(function (r) {
      if (!conferir(r)) return;
      $("#usuario-nome").textContent = r.dados.nome || r.dados.usuario;
      $("#usuario-login").textContent = r.dados.usuario;
      $("#usuario-iniciais").textContent = iniciais(r.dados.nome || r.dados.usuario);
      $("#t-usuario").value = r.dados.usuario;
    });

    var janelaSenha = $("#janela-trocar-senha");
    var formSenha = $("#form-trocar-senha");
    var SENHA_MIN = 10;
    formSenha.querySelectorAll(".ver-senha").forEach(function (b) {
      b.addEventListener("click", function () {
        var campo = document.getElementById(b.getAttribute("aria-controls"));
        var mostrar = campo.type === "password";
        campo.type = mostrar ? "text" : "password";
        b.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
        b.setAttribute("aria-pressed", mostrar ? "true" : "false");
      });
    });
    function limparFormSenha() {
      ["#t-atual", "#t-nova", "#t-confirma"].forEach(function (id) { var c = $(id); c.value = ""; c.type = "password"; });
      formSenha.querySelectorAll(".ver-senha").forEach(function (b) { b.setAttribute("aria-label", "Mostrar senha"); b.setAttribute("aria-pressed", "false"); });
      $("#erro-trocar-senha").hidden = true;
    }
    janelaSenha.addEventListener("close", limparFormSenha);
    $("#botao-trocar-senha").addEventListener("click", function () {
      limparFormSenha();
      janelaSenha.showModal();
      $("#t-atual").focus();
    });
    var trocando = false;
    formSenha.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (trocando) return;
      var erro = $("#erro-trocar-senha");
      erro.hidden = true;
      var atual = $("#t-atual").value, nova = $("#t-nova").value, confirma = $("#t-confirma").value;
      var falha = !atual || !nova ? "Informe a senha atual e a senha nova."
        : nova.length < SENHA_MIN ? "A senha nova precisa ter pelo menos " + SENHA_MIN + " caracteres."
        : nova !== confirma ? "A confirmação não é igual à senha nova."
        : "";
      if (falha) { erro.textContent = falha; erro.hidden = false; return; }
      trocando = true;
      $("#salvar-senha").disabled = true;
      api("POST", "/trocar-senha", { senhaAtual: atual, senhaNova: nova }).then(function (r) {
        trocando = false;
        $("#salvar-senha").disabled = false;
        if (!conferir(r, erro)) return;
        janelaSenha.close();
        avisar("Senha trocada. Use a senha nova na próxima entrada.");
      });
    });

    function valorMensal(e) { return e.plano === "anual" ? Math.round(e.valorCentavos / 12) : e.valorCentavos; }

    function desenharResumo() {
      var contar = function (f) { return empresas.filter(f).length; };
      $("#n-total").textContent = empresas.length;
      $("#n-ativas").textContent = contar(function (e) { return e.situacao === "ativa"; });
      $("#n-implantacao").textContent = contar(function (e) { return e.situacao === "implantacao"; });
      $("#n-suspensas").textContent = contar(function (e) { return e.situacao === "bloqueada"; });
      $("#n-atraso").textContent = contar(function (e) { return e.diasAtraso > 0; });
      var receita = empresas.filter(function (e) { return e.situacao === "ativa"; })
        .reduce(function (s, e) { return s + valorMensal(e); }, 0);
      $("#n-receita").textContent = reais(receita);
    }

    function botao(rotulo, classe, acao) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "botao-mini" + (classe ? " " + classe : "");
      b.textContent = rotulo;
      b.addEventListener("click", acao);
      return b;
    }

    function desenhar() {
      desenharResumo();
      var termo = busca.value.trim().toLowerCase(), termoCnpj = normalizarCnpj(busca.value);
      var app = filtroApp.value, plano = filtroPlano.value, sit = filtroSituacao.value;
      var lista = empresas.filter(function (e) {
        if (app && e.aplicativo !== app) return false;
        if (plano && e.plano !== plano) return false;
        if (sit === "atraso" && e.diasAtraso === 0) return false;
        if (sit && sit !== "atraso" && e.situacao !== sit) return false;
        if (termo && e.razao.toLowerCase().indexOf(termo) === -1 && e.codigo.toLowerCase().indexOf(termo) === -1 &&
            (!termoCnpj || e.cnpj.indexOf(termoCnpj) === -1)) return false;
        return true;
      }).sort(function (a, b) { return a.razao.localeCompare(b.razao, "pt-BR"); });

      corpo.innerHTML = "";
      lista.forEach(function (e) {
        var tr = document.createElement("tr");
        tr.innerHTML =
          '<td class="nome"><strong></strong><small class="codigo"></small></td>' +
          '<td><span class="selo-app"></span><span class="forma-uso"></span></td>' +
          '<td><span class="selo-situacao"></span><small class="motivo" style="display:block;color:var(--texto-suave);font-size:.78rem;margin-top:4px"></small></td>' +
          '<td class="licencas col-licencas"></td>' +
          '<td class="plano"></td>' +
          '<td><div class="acoes-linha"></div></td>';
        tr.querySelector("strong").textContent = e.razao;
        tr.querySelector(".codigo").textContent = "Código " + e.codigo + " · CNPJ " + mascararCnpj(e.cnpj) + " · desde " + dataBR(e.criadaEm);
        var seloApp = tr.querySelector(".selo-app");
        seloApp.textContent = NOMES_APP[e.aplicativo]; seloApp.classList.add(e.aplicativo);
        tr.querySelector(".forma-uso").textContent = NOMES_FORMA[e.forma];
        var seloSit = tr.querySelector(".selo-situacao");
        seloSit.textContent = NOMES_SITUACAO[e.situacao];
        // O CSS do site usa a classe "suspensa" para o selo vermelho.
        seloSit.classList.add(e.situacao === "bloqueada" ? "suspensa" : e.situacao);
        var motivo = "";
        if (e.situacao === "bloqueada" && e.motivoBloqueio) motivo = e.motivoBloqueio;
        else if (e.situacao === "implantacao" && e.forma === "web" && !e.possuiConexao) motivo = "Falta a conexão com o banco";
        tr.querySelector(".motivo").textContent = motivo;

        // Computadores: a licença é da empresa, limitada ao total de computadores liberados (decisão de 03/12/2026)
        var lic = tr.querySelector(".licencas");
        var uso = document.createElement("b");
        uso.textContent = e.emUso + " de " + e.limiteComputadores;
        if (e.emUso >= e.limiteComputadores) uso.className = "cheio";
        var licTxt = document.createElement("small");
        licTxt.textContent = e.emUso >= e.limiteComputadores ? "limite atingido" : "computadores ativados";
        lic.appendChild(uso); lic.appendChild(licTxt);

        // Plano e pagamento
        var pl = tr.querySelector(".plano");
        var v = document.createElement("span");
        v.className = "valor";
        v.textContent = (e.plano === "anual" ? "Anual · " : "Mensal · ") + reais(e.valorCentavos);
        var venc = document.createElement("small");
        venc.textContent = e.plano === "anual" ? "Vence em " + dataBR(e.proximoVencimento) : "Vence todo dia " + e.diaVencimento + " · próximo " + dataBR(e.proximoVencimento);
        var st = document.createElement("small");
        var atraso = e.diasAtraso;
        if (atraso === 0) st.textContent = "Em dia";
        else {
          st.textContent = "Em atraso há " + atraso + (atraso === 1 ? " dia" : " dias") + (atraso > DIAS_AVISO && atraso <= DIAS_BLOQUEIO ? " · aviso ao entrar" : "");
          st.className = atraso > DIAS_BLOQUEIO ? "atraso" : (atraso > DIAS_AVISO ? "aviso" : "");
        }
        pl.appendChild(v); pl.appendChild(venc); pl.appendChild(st);

        // Ações
        var acoes = tr.querySelector(".acoes-linha");
        acoes.appendChild(botao("Editar", "", function () { abrirEmpresa(e); }));
        acoes.appendChild(botao("Registrar pagamento", "", function () { abrirPagamento(e); }));
        if (e.situacao === "implantacao") acoes.appendChild(botao("Ativar", "", function () { confirmarAtivar(e); }));
        if (e.situacao === "bloqueada") acoes.appendChild(botao("Desbloquear", "", function () { confirmarDesbloquear(e); }));
        else acoes.appendChild(botao("Bloquear uso", "perigo", function () { confirmarBloquear(e); }));
        if (e.forma === "instalado") acoes.appendChild(botao("Nova chave", "", function () { confirmarNovaChave(e); }));
        if (e.forma === "web") {
          acoes.appendChild(botao(e.possuiConexao ? "Trocar conexão" : "Conexão do banco", "", function () { abrirConexao(e); }));
          if (e.aplicativo === "templos" && e.possuiConexao && e.situacao !== "bloqueada") acoes.appendChild(botao("Primeiro Secretário", "", function () { abrirSecretario(e); }));
          acoes.appendChild(botao("Entrar para suporte", "", function () { confirmarSuporte(e); }));
        }
        corpo.appendChild(tr);
      });

      var msg = $("#mensagem-lista");
      msg.hidden = lista.length > 0;
      if (!lista.length) {
        msg.innerHTML = empresas.length
          ? "<strong>Nenhuma empresa encontrada</strong>Ajuste a busca ou os filtros."
          : "<strong>Nenhuma empresa cadastrada</strong>Use “Nova empresa” para cadastrar a primeira.";
      }
      $("#contador").textContent = lista.length + (lista.length === 1 ? " empresa" : " empresas");
    }

    function carregarRegistro() {
      api("GET", "/registros").then(function (r) {
        if (!r.ok) return;
        var registros = r.dados.registros;
        var ol = $("#registro");
        ol.innerHTML = "";
        if (!registros.length) {
          var vazio = document.createElement("li");
          vazio.textContent = "Nenhuma ação registrada.";
          ol.appendChild(vazio);
          return;
        }
        registros.forEach(function (x) {
          var li = document.createElement("li");
          var t = document.createElement("time");
          var d = new Date(x.momento);
          t.dateTime = x.momento;
          t.textContent = d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
          var s = document.createElement("span");
          s.textContent = x.texto + " — " + x.usuario;
          li.appendChild(t); li.appendChild(s);
          ol.appendChild(li);
        });
      });
    }

    // ----- Diálogos -----
    document.querySelectorAll("dialog [data-fechar]").forEach(function (b) {
      b.addEventListener("click", function () { b.closest("dialog").close(); });
    });

    function mostrarValorGerado(titulo, texto, valor, dica) {
      $("#titulo-janela-senha").textContent = titulo;
      $("#texto-senha").textContent = texto;
      $("#senha-inicial").textContent = valor;
      $("#dica-senha").textContent = dica;
      $("#janela-senha").showModal();
    }
    $("#copiar-senha").addEventListener("click", function () {
      var texto = $("#senha-inicial").textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(texto).then(function () { $("#copiar-senha").textContent = "Copiado"; });
    });
    $("#janela-senha").addEventListener("close", function () { $("#senha-inicial").textContent = ""; $("#senha-inicial").style.whiteSpace = ""; $("#copiar-senha").textContent = "Copiar"; });

    // Nova empresa / editar
    var janelaEmpresa = $("#janela-empresa");
    var formEmpresa = $("#form-empresa");
    var editando = null;
    var campoCnpj = $("#e-cnpj"), campoApp = $("#e-app"), campoForma = $("#e-instalacao"), campoPlano = $("#e-plano");
    campoCnpj.addEventListener("input", function () { campoCnpj.value = mascararCnpj(campoCnpj.value); });
    $("#e-codigo").addEventListener("input", function (ev) { ev.target.value = ev.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""); });

    function ajustarFormulario() {
      var temWeb = APPS_WEB.indexOf(campoApp.value) !== -1;
      campoForma.querySelector('option[value="web"]').disabled = !temWeb;
      if (!temWeb) campoForma.value = "instalado";
      var web = campoForma.value === "web";
      $("#aviso-banco").hidden = !!editando || !web;
      $("#aviso-instalado").hidden = !!editando || web;
      var anual = campoPlano.value === "anual";
      $("#rotulo-valor").textContent = anual ? "Valor da anuidade (R$)" : "Valor da mensalidade (R$)";
      $("#campo-dia").hidden = anual;
      $("#campo-data-anual").hidden = !anual;

      // Troca de plano (decisão de 03/12/2026): o primeiro vencimento do novo plano é sempre o dia 1º do mês seguinte.
      var trocou = !!editando && campoPlano.value !== editando.plano;
      var aviso = $("#aviso-troca");
      aviso.hidden = !trocou;
      $("#e-vencimento").readOnly = trocou;
      $("#e-vencimento-anual").readOnly = trocou;
      if (trocou) {
        var primeiro = primeiroDiaMesSeguinte(hoje);
        if (anual) $("#e-vencimento-anual").value = primeiro;
        else $("#e-vencimento").value = 1;
        aviso.textContent = "Troca de plano: o primeiro vencimento do plano " + campoPlano.value + " será em " + dataBR(primeiro) +
          (anual ? " (anuidade)." : ", e as mensalidades passam a vencer todo dia 1º.");
      } else if (editando) {
        if (editando.plano === "anual") $("#e-vencimento-anual").value = editando.proximoVencimento;
        else $("#e-vencimento").value = editando.diaVencimento;
      }
    }
    [campoApp, campoForma, campoPlano].forEach(function (c) { c.addEventListener("change", ajustarFormulario); });

    // Valor zero é aceito, só com aviso (decisão de 09/12/2026).
    function zerado(emp) { return emp && emp.valorCentavos === 0 ? " Atenção: valor zerado (R$ 0,00)." : ""; }
    function avisarValorZero() { $("#aviso-valor-zero").hidden = lerValor($("#e-valor").value) !== 0; }
    $("#e-valor").addEventListener("input", avisarValorZero);

    function abrirEmpresa(e) {
      editando = e || null;
      formEmpresa.reset();
      $("#erro-empresa").hidden = true;
      $("#titulo-janela-empresa").textContent = e ? "Editar empresa" : "Nova empresa";
      $("#subtitulo-janela-empresa").textContent = e ? "O aplicativo, a forma de uso e o código não mudam depois de criados." : 'A empresa começa "Em implantação". Ative depois de conferir o acesso.';
      campoApp.disabled = !!e; campoForma.disabled = !!e; $("#e-codigo").readOnly = !!e;
      $("#e-vencimento-anual").value = somarMeses(hoje, 12);
      if (e) {
        campoApp.value = e.aplicativo; campoForma.value = e.forma;
        $("#e-codigo").value = e.codigo; $("#e-razao").value = e.razao;
        campoCnpj.value = mascararCnpj(e.cnpj);
        $("#e-licencas").value = e.limiteComputadores;
        campoPlano.value = e.plano;
        $("#e-valor").value = valorCampo(e.valorCentavos);
        if (e.plano === "anual") $("#e-vencimento-anual").value = e.proximoVencimento;
        else $("#e-vencimento").value = e.diaVencimento;
      }
      ajustarFormulario();
      avisarValorZero();
      janelaEmpresa.showModal();
    }
    $("#botao-nova").addEventListener("click", function () { abrirEmpresa(null); });

    formEmpresa.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var erro = $("#erro-empresa");
      erro.hidden = true;
      var valor = lerValor($("#e-valor").value);
      if (valor === null || valor < 0) { erro.textContent = "Informe o valor, por exemplo 350,00."; erro.hidden = false; return; }
      var dados = {
        razao: $("#e-razao").value.trim(),
        cnpj: normalizarCnpj(campoCnpj.value),
        limiteComputadores: Number($("#e-licencas").value),
        plano: campoPlano.value,
        valorCentavos: valor,
        diaVencimento: Number($("#e-vencimento").value),
        vencimentoAnual: $("#e-vencimento-anual").value
      };
      var botaoSalvar = $("#salvar-empresa");
      botaoSalvar.disabled = true;

      if (editando) {
        var e = editando;
        api("PUT", "/empresas/" + e.id, dados).then(function (r) {
          botaoSalvar.disabled = false;
          if (!conferir(r, erro)) return;
          janelaEmpresa.close();
          avisar("Dados de " + r.dados.empresa.razao + " salvos." + zerado(r.dados.empresa) + (r.dados.trocaPlano ? " Novo plano " + r.dados.empresa.plano + ", com primeiro vencimento em " + dataBR(r.dados.trocaPlano) + "." : ""));
          carregar();
        });
        return;
      }

      dados.aplicativo = campoApp.value;
      dados.forma = campoForma.value;
      dados.codigo = $("#e-codigo").value.trim();
      api("POST", "/empresas", dados).then(function (r) {
        botaoSalvar.disabled = false;
        if (!conferir(r, erro)) return;
        var nova = r.dados.empresa;
        janelaEmpresa.close();
        carregar();
        if (r.dados.chaveLicenca) {
          mostrarValorGerado("Empresa criada",
            nova.razao + " foi criada em " + NOMES_APP[nova.aplicativo] + " (sistema instalado), para até " + nova.limiteComputadores + " computador(es)." + zerado(nova) + " Use esta chave, única da empresa, para ativar o sistema em cada computador:",
            r.dados.chaveLicenca, "Anote agora: a chave não aparece de novo. Se ela se perder, gere uma nova chave; a antiga deixa de valer.");
        } else {
          avisar(nova.razao + " foi criada em " + NOMES_APP[nova.aplicativo] + "." + zerado(nova) + " Crie o banco da empresa no hPanel e grave a conexão em “Conexão do banco” antes de ativar.");
        }
      });
    });

    // Conexão com o banco do cliente (aplicativos web)
    var janelaConexao = $("#janela-conexao");
    var empresaConexao = null;
    function abrirConexao(e) {
      empresaConexao = e;
      $("#form-conexao").reset();
      $("#b-porta").value = "3306";
      $("#erro-conexao").hidden = true;
      $("#texto-conexao").textContent = e.razao + " · " + NOMES_APP[e.aplicativo] + "." +
        (e.possuiConexao ? " Já há uma conexão gravada; ela não é exibida. Preencha tudo de novo para trocá-la." : " Use os dados do banco criado no hPanel para esta empresa.");
      janelaConexao.showModal();
    }
    $("#form-conexao").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var e = empresaConexao;
      var erro = $("#erro-conexao");
      erro.hidden = true;
      var dados = {
        host: $("#b-host").value.trim(), porta: Number($("#b-porta").value), banco: $("#b-banco").value.trim(),
        usuario: $("#b-usuario").value.trim(), senha: $("#b-senha").value
      };
      api("POST", "/empresas/" + e.id + "/conexao", dados).then(function (r) {
        $("#b-senha").value = "";
        if (!conferir(r, erro)) return;
        janelaConexao.close();
        avisar("Conexão com o banco de " + e.razao + " gravada (cifrada)." + (e.situacao === "implantacao" ? " A empresa já pode ser ativada." : ""));
        carregar();
      });
    });
    janelaConexao.addEventListener("close", function () { $("#b-senha").value = ""; });

    // Primeiro Secretário (Templos web): o Templos grava e devolve a mensagem de acesso, mostrada uma única vez
    var janelaSecretario = $("#janela-secretario");
    var empresaSecretario = null;
    function abrirSecretario(e) {
      empresaSecretario = e;
      $("#form-secretario").reset();
      $("#erro-secretario").hidden = true;
      $("#botao-secretario").disabled = false;
      $("#texto-secretario").textContent = e.razao + " · código " + e.codigo + ". Numa igreja nova, o Templos cria antes a estrutura do banco; pode levar alguns segundos.";
      janelaSecretario.showModal();
    }
    $("#form-secretario").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var e = empresaSecretario;
      var erro = $("#erro-secretario");
      erro.hidden = true;
      var pessoa = $("#s-pessoa").value.trim();
      var dados = { identificacao: $("#s-usuario").value.trim().toLowerCase(), nome: $("#s-nome").value.trim(), idPessoa: pessoa ? Number(pessoa) : null };
      $("#botao-secretario").disabled = true;
      api("POST", "/empresas/" + e.id + "/primeiro-usuario", dados).then(function (r) {
        $("#botao-secretario").disabled = false;
        if (!conferir(r, erro)) return;
        janelaSecretario.close();
        mostrarValorGerado("Primeiro Secretário criado", e.razao + ": entregue esta mensagem ao Secretário.", r.dados.mensagem, "Anote ou copie agora: a senha não aparece de novo. No primeiro acesso, o Templos pede uma senha nova.");
        $("#senha-inicial").style.whiteSpace = "pre-wrap";
        carregarRegistro();
      });
    });

    // Pagamento (mensal ou anual): quita o próximo vencimento em aberto
    var janelaPagamento = $("#janela-pagamento");
    var empresaPagamento = null;
    function abrirPagamento(e) {
      empresaPagamento = e;
      $("#erro-pagamento").hidden = true;
      $("#texto-pagamento").textContent = e.razao + " · plano " + e.plano + " de " + reais(e.valorCentavos) + (e.diasAtraso ? " · em atraso há " + e.diasAtraso + " dias." : " · em dia.");
      $("#p-valor").value = valorCampo(e.valorCentavos);
      $("#p-data").value = hoje;
      $("#p-data").max = hoje;
      var fim = somarMeses(e.proximoVencimento, e.plano === "anual" ? 12 : 1);
      $("#p-vencimento").value = e.plano === "anual"
        ? "Anuidade de " + dataBR(e.proximoVencimento) + " (próxima em " + dataBR(fim) + ")"
        : "Parcela de " + dataBR(e.proximoVencimento) + " (próxima em " + dataBR(fim) + ")";
      janelaPagamento.showModal();
    }
    $("#form-pagamento").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var e = empresaPagamento;
      var erro = $("#erro-pagamento");
      erro.hidden = true;
      var valor = lerValor($("#p-valor").value), data = $("#p-data").value;
      if (valor === null || valor < 0 || (valor === 0 && e.valorCentavos > 0) || !data) { erro.textContent = "Informe o valor pago e a data."; erro.hidden = false; return; }
      api("POST", "/empresas/" + e.id + "/pagamento", { valorCentavos: valor, dataPagamento: data }).then(function (r) {
        if (!conferir(r, erro)) return;
        janelaPagamento.close();
        avisar("Pagamento de " + e.razao + " registrado. Próximo vencimento: " + dataBR(r.dados.empresa.proximoVencimento) + "." + (r.dados.liberou ? " O uso foi liberado." : ""));
        carregar();
      });
    });

    // Confirmações
    var janelaConfirmar = $("#janela-confirmar");
    var acaoConfirmar = null;
    function confirmar(titulo, texto, rotulo, perigo, comMotivo, acao) {
      $("#titulo-janela-confirmar").textContent = titulo;
      $("#texto-confirmar").textContent = texto;
      $("#campo-motivo").hidden = !comMotivo;
      $("#c-motivo").value = "";
      var b = $("#botao-confirmar");
      b.textContent = rotulo;
      b.className = "botao " + (perigo ? "botao-perigo" : "botao-primario");
      acaoConfirmar = acao;
      janelaConfirmar.showModal();
    }
    $("#form-confirmar").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var motivo = $("#c-motivo").value.trim();
      if (!$("#campo-motivo").hidden && motivo.length < 3) { $("#c-motivo").focus(); return; }
      janelaConfirmar.close();
      if (acaoConfirmar) acaoConfirmar(motivo);
    });

    /** Executa uma ação simples na empresa e recarrega a lista. */
    function executar(e, acao, corpoPedido, mensagem) {
      api("POST", "/empresas/" + e.id + "/" + acao, corpoPedido).then(function (r) {
        if (!conferir(r)) { carregarRegistro(); return; }
        avisar(mensagem);
        carregar();
      });
    }

    function efeitoBloqueio(e) {
      return e.forma === "web"
        ? "Nenhum usuário dela consegue entrar, e a tela de entrada informa que o acesso está bloqueado."
        : "Na próxima conferência da licença, o sistema instalado mostra o aviso de bloqueio e não abre.";
    }
    function confirmarAtivar(e) {
      confirmar("Ativar empresa", "Ativar " + e.razao + "? Ela passa a usar o " + NOMES_APP[e.aplicativo] + "." +
        (e.forma === "web" ? " A conexão com o banco da empresa precisa estar gravada." : ""), "Ativar", false, false,
        function () { executar(e, "ativar", {}, e.razao + " está ativa."); });
    }
    function confirmarBloquear(e) {
      confirmar("Bloquear uso", "Bloquear o uso de " + e.razao + "? " + efeitoBloqueio(e), "Bloquear", true, true,
        function (motivo) { executar(e, "bloquear", { motivo: motivo }, e.razao + " foi bloqueada."); });
    }
    function confirmarDesbloquear(e) {
      confirmar("Desbloquear", "Desbloquear " + e.razao + "?" + (e.diasAtraso > DIAS_BLOQUEIO ? " O pagamento está em atraso há " + e.diasAtraso + " dias: registre o pagamento, que libera o uso." : ""), "Desbloquear", false, false,
        function () { executar(e, "desbloquear", {}, e.razao + " foi desbloqueada."); });
    }
    function confirmarNovaChave(e) {
      confirmar("Gerar nova chave de licença", "Gerar uma nova chave para " + e.razao + "? A chave atual deixa de valer, e os computadores precisam ser ativados de novo com a nova chave.", "Gerar nova chave", true, false,
        function () {
          api("POST", "/empresas/" + e.id + "/nova-chave").then(function (r) {
            if (!conferir(r)) return;
            carregarRegistro();
            mostrarValorGerado("Nova chave de licença", "Nova chave de " + e.razao + " (até " + e.limiteComputadores + " computadores):", r.dados.chaveLicenca,
              "Anote agora: a chave não aparece de novo. A chave anterior deixou de valer.");
          });
        });
    }
    function confirmarSuporte(e) {
      confirmar("Entrar para suporte", "Entrar nos dados de " + e.razao + "? A entrada e as ações ficam registradas e aparecem para a empresa.", "Entrar para suporte", false, false,
        function () {
          api("POST", "/empresas/" + e.id + "/suporte").then(function (r) {
            if (!conferir(r)) return;
            carregarRegistro();
            avisar("Entrada para suporte registrada. A abertura do " + NOMES_APP[e.aplicativo] + " em modo suporte será ligada quando o aplicativo web estiver no ar.");
          });
        });
    }

    // Filtros
    [busca, filtroApp, filtroPlano, filtroSituacao].forEach(function (el) { el.addEventListener(el === busca ? "input" : "change", desenhar); });
    $("#limpar-filtros").addEventListener("click", function () { busca.value = ""; filtroApp.value = ""; filtroPlano.value = ""; filtroSituacao.value = ""; desenhar(); busca.focus(); });

    carregar();
  }

  document.addEventListener("DOMContentLoaded", function () {
    var form = document.getElementById("form-admin");
    if (form) iniciarLogin(form);
    if (document.getElementById("lista-empresas")) iniciarPainel();
  });
})();
