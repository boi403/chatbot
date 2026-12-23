#!/usr/bin/env node
/**
 * Sobe o chatbot nesta máquina (Windows, macOS ou Linux): `pnpm local`
 * 1. cria .env.local com segredos aleatórios (se não existir);
 * 2. cria a pasta de trabalho e o INSTRUCOES.md (se não existirem);
 * 3. sobe o Postgres via Docker (se POSTGRES_URL for o banco local padrão);
 * 4. aplica as migrações e inicia o servidor apenas em 127.0.0.1.
 * `pnpm local:repos` faz os passos 1 a 3 e baixa/indexa os repositórios.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = path.join(ROOT, ".env.local");
const LOCAL_DB = "postgres://chatbot:chatbot@127.0.0.1:5433/chatbot";
const REPOS_MODE = process.argv[2] === "repos";
const require = createRequire(import.meta.url);

function fail(message) {
  console.error(`\n[local] ${message}`);
  process.exit(1);
}

function run(command, args, hint) {
  const { status, error } = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (error || status !== 0) {
    fail(hint);
  }
}

if (!existsSync(ENV_FILE)) {
  const secret = () => randomBytes(32).toString("base64");
  writeFileSync(
    ENV_FILE,
    `# Criado por "pnpm local". Não envie este arquivo para o Git.

# Obrigatório: crie em https://vercel.com/ai-gateway
AI_GATEWAY_API_KEY=

AUTH_SECRET=${secret()}
BRIDGE_ENCRYPTION_KEY=${secret()}

# Banco local (Docker). Para usar Neon/Supabase, troque pela URL deles.
POSTGRES_URL=${LOCAL_DB}

# Pasta que o chat pode ler e alterar. Relativa a este projeto ou absoluta.
LOCAL_WORKSPACE_DIR=../chatbot-workspace
`,
    { mode: 0o600 }
  );
  console.log("[local] .env.local criado.");
}

const env = { ...process.env };
dotenv.config({ path: ENV_FILE, processEnv: env, quiet: true });

const missingKey = !env.AI_GATEWAY_API_KEY || env.AI_GATEWAY_API_KEY === "****";
if (missingKey && !REPOS_MODE) {
  fail(
    "Preencha AI_GATEWAY_API_KEY no arquivo .env.local e rode `pnpm local` de novo.\n" +
      "        Crie a chave em https://vercel.com/ai-gateway"
  );
}
if (!env.POSTGRES_URL || env.POSTGRES_URL === "****") {
  fail(`Preencha POSTGRES_URL no .env.local (banco local: ${LOCAL_DB})`);
}

const workspace = path.resolve(
  ROOT,
  env.LOCAL_WORKSPACE_DIR || "../chatbot-workspace"
);
mkdirSync(path.join(workspace, "documentos"), { recursive: true });
const instructions = path.join(workspace, "INSTRUCOES.md");
if (!existsSync(instructions)) {
  writeFileSync(
    instructions,
    `# Como o chat deve responder

- Responda em português do Brasil, de forma direta e técnica.
- Se faltar informação, diga o que falta em vez de inventar.
- Ao alterar um projeto, preserve o que já funciona e mude só o necessário.
- Nunca coloque senhas, tokens ou chaves no código; use variáveis de ambiente.
`
  );
}

if (env.POSTGRES_URL === LOCAL_DB) {
  run(
    "docker",
    ["compose", "-f", "docker-compose.local.yml", "up", "-d", "--wait"],
    "Não consegui subir o banco. O Docker Desktop está instalado e aberto?"
  );
}

if (REPOS_MODE) {
  process.env.POSTGRES_URL = env.POSTGRES_URL;
  process.env.LOCAL_WORKSPACE_DIR = workspace;
  run(
    process.execPath,
    [
      require.resolve("tsx/cli"),
      "scripts/local-repos.ts",
      ...process.argv.slice(3),
    ],
    "Não consegui preparar os repositórios (veja o erro acima)."
  );
  process.exit(0);
}

run(
  process.execPath,
  [require.resolve("tsx/cli"), "lib/db/migrate.ts"],
  "Falha nas migrações. Confira POSTGRES_URL no .env.local."
);

const port = env.PORT || "3000";
console.log(`\n[local] Pasta de trabalho: ${workspace}`);
console.log(`[local] Abra http://localhost:${port}\n`);

const server = spawn(
  process.execPath,
  [
    require.resolve("next/dist/bin/next"),
    "dev",
    "--turbo",
    "-H",
    "127.0.0.1",
    "-p",
    port,
  ],
  {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      CHATBOT_LOCAL_MODE: "true",
      // O BotID é um serviço da Vercel; localmente só atrasaria o envio.
      NEXT_PUBLIC_DISABLE_BOTID: "true",
      LOCAL_WORKSPACE_DIR: workspace,
    },
  }
);
// Ctrl+C chega aos dois processos: espera o Next encerrar primeiro.
process.on("SIGINT", () => undefined);
process.on("SIGTERM", () => server.kill("SIGTERM"));
server.on("exit", (code) => process.exit(code ?? 0));
