/**
 * Nova senha de um usuário da equipe por arquivo .sql, importado pelo phpMyAdmin do banco da Administração
 * (decisão de 09/12/2026: não há acesso remoto ao banco da hospedagem, e a tela não troca senha).
 *
 * O arquivo:
 * 1. confere que o usuário existe; se não existir, a importação para com erro já na primeira instrução, sem mudar nada;
 * 2. grava o hash bcrypt da senha nova (a senha em texto nunca vai para o arquivo);
 * 3. apaga as tentativas erradas dos últimos 15 minutos, para a entrada não continuar bloqueada;
 * 4. registra a ação em admin_registros, sem a senha.
 * Não muda o campo "ativo": um usuário desativado continua desativado.
 */
import mysql from "mysql2";
import { USUARIO_VALIDO } from "./implantacao.js";
import { JANELA_FALHAS_MS } from "./regras.js";

export function gerarSqlNovaSenha(usuarioBruto: string, senhaHash: string): string {
  const usuario = usuarioBruto.trim().toLowerCase();
  if (!USUARIO_VALIDO.test(usuario)) throw new Error("Usuário: 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.");
  if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(senhaHash)) throw new Error("O hash da senha não está no formato bcrypt.");
  const e = (v: string): string => mysql.escape(v);
  const texto = `Nova senha do usuário da equipe (arquivo .sql): ${usuario}`;
  const segundos = Math.round(JANELA_FALHAS_MS / 1000);
  return [
    `-- Nova senha do usuário da equipe "${usuario}" na Administração Methodus.`,
    "-- Importar pelo phpMyAdmin no banco da ADMINISTRAÇÃO. CONFIDENCIAL: apague este arquivo depois da importação conferida.",
    "SET NAMES utf8mb4;",
    "",
    "-- 1. Usuário: se não existir, a próxima instrução falha (texto nulo) e nada é alterado.",
    `SET @id = (SELECT id FROM admin_usuarios WHERE usuario = ${e(usuario)});`,
    `INSERT INTO admin_registros (momento, usuario, empresa_id, acao, texto, ip) VALUES (UTC_TIMESTAMP(), 'sistema', NULL, 'nova-senha', IF(@id IS NULL, NULL, ${e(texto)}), NULL);`,
    "",
    "-- 2. Senha nova (só o hash bcrypt).",
    `UPDATE admin_usuarios SET senha_hash = ${e(senhaHash)} WHERE id = @id;`,
    "",
    "-- 3. Libera a entrada: apaga as tentativas erradas recentes.",
    `DELETE FROM admin_tentativas WHERE sucesso = 0 AND momento > (UTC_TIMESTAMP() - INTERVAL ${segundos} SECOND);`,
    "",
  ].join("\n");
}
