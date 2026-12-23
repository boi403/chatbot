import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { isTrustedLocalRequest } from "../../lib/local/mode";
import {
  childEnv,
  cloneRepository,
  editTextFile,
  listDir,
  readTextFile,
  resolveInside,
  runShell,
  searchText,
  writeTextFiles,
} from "../../lib/local/workspace";

let base: string;
let root: string;

before(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "chatbot-ws-"));
  root = path.join(base, "ws");
  await mkdir(root);
  await writeFile(path.join(base, "fora.txt"), "segredo");
});

after(() => rm(base, { recursive: true, force: true }));

test("bloqueia caminhos fora da pasta e arquivos sensíveis", async () => {
  for (const bad of [
    "../fora.txt",
    "a/../../fora.txt",
    "a\\..\\..\\fora.txt",
    "/etc/passwd",
    "C:\\Windows\\win.ini",
    "p/.git/hooks/pre-commit",
    "p/.GIT/config",
    "p/.env",
    "p/.ENV.local",
    "p/.env.",
    "p/.env::$DATA",
    "id_rsa",
    "certs/server.key",
  ]) {
    await assert.rejects(resolveInside(root, bad), Error, bad);
  }
  await resolveInside(root, "p/.env.example");
  await resolveInside(root, "novo/dir/arquivo.ts");
});

test(
  "bloqueia symlinks para fora ou para segredos",
  {
    skip: process.platform === "win32",
  },
  async () => {
    await symlink(base, path.join(root, "link"));
    await assert.rejects(readTextFile(root, "link/fora.txt"));
    await assert.rejects(
      writeTextFiles(root, [{ path: "link/novo.txt", content: "x" }])
    );
    await writeFile(path.join(root, ".env"), "TOKEN=1");
    await symlink(path.join(root, ".env"), path.join(root, "inocente.txt"));
    await assert.rejects(readTextFile(root, "inocente.txt"));
  }
);

test("grava, lê, edita, lista e procura", async () => {
  await writeTextFiles(root, [
    { path: "app/a.txt", content: "um\ndois\ntrês" },
    { path: "app/b.txt", content: "x x" },
  ]);
  const read = await readTextFile(root, "app/a.txt", 2, 1);
  assert.equal(read.content, "dois");
  assert.equal(read.totalLines, 3);

  await editTextFile(root, "app/a.txt", "dois", "$& custa R$1");
  assert.equal(
    await readFile(path.join(root, "app/a.txt"), "utf8"),
    "um\n$& custa R$1\ntrês"
  );
  await assert.rejects(editTextFile(root, "app/b.txt", "x", "y"), /2 vezes/);

  assert.deepEqual((await listDir(root, "app")).entries, ["a.txt", "b.txt"]);
  assert.deepEqual((await searchText(root, "CUSTA")).matches, [
    { file: "app/a.txt", line: 2, text: "$& custa R$1" },
  ]);
});

test("preserva CRLF ao editar", async () => {
  await writeFile(path.join(root, "win.txt"), "a\r\nb\r\nc");
  await editTextFile(root, "win.txt", "a\nb", "a\nB");
  assert.equal(
    await readFile(path.join(root, "win.txt"), "utf8"),
    "a\r\nB\r\nc"
  );
});

test("não grava nada se um dos arquivos for inválido", async () => {
  await assert.rejects(
    writeTextFiles(root, [
      { path: "parcial.txt", content: "x" },
      { path: "../fora.txt", content: "x" },
    ])
  );
  await assert.rejects(readTextFile(root, "parcial.txt"));
});

test("executa comandos, reporta falha e encerra no timeout", async () => {
  const ok = await runShell(root, 'node -e "console.log(6*7)"');
  assert.deepEqual([ok.exitCode, ok.output.trim()], [0, "42"]);
  assert.equal((await runShell(root, 'node -e "process.exit(3)"')).exitCode, 3);

  const started = Date.now();
  const slow = await runShell(
    root,
    'node -e "setTimeout(()=>{},20000)"',
    ".",
    500
  );
  assert.equal(slow.timedOut, true);
  assert.ok(Date.now() - started < 5000);
});

test("não repassa segredos do chat aos comandos", () => {
  const env = childEnv({
    PATH: "/bin",
    AUTH_SECRET: "a",
    AI_GATEWAY_API_KEY: "b",
    POSTGRES_URL: "c",
    NODE_ENV: "development",
    GIT_CONFIG_KEY_0: "core.longpaths",
  });
  assert.deepEqual(env, { PATH: "/bin", GIT_CONFIG_KEY_0: "core.longpaths" });
});

test("clone rejeita URLs perigosas", async () => {
  for (const url of [
    "ext::sh -c id",
    "--upload-pack=id",
    "file:///etc",
    "https://user:token@github.com/a/b",
  ]) {
    await assert.rejects(cloneRepository(root, url), /URL inválida/);
  }
  await assert.rejects(
    cloneRepository(root, "https://github.com/a/b", "../x"),
    /pasta inválido/
  );
});

test("só aceita requisições do próprio localhost", () => {
  const trusted = (headers: Record<string, string>) =>
    isTrustedLocalRequest({ headers: new Headers(headers) } as Request);
  assert.ok(
    trusted({ host: "localhost:3000", origin: "http://localhost:3000" })
  );
  assert.ok(trusted({ host: "127.0.0.1:3000" }));
  assert.ok(
    !trusted({ host: "evil.com:3000", origin: "http://evil.com:3000" })
  );
  assert.ok(
    !trusted({ host: "localhost:3000", origin: "http://localhost:5173" })
  );
  assert.ok(!trusted({ host: "localhost:3000", origin: "null" }));
});
