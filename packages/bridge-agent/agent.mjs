#!/usr/bin/env node
/**
 * Bridge Agent — conecta um computador ao hub do chatbot.
 *
 * - Sem dependências (Node 18+). Funciona em Windows, Linux e macOS.
 * - A conexão parte SEMPRE do computador para o hub (HTTPS long-polling):
 *   não precisa abrir portas nem IP fixo.
 * - Segurança: só executa o que estiver no agent.config.json
 *   (comandos nomeados, workspaces permitidos, tipos de job habilitados).
 *   O hub NUNCA envia comandos de shell arbitrários.
 *
 * Uso:
 *   BRIDGE_URL=https://seu-chatbot.com BRIDGE_AGENT_TOKEN=bra_... node agent.mjs
 *   (opcional) BRIDGE_AGENT_CONFIG=/caminho/agent.config.json
 */
import { execFile } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "1.0.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));

const BRIDGE_URL = (process.env.BRIDGE_URL ?? "").replace(/\/+$/, "");
const TOKEN = process.env.BRIDGE_AGENT_TOKEN ?? "";
const CONFIG_PATH =
  process.env.BRIDGE_AGENT_CONFIG ?? path.join(HERE, "agent.config.json");

if (!BRIDGE_URL || !TOKEN.startsWith("bra_")) {
  console.error("Defina BRIDGE_URL e BRIDGE_AGENT_TOKEN (bra_...).");
  process.exit(1);
}

/* --------------------------------- Config --------------------------------- */

async function loadConfig() {
  let raw = {};
  try {
    raw = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error(`Config inválida em ${CONFIG_PATH}: ${error.message}`);
    }
    console.warn(
      `[agent] ${CONFIG_PATH} não encontrado: apenas "ping" habilitado.`
    );
  }
  const workspaces = {};
  for (const [name, dir] of Object.entries(raw.workspaces ?? {})) {
    // Caminhos relativos são resolvidos a partir da pasta do arquivo de config.
    const resolved = path.resolve(path.dirname(CONFIG_PATH), dir);
    if (!path.isAbsolute(dir)) {
      await mkdir(resolved, { recursive: true });
    }
    try {
      if (!(await stat(resolved)).isDirectory()) {
        throw new Error("não é diretório");
      }
      workspaces[name] = resolved;
    } catch {
      console.warn(
        `[agent] workspace "${name}" ignorado: ${resolved} não existe.`
      );
    }
  }
  return {
    enabledJobs: raw.enabledJobs ?? ["ping"],
    workspaces,
    commands: raw.commands ?? {},
    maxOutputBytes: raw.maxOutputBytes ?? 64_000,
    maxFileBytes: raw.maxFileBytes ?? 500_000,
  };
}

/* --------------------------------- HTTP ----------------------------------- */

async function api(method, pathname, body, timeoutMs = 35_000) {
  const response = await fetch(`${BRIDGE_URL}/api/bridge/agent${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 204) {
    return null;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data?.error?.message ?? `HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }
  return data;
}

/* ------------------------------ Path safety ------------------------------- */

async function resolveInWorkspace(config, workspace, relPath = ".") {
  const root = config.workspaces[workspace];
  if (!root) {
    throw new Error(
      `Workspace "${workspace}" não permitido. Disponíveis: ${Object.keys(config.workspaces).join(", ") || "nenhum"}`
    );
  }
  if (path.isAbsolute(relPath) || relPath.split(/[\\/]/).includes("..")) {
    throw new Error("Caminho precisa ser relativo e sem '..'");
  }
  const target = path.resolve(root, relPath);
  const realRoot = await realpath(root);
  // Verifica o diretório existente mais próximo (protege contra symlinks para fora).
  let probe = target;
  for (;;) {
    try {
      const real = await realpath(probe);
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
        throw new Error("Caminho fora do workspace");
      }
      break;
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      probe = path.dirname(probe);
    }
  }
  return target;
}

/* --------------------------------- Jobs ----------------------------------- */

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max)}\n...[truncado]` : text;
}

function runCommand(config, { command, args = [] }) {
  const def = config.commands[command];
  if (!def) {
    throw new Error(
      `Comando "${command}" não definido. Disponíveis: ${Object.keys(config.commands).join(", ") || "nenhum"}`
    );
  }
  if (args.length && !def.allowExtraArgs) {
    throw new Error(`Comando "${command}" não aceita argumentos extras`);
  }
  const finalArgs = [...(def.args ?? []), ...args];
  const cwd = def.workspace
    ? config.workspaces[def.workspace]
    : (def.cwd ?? process.cwd());
  return new Promise((resolve) => {
    // execFile sem shell: argumentos não são interpretados (sem injeção de shell).
    execFile(
      def.cmd,
      finalArgs,
      {
        cwd,
        timeout: def.timeoutMs ?? 120_000,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        resolve({
          command,
          exitCode: error
            ? typeof error.code === "number"
              ? error.code
              : 1
            : 0,
          timedOut: Boolean(error?.killed),
          stdout: truncate(String(stdout), config.maxOutputBytes),
          stderr: truncate(
            String(stderr || (error && !stderr ? error.message : "")),
            config.maxOutputBytes
          ),
        });
      }
    );
  });
}

async function writeFiles(config, { workspace, files }) {
  const written = [];
  for (const file of files) {
    if (Buffer.byteLength(file.content, "utf8") > config.maxFileBytes) {
      throw new Error(`Arquivo ${file.path} excede o limite`);
    }
    const target = await resolveInWorkspace(config, workspace, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.content, "utf8");
    written.push(file.path);
  }
  return { workspace, written };
}

async function readFileJob(config, { workspace, path: rel }) {
  const target = await resolveInWorkspace(config, workspace, rel);
  const info = await stat(target);
  if (info.size > config.maxFileBytes) {
    throw new Error("Arquivo grande demais");
  }
  return { path: rel, content: await readFile(target, "utf8") };
}

async function listFiles(config, { workspace, path: rel = "." }) {
  const target = await resolveInWorkspace(config, workspace, rel);
  const entries = await readdir(target, { withFileTypes: true });
  return {
    path: rel,
    entries: entries
      .filter((e) => !e.name.startsWith(".git") && e.name !== "node_modules")
      .slice(0, 500)
      .map((e) => ({ name: e.name, type: e.isDirectory() ? "dir" : "file" })),
  };
}

const handlers = {
  ping: async () => ({
    pong: true,
    hostname: os.hostname(),
    platform: process.platform,
    time: new Date().toISOString(),
  }),
  run_command: runCommand,
  write_files: writeFiles,
  read_file: readFileJob,
  list_files: listFiles,
};

function handleJob(config, job) {
  if (!config.enabledJobs.includes(job.type) || !handlers[job.type]) {
    throw new Error(`Job "${job.type}" não habilitado neste computador`);
  }
  return handlers[job.type](config, job.payload ?? {});
}

/* --------------------------------- Loop ----------------------------------- */

async function heartbeat(config) {
  await api("POST", "/heartbeat", {
    hostname: os.hostname(),
    platform: `${process.platform}-${process.arch}`,
    capabilities: {
      jobTypes: config.enabledJobs,
      commands: Object.keys(config.commands),
      workspaces: Object.keys(config.workspaces),
      version: VERSION,
    },
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
  console.log("\n[agent] encerrando...");
  setTimeout(() => process.exit(0), 500);
});

async function main() {
  const config = await loadConfig();
  await heartbeat(config);
  console.log(
    `[agent] conectado a ${BRIDGE_URL} | jobs: ${config.enabledJobs.join(", ")}`
  );
  setInterval(
    () =>
      heartbeat(config).catch((e) =>
        console.warn("[agent] heartbeat falhou:", e.message)
      ),
    60_000
  ).unref();

  let backoff = 1000;
  while (!stopping) {
    try {
      const data = await api("POST", "/jobs/next", {});
      backoff = 1000;
      if (!data?.job) {
        continue;
      }
      const job = data.job;
      console.log(`[agent] job ${job.id} (${job.type}) recebido`);
      try {
        const result = await handleJob(config, job);
        await api("POST", `/jobs/${job.id}`, { status: "succeeded", result });
        console.log(`[agent] job ${job.id} concluído`);
      } catch (error) {
        await api("POST", `/jobs/${job.id}`, {
          status: "failed",
          error: String(error.message ?? error),
        });
        console.warn(`[agent] job ${job.id} falhou: ${error.message}`);
      }
    } catch (error) {
      if (error.status === 401) {
        console.error("[agent] token inválido ou revogado. Encerrando.");
        process.exit(1);
      }
      console.warn(
        `[agent] erro de conexão: ${error.message}. Tentando em ${backoff / 1000}s`
      );
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 60_000);
    }
  }
}

main().catch((error) => {
  console.error("[agent] erro fatal:", error);
  process.exit(1);
});
