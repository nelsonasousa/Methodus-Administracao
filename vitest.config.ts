import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Os testes da Administração usam o banco local de testes (ADMIN_TESTE_DB_NOME) definido no .env.
// Sem .env, esses testes são pulados e os demais rodam normalmente.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
  },
});
