// Methodus Tecnologia — comportamentos do site (sem dependências).
(function () {
  "use strict";

  document.documentElement.classList.add("js");

  // Menu no celular
  var botao = document.querySelector(".menu-botao");
  var menu = document.getElementById("menu");
  if (botao && menu) {
    botao.addEventListener("click", function () {
      var aberto = menu.classList.toggle("aberto");
      botao.setAttribute("aria-expanded", aberto ? "true" : "false");
      botao.setAttribute("aria-label", aberto ? "Fechar menu" : "Abrir menu");
    });
    menu.addEventListener("click", function (e) {
      if (e.target.closest("a")) {
        menu.classList.remove("aberto");
        botao.setAttribute("aria-expanded", "false");
        botao.setAttribute("aria-label", "Abrir menu");
      }
    });
  }

  // Sombra no cabeçalho depois de rolar
  var cabecalho = document.querySelector(".cabecalho");
  var aoRolar = function () {
    if (cabecalho) cabecalho.classList.toggle("rolou", window.scrollY > 8);
  };
  window.addEventListener("scroll", aoRolar, { passive: true });
  aoRolar();

  // Ano do rodapé sempre atualizado
  var ano = document.getElementById("ano");
  if (ano) ano.textContent = String(new Date().getFullYear());

  // Elementos que aparecem ao rolar
  var itens = document.querySelectorAll(".surgir");
  var poucoMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (poucoMovimento || !("IntersectionObserver" in window)) {
    itens.forEach(function (el) { el.classList.add("visivel"); });
    return;
  }
  var observador = new IntersectionObserver(function (entradas) {
    entradas.forEach(function (entrada) {
      if (entrada.isIntersecting) {
        entrada.target.classList.add("visivel");
        observador.unobserve(entrada.target);
      }
    });
  }, { rootMargin: "0px 0px -8% 0px" });
  itens.forEach(function (el) { observador.observe(el); });
})();
