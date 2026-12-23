import postgres from "postgres";

/**
 * Busca em textos longos (leis, manuais) com o full-text search do Postgres
 * em português. Fica num schema próprio, fora das migrações do chat.
 */

const MIN_CHUNK_CHARS = 1000;
const MAX_CHUNK_CHARS = 3000;
const MAX_LINE_CHARS = 6000;
const MAX_RESULTS = 10;
const MAX_PER_DOCUMENT = 3;
const CANDIDATES = 80;

const ARTICLE_REGEX = /^["“]?\**Art\.?\s*\d/i;
const FRONT_MATTER_FIELD_REGEX = /^([a-z_]+):\s*"?(.*?)"?\s*(?:#.*)?$/;
const HAS_TEXT_REGEX = /[\p{L}\p{N}]/u;
const WORD_REGEX = /[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu;

export type Chunk = { line: number; content: string };

export type ParsedDocument = {
  title: string;
  summary: string;
  revoked: boolean;
  version: string;
  source: string;
  chunks: Chunk[];
};

/** Lê o cabeçalho YAML (se houver) e divide o corpo por artigos/parágrafos. */
export function parseDocument(text: string, fallback: string): ParsedDocument {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const fields: Record<string, string> = {};
  let bodyStart = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      for (const line of lines.slice(1, end)) {
        const match = FRONT_MATTER_FIELD_REGEX.exec(line);
        if (match) {
          fields[match[1]] = match[2];
        }
      }
      bodyStart = end + 1;
    }
  }

  const chunks: Chunk[] = [];
  let buffer: string[] = [];
  let size = 0;
  let start = bodyStart + 1;
  const flush = () => {
    const content = buffer.join("\n").trim();
    if (HAS_TEXT_REGEX.test(content)) {
      chunks.push({ line: start, content });
    }
    buffer = [];
    size = 0;
  };
  for (let index = bodyStart; index < lines.length; index++) {
    const line = lines[index];
    const breaksHere =
      size + line.length > MAX_CHUNK_CHARS ||
      (size > MIN_CHUNK_CHARS && ARTICLE_REGEX.test(line));
    if (breaksHere) {
      flush();
    }
    if (buffer.length === 0) {
      start = index + 1;
    }
    for (
      let from = MAX_LINE_CHARS;
      from < line.length;
      from += MAX_LINE_CHARS
    ) {
      buffer.push(line.slice(from - MAX_LINE_CHARS, from));
      flush();
      start = index + 1;
    }
    const tail = line.slice(
      Math.floor(Math.max(line.length - 1, 0) / MAX_LINE_CHARS) * MAX_LINE_CHARS
    );
    buffer.push(tail);
    size += tail.length + 1;
  }
  flush();

  return {
    title: fields.titulo || fallback,
    summary: fields.ementa ?? "",
    revoked: fields.revogada === "true",
    version: fields.versao_texto ?? "",
    source: fields.fonte ?? "",
    chunks,
  };
}

const globalForSql = globalThis as typeof globalThis & {
  localKnowledgeSql?: postgres.Sql;
};

export function getKnowledgeSql() {
  // Reaproveita a conexão entre recargas do servidor de desenvolvimento.
  globalForSql.localKnowledgeSql ??= postgres(process.env.POSTGRES_URL ?? "", {
    max: 2,
    onnotice: () => undefined,
  });
  return globalForSql.localKnowledgeSql;
}

export async function ensureKnowledgeSchema(sql: postgres.Sql) {
  await sql`CREATE SCHEMA IF NOT EXISTS local_search`;
  await sql`
    CREATE TABLE IF NOT EXISTS local_search.chunk (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      repo text NOT NULL,
      path text NOT NULL,
      line integer NOT NULL,
      title text NOT NULL,
      revoked boolean NOT NULL,
      version text NOT NULL,
      source text NOT NULL,
      content text NOT NULL,
      tsv tsvector NOT NULL
    )`;
  await sql`CREATE INDEX IF NOT EXISTS chunk_tsv_idx ON local_search.chunk USING gin (tsv)`;
  await sql`CREATE INDEX IF NOT EXISTS chunk_repo_idx ON local_search.chunk (repo)`;
}

type Row = {
  path: string;
  line: number;
  title: string;
  revoked: boolean;
  version: string;
  source: string;
  content: string;
};

function runSearch(sql: postgres.Sql, tsquery: string, repo?: string) {
  return sql<Row[]>`
    SELECT path, line, title, revoked, version, source, content
    FROM local_search.chunk, websearch_to_tsquery('portuguese', ${tsquery}) q
    WHERE tsv @@ q ${repo ? sql`AND repo = ${repo}` : sql``}
    ORDER BY ts_rank_cd(tsv, q, 1) * (CASE WHEN revoked THEN 0.5 ELSE 1 END) DESC
    LIMIT ${CANDIDATES}`;
}

export async function searchKnowledge(query: string, repo?: string) {
  const sql = getKnowledgeSql();
  const [{ ready }] = await sql<{ ready: boolean }[]>`
    SELECT to_regclass('local_search.chunk') IS NOT NULL AS ready`;
  if (!ready) {
    throw new Error(
      "Acervo não indexado. Rode `pnpm local:repos` no terminal."
    );
  }
  let rows: Row[] = await runSearch(sql, query, repo);
  let matchedAllTerms = true;
  if (rows.length === 0) {
    const words = query.match(WORD_REGEX) ?? [];
    rows = await runSearch(sql, words.join(" OR "), repo);
    matchedAllTerms = false;
  }

  const perDocument = new Map<string, number>();
  const results: (Omit<Row, "line"> & { line?: number; page?: number })[] = [];
  for (const row of rows) {
    const count = perDocument.get(row.path) ?? 0;
    if (count < MAX_PER_DOCUMENT && results.length < MAX_RESULTS) {
      perDocument.set(row.path, count + 1);
      const { line, ...rest } = row;
      // Em PDFs a coluna line guarda o número da página.
      results.push(
        row.path.toLowerCase().endsWith(".pdf")
          ? { ...rest, page: line }
          : { ...rest, line }
      );
    }
  }
  return { matchedAllTerms, results };
}
