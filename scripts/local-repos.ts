/**
 * `pnpm local:repos`: baixa os repositórios de local.repos.json na pasta de
 * trabalho e indexa os textos (.md) para a busca do chat. Pode ser repetido:
 * não altera um repositório já clonado, apenas refaz o índice.
 *
 * - paths: baixa só estas pastas (para repositórios gigantes);
 * - index: pastas/arquivos .md que entram na busca.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  ensureKnowledgeSchema,
  getKnowledgeSql,
  parseDocument,
} from "../lib/local/knowledge";
import { getWorkspaceRoot } from "../lib/local/mode";
import { resolveInside } from "../lib/local/workspace";

const BATCH_SIZE = 500;

const configSchema = z.array(
  z.object({
    url: z.string().regex(/^(https:\/\/|git@)/),
    folder: z.string().regex(/^\w[\w.-]*$/),
    paths: z.array(z.string()).optional(),
    index: z.array(z.string()).optional(),
  })
);
type RepoConfig = z.infer<typeof configSchema>[number];

function git(args: string[], input?: string) {
  const { status, error } = spawnSync("git", args, {
    input,
    stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
  });
  if (error || status !== 0) {
    throw new Error(`Falha em: git ${args.join(" ")}`);
  }
}

function clone(repo: RepoConfig, target: string) {
  // core.longpaths: há caminhos longos demais para o padrão do Windows.
  const base = ["-c", "core.longpaths=true", "clone"];
  if (!repo.paths) {
    git([...base, "--", repo.url, target]);
    return;
  }
  git([
    ...base,
    "--depth",
    "1",
    "--filter=blob:none",
    "--no-checkout",
    "--",
    repo.url,
    target,
  ]);
  git(["-C", target, "config", "core.longpaths", "true"]);
  git(
    ["-C", target, "sparse-checkout", "set", "--no-cone", "--stdin"],
    `${repo.paths.join("\n")}\n`
  );
  git(["-C", target, "checkout"]);
}

async function* markdownFiles(target: string): AsyncGenerator<string> {
  if ((await stat(target)).isFile()) {
    yield target;
    return;
  }
  for (const entry of await readdir(target, { withFileTypes: true })) {
    // Pastas "_" e "." guardam auditorias e metadados, não textos finais.
    if (entry.name.startsWith("_") || entry.name.startsWith(".")) {
      continue;
    }
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      yield* markdownFiles(full);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      yield full;
    }
  }
}

async function indexRepo(root: string, repo: RepoConfig) {
  const sql = getKnowledgeSql();
  let files = 0;
  // Transação: o índice antigo continua valendo se algo falhar no meio.
  await sql.begin(async (tx) => {
    await tx`DELETE FROM local_search.chunk WHERE repo = ${repo.folder}`;
    let batch: Record<string, string | number | boolean>[] = [];
    const flush = async () => {
      if (batch.length === 0) {
        return;
      }
      await tx`
        INSERT INTO local_search.chunk
          (repo, path, line, title, revoked, version, source, content, tsv)
        SELECT ${repo.folder}, path, line, title, revoked, version, source, content,
          setweight(to_tsvector('portuguese', title), 'A') ||
          setweight(to_tsvector('portuguese', summary), 'B') ||
          setweight(to_tsvector('portuguese', content), 'C')
        FROM jsonb_to_recordset(${tx.json(batch)}) AS r(
          path text, line integer, title text, summary text, revoked boolean,
          version text, source text, content text)`;
      batch = [];
    };
    for (const entry of repo.index ?? []) {
      const start = await resolveInside(root, `${repo.folder}/${entry}`);
      for await (const file of markdownFiles(start)) {
        const relative = path.relative(root, file).split(path.sep).join("/");
        const text = (await readFile(file, "utf8")).replaceAll("\0", "");
        const { chunks, ...meta } = parseDocument(text, relative);
        for (const chunk of chunks) {
          batch.push({ path: relative, ...meta, ...chunk });
          if (batch.length >= BATCH_SIZE) {
            await flush();
          }
        }
        files += 1;
        if (files % 5000 === 0) {
          console.log(`[repos]   ${files} arquivos indexados...`);
        }
      }
    }
    await flush();
  });
  await sql`VACUUM ANALYZE local_search.chunk`;
  return files;
}

async function main() {
  const root = getWorkspaceRoot();
  const repos = configSchema.parse(
    JSON.parse(await readFile("local.repos.json", "utf8"))
  );
  await ensureKnowledgeSchema(getKnowledgeSql());
  for (const repo of repos) {
    const target = path.join(root, repo.folder);
    if (existsSync(target)) {
      console.log(`[repos] ${repo.folder}: já existe, mantido como está.`);
    } else {
      console.log(`[repos] ${repo.folder}: baixando...`);
      clone(repo, target);
    }
    if (repo.index) {
      console.log(`[repos] ${repo.folder}: indexando para a busca...`);
      const files = await indexRepo(root, repo);
      console.log(`[repos] ${repo.folder}: ${files} arquivos na busca.`);
    }
  }
  await getKnowledgeSql().end();
  console.log("[repos] Pronto. Inicie o chat com: pnpm local");
}

main().catch((error) => {
  console.error("[repos]", error instanceof Error ? error.message : error);
  process.exit(1);
});
