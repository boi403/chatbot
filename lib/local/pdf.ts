import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import type { Chunk } from "./knowledge";
import { resolveInside } from "./workspace";

/** Pasta dos PDFs anexados na conversa ou copiados pelo usuário. */
export const DOCUMENTS_FOLDER = "documentos";
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

const MAX_PAGES_PER_READ = 30;
const MAX_READ_CHARS = 60_000;
const MAX_MATCHES = 40;
const MAX_CHUNK_CHARS = 3000;
const MAX_CACHED_FILES = 5;
const SNIPPET_RADIUS = 200;
const ATTACHMENT_PROTOCOL = "workspace:";

const DOT_LEADER_REGEX = /\.{6,}/g;
const WHITESPACE_REGEX = /\s+/g;
const UNSAFE_NAME_REGEX = /[^\p{L}\p{N}._ -]+/gu;
const PDF_EXTENSION_REGEX = /\.pdf$/i;
const EDGE_REGEX = /^[. ]+|[. ]+$/g;
const HAS_TEXT_REGEX = /[\p{L}\p{N}]/u;

/** Texto de cada página. Página sem texto (imagem) vira string vazia. */
export async function extractPdfPages(data: Uint8Array) {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // Cópia: o pdf.js assume a posse do buffer recebido.
    pdf = await getDocumentProxy(new Uint8Array(data), { verbosity: 0 });
  } catch (error) {
    if ((error as Error)?.name === "PasswordException") {
      throw new Error("PDF protegido por senha. Salve uma cópia sem senha.");
    }
    throw new Error("PDF inválido ou corrompido");
  }
  try {
    const { text } = await extractText(pdf, { mergePages: false });
    return text.map((page) => {
      const clean = page
        .replaceAll("\0", "")
        .replace(DOT_LEADER_REGEX, " ... ")
        .trim();
      return HAS_TEXT_REGEX.test(clean) ? clean : "";
    });
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const cache = new Map<string, Promise<string[]>>();

async function loadPages(root: string, relPath: string) {
  if (!PDF_EXTENSION_REGEX.test(relPath)) {
    throw new Error("Não é um PDF; use workspaceRead");
  }
  const file = await resolveInside(root, relPath);
  const info = await stat(file);
  if (info.size > MAX_PDF_BYTES) {
    throw new Error("PDF grande demais (limite de 50 MB)");
  }
  // Evita reprocessar o mesmo PDF a cada intervalo de páginas pedido.
  const key = `${file}:${info.mtimeMs}:${info.size}`;
  let pages = cache.get(key);
  if (!pages) {
    pages = readFile(file).then(extractPdfPages);
    pages.catch(() => cache.delete(key));
    cache.set(key, pages);
    if (cache.size > MAX_CACHED_FILES) {
      cache.delete(cache.keys().next().value as string);
    }
  }
  return pages;
}

function scanNotice(pages: string[]) {
  const empty = pages.flatMap((page, index) => (page ? [] : [index + 1]));
  if (empty.length === 0) {
    return {};
  }
  return {
    pagesWithoutText: empty.slice(0, 100),
    warning:
      empty.length === pages.length
        ? "PDF escaneado (só imagens): não há texto para ler. É preciso passar OCR no arquivo."
        : "Algumas páginas não têm texto (imagem ou em branco) e não foram lidas.",
  };
}

export async function readPdf(
  root: string,
  relPath: string,
  startPage = 1,
  maxPages = 10
) {
  const pages = await loadPages(root, relPath);
  if (startPage > pages.length) {
    throw new Error(`O PDF tem apenas ${pages.length} páginas`);
  }
  const result: { page: number; text: string }[] = [];
  let size = 0;
  const last = Math.min(
    pages.length,
    startPage - 1 + Math.min(maxPages, MAX_PAGES_PER_READ)
  );
  for (let page = startPage; page <= last; page++) {
    const text = pages[page - 1].slice(0, MAX_READ_CHARS);
    if (result.length > 0 && size + text.length > MAX_READ_CHARS) {
      break;
    }
    size += text.length;
    result.push({ page, text });
  }
  const endPage = startPage - 1 + result.length;
  return {
    path: relPath,
    totalPages: pages.length,
    pages: result,
    nextPage: endPage < pages.length ? endPage + 1 : null,
    ...scanNotice(pages),
  };
}

export async function searchPdf(root: string, relPath: string, query: string) {
  const pages = await loadPages(root, relPath);
  const needle = query.replace(WHITESPACE_REGEX, " ").trim().toLowerCase();
  const matches: { page: number; text: string }[] = [];
  let truncated = false;
  for (const [index, page] of pages.entries()) {
    // Uma expressão pode estar quebrada entre duas linhas do PDF.
    const flat = page.replace(WHITESPACE_REGEX, " ");
    const at = flat.toLowerCase().indexOf(needle);
    if (at < 0) {
      continue;
    }
    if (matches.length >= MAX_MATCHES) {
      truncated = true;
      break;
    }
    matches.push({
      page: index + 1,
      text: flat.slice(
        Math.max(0, at - SNIPPET_RADIUS),
        at + needle.length + SNIPPET_RADIUS
      ),
    });
  }
  return {
    path: relPath,
    totalPages: pages.length,
    matches,
    truncated,
    ...scanNotice(pages),
  };
}

/** Trechos para o índice de busca; em PDFs, `line` guarda a página. */
export function pdfChunks(pages: string[]): Chunk[] {
  return pages.flatMap((text, index) => {
    const chunks: Chunk[] = [];
    let rest = text;
    while (rest.length > MAX_CHUNK_CHARS) {
      const newline = rest.lastIndexOf("\n", MAX_CHUNK_CHARS);
      const cut = newline > 0 ? newline : MAX_CHUNK_CHARS;
      chunks.push({ line: index + 1, content: rest.slice(0, cut) });
      rest = rest.slice(cut);
    }
    return rest ? [...chunks, { line: index + 1, content: rest }] : chunks;
  });
}

/** Salva o PDF anexado sem nunca sobrescrever um arquivo existente. */
export async function savePdfAttachment(
  root: string,
  originalName: string,
  data: Uint8Array
) {
  const pages = await extractPdfPages(data);
  const base =
    originalName
      .replace(PDF_EXTENSION_REGEX, "")
      .normalize("NFC")
      .replace(UNSAFE_NAME_REGEX, "_")
      .slice(0, 100)
      .replace(EDGE_REGEX, "") || "documento";
  await mkdir(path.join(root, DOCUMENTS_FOLDER), { recursive: true });
  for (let attempt = 1; attempt < 1000; attempt++) {
    const suffix = attempt === 1 ? "" : `-${attempt}`;
    const relPath = `${DOCUMENTS_FOLDER}/${base}${suffix}.pdf`;
    const target = await resolveInside(root, relPath);
    try {
      await writeFile(target, data, { flag: "wx" });
      return { path: relPath, totalPages: pages.length, ...scanNotice(pages) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      const same = await readFile(target);
      if (same.equals(data)) {
        return {
          path: relPath,
          totalPages: pages.length,
          ...scanNotice(pages),
        };
      }
    }
  }
  throw new Error("Já existem muitos arquivos com este nome");
}

export function attachmentUrl(relPath: string) {
  return `${ATTACHMENT_PROTOCOL}${encodeURIComponent(relPath)}`;
}

/** Caminho do PDF local anexado, ou null se for outro tipo de anexo. */
export function attachmentPath(url: string) {
  if (!url.startsWith(ATTACHMENT_PROTOCOL)) {
    return null;
  }
  try {
    return decodeURIComponent(url.slice(ATTACHMENT_PROTOCOL.length));
  } catch {
    return null;
  }
}
