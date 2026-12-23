import { execFile, spawn } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

const MAX_FILE_BYTES = 1_000_000;
const MAX_READ_CHARS = 60_000;
const MAX_OUTPUT_CHARS = 30_000;
const MAX_LIST_ENTRIES = 500;
const MAX_SEARCH_FILES = 20_000;
const MAX_SEARCH_MATCHES = 100;
const CLONE_TIMEOUT_MS = 300_000;

const IGNORED_DIRS = new Set([
  ".git",
  ".next",
  ".venv",
  "__pycache__",
  "build",
  "dist",
  "node_modules",
  "venv",
]);

const PATH_SEPARATOR_REGEX = /[\\/]+/;
const TRAILING_DOT_OR_SPACE_REGEX = /[. ]$/;
const SECRET_FILE_REGEX =
  /^(\.env(\..+)?|\.npmrc|\.netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|.+\.(pem|key|p12|pfx))$/i;
const ENV_TEMPLATE_REGEX = /^\.env\.(example|sample|template)$/i;
const SECRET_ENV_REGEX =
  /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|POSTGRES|REDIS|DATABASE_URL/i;
// Configuração do Git por ambiente: sem o par KEY/VALUE o git nem inicia.
const GIT_CONFIG_ENV_REGEX = /^GIT_CONFIG_KEY_\d+$/i;
const APP_ENV_REGEX =
  /^(NODE_ENV|PORT|HOSTNAME|TURBOPACK|LOCAL_WORKSPACE_DIR|CHATBOT_LOCAL_MODE|NEXT_.*|__NEXT.*)$/i;
const GIT_URL_REGEX =
  /^(https:\/\/[\w.-]+(:\d+)?\/[\w./~-]+|git@[\w.-]+:[\w./~-]+)$/;
const FOLDER_REGEX = /^[\w][\w.-]*$/;
const GIT_SUFFIX_REGEX = /\.git$/;
const TRAILING_SLASHES_REGEX = /\/+$/;
const REPO_PATH_REGEX = /[/:]/;

function isSecretFile(name: string) {
  return SECRET_FILE_REGEX.test(name) && !ENV_TEMPLATE_REGEX.test(name);
}

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}\n...[truncado]` : text;
}

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code;
}

/** Resolve um caminho relativo garantindo que ele fique dentro da pasta. */
export async function resolveInside(root: string, relPath: string) {
  const segments = relPath
    .split(PATH_SEPARATOR_REGEX)
    .filter((s) => s && s !== ".");
  if (
    path.isAbsolute(relPath) ||
    path.win32.isAbsolute(relPath) ||
    segments.includes("..")
  ) {
    throw new Error("O caminho precisa ser relativo e sem '..'");
  }
  for (const segment of segments) {
    // No Windows, "arquivo::$DATA" e ".env." apontam para o mesmo arquivo.
    if (segment.includes(":") || TRAILING_DOT_OR_SPACE_REGEX.test(segment)) {
      throw new Error(`Nome inválido no caminho: ${segment}`);
    }
    if (segment.toLowerCase() === ".git") {
      throw new Error("A pasta .git não pode ser acessada diretamente");
    }
    if (isSecretFile(segment)) {
      throw new Error(`Arquivo de segredos bloqueado: ${segment}`);
    }
  }

  const target = path.join(root, ...segments);
  const realRoot = await realpath(root);
  let probe = target;
  // Valida o ancestral existente mais próximo (symlink apontando para fora).
  for (;;) {
    try {
      const real = await realpath(probe);
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
        throw new Error("Caminho fora da pasta de trabalho");
      }
      const realSegments = path.relative(realRoot, real).split(path.sep);
      if (
        realSegments.some((s) => s.toLowerCase() === ".git" || isSecretFile(s))
      ) {
        throw new Error("O caminho aponta para um arquivo bloqueado");
      }
      return target;
    } catch (error) {
      if (errorCode(error) !== "ENOENT") {
        throw error;
      }
      probe = path.dirname(probe);
    }
  }
}

export async function listDir(root: string, relPath = ".") {
  const dir = await resolveInside(root, relPath);
  const entries = await readdir(dir, { withFileTypes: true });
  const visible = entries.filter((e) => !IGNORED_DIRS.has(e.name));
  return {
    path: relPath,
    entries: visible
      .slice(0, MAX_LIST_ENTRIES)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort(),
    truncated: visible.length > MAX_LIST_ENTRIES,
  };
}

async function readText(file: string) {
  const info = await stat(file);
  if (!info.isFile()) {
    throw new Error("Não é um arquivo");
  }
  if (info.size > MAX_FILE_BYTES) {
    throw new Error("Arquivo grande demais (limite de 1 MB)");
  }
  const buffer = await readFile(file);
  if (buffer.includes(0) || buffer.subarray(0, 5).toString() === "%PDF-") {
    throw new Error("Arquivo binário");
  }
  return buffer.toString("utf8");
}

export async function readTextFile(
  root: string,
  relPath: string,
  startLine = 1,
  maxLines = 1000
) {
  const content = await readText(await resolveInside(root, relPath));
  const lines = content.split("\n");
  const slice = lines.slice(startLine - 1, startLine - 1 + maxLines);
  return {
    path: relPath,
    totalLines: lines.length,
    startLine,
    endLine: startLine - 1 + slice.length,
    content: truncate(slice.join("\n"), MAX_READ_CHARS),
  };
}

export async function searchText(root: string, query: string, relPath = ".") {
  const start = await resolveInside(root, relPath);
  const needle = query.toLowerCase();
  const matches: { file: string; line: number; text: string }[] = [];
  const pending = [start];
  let scanned = 0;

  while (pending.length > 0) {
    const dir = pending.pop() as string;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          pending.push(full);
        }
        continue;
      }
      // Symlinks não são seguidos: isFile() é falso para eles.
      if (!entry.isFile() || isSecretFile(entry.name)) {
        continue;
      }
      scanned += 1;
      if (scanned > MAX_SEARCH_FILES) {
        return { matches, truncated: true };
      }
      const content = await readText(full).catch(() => null);
      if (!content?.toLowerCase().includes(needle)) {
        continue;
      }
      for (const [index, text] of content.split("\n").entries()) {
        if (!text.toLowerCase().includes(needle)) {
          continue;
        }
        matches.push({
          file: path.relative(root, full).split(path.sep).join("/"),
          line: index + 1,
          text: text.trim().slice(0, 300),
        });
        if (matches.length >= MAX_SEARCH_MATCHES) {
          return { matches, truncated: true };
        }
      }
    }
  }
  return { matches, truncated: false };
}

export async function writeTextFiles(
  root: string,
  files: { path: string; content: string }[]
) {
  // Valida todos antes de gravar o primeiro, para não deixar gravação parcial.
  const targets = await Promise.all(
    files.map(async (file) => {
      if (Buffer.byteLength(file.content) > MAX_FILE_BYTES) {
        throw new Error(`Arquivo grande demais: ${file.path}`);
      }
      return {
        target: await resolveInside(root, file.path),
        content: file.content,
      };
    })
  );
  for (const { target, content } of targets) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }
  return { written: files.map((f) => f.path) };
}

export async function editTextFile(
  root: string,
  relPath: string,
  oldText: string,
  newText: string
) {
  const target = await resolveInside(root, relPath);
  const original = await readText(target);
  // Arquivos do Windows usam CRLF; o modelo sempre escreve LF.
  const crlf = original.includes("\r\n");
  const content = crlf ? original.replaceAll("\r\n", "\n") : original;
  const occurrences = content.split(oldText).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      occurrences === 0
        ? "Trecho original não encontrado; leia o arquivo novamente"
        : `Trecho aparece ${occurrences} vezes; inclua mais contexto`
    );
  }
  // Função no replace: "$&" no texto novo não pode ser interpretado.
  const updated = content.replace(oldText, () => newText);
  await writeFile(
    target,
    crlf ? updated.replaceAll("\n", "\r\n") : updated,
    "utf8"
  );
  return { edited: relPath };
}

/** Ambiente do processo filho sem os segredos e ajustes internos do chat. */
export function childEnv(source: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name]) =>
        GIT_CONFIG_ENV_REGEX.test(name) ||
        !(SECRET_ENV_REGEX.test(name) || APP_ENV_REGEX.test(name))
    )
  ) as NodeJS.ProcessEnv;
}

export async function cloneRepository(
  root: string,
  url: string,
  folder?: string
) {
  if (!GIT_URL_REGEX.test(url)) {
    throw new Error(
      "URL inválida. Use https://... ou git@..., sem usuário/token na URL"
    );
  }
  const name =
    folder ??
    url
      .replace(TRAILING_SLASHES_REGEX, "")
      .split(REPO_PATH_REGEX)
      .at(-1)
      ?.replace(GIT_SUFFIX_REGEX, "") ??
    "";
  if (!FOLDER_REGEX.test(name)) {
    throw new Error("Nome de pasta inválido");
  }
  const target = await resolveInside(root, name);
  const exists = await stat(target).then(
    () => true,
    () => false
  );
  if (exists) {
    throw new Error(`A pasta "${name}" já existe`);
  }
  await new Promise<void>((resolve, reject) => {
    execFile(
      "git",
      ["clone", "--", url, target],
      {
        cwd: root,
        env: { ...childEnv(), GIT_TERMINAL_PROMPT: "0" },
        timeout: CLONE_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, _stdout, stderr) =>
        error
          ? reject(new Error(truncate(stderr || error.message, 2000)))
          : resolve()
    );
  });
  return { folder: name, ...(await listDir(root, name)) };
}

function killTree(pid: number) {
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
    }).on("error", () => undefined);
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // processo já terminou
  }
}

/**
 * Executa um comando no shell do sistema. A trava aqui é a APROVAÇÃO do
 * usuário, que vê o comando completo: um comando aprovado tem os mesmos
 * poderes do usuário e pode sair da pasta de trabalho.
 */
export async function runShell(
  root: string,
  command: string,
  relPath = ".",
  timeoutMs = 120_000
) {
  const cwd = await resolveInside(root, relPath);
  return new Promise<{
    exitCode: number | null;
    timedOut: boolean;
    output: string;
  }>((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      env: childEnv(),
      shell: true,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let timedOut = false;
    const collect = (chunk: string) => {
      // Mantém o final da saída, onde costumam estar os erros.
      output = (output + chunk).slice(-MAX_OUTPUT_CHARS);
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        killTree(child.pid);
      }
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, timedOut, output });
    });
  });
}

/** Regras pessoais de resposta, editáveis a qualquer momento. */
export async function readInstructions(root: string) {
  try {
    const text = await readFile(path.join(root, "INSTRUCOES.md"), "utf8");
    return truncate(text.trim(), 20_000);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      console.warn("[local] não foi possível ler INSTRUCOES.md:", error);
    }
    return "";
  }
}
