import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  attachmentPath,
  attachmentUrl,
  pdfChunks,
  readPdf,
  savePdfAttachment,
  searchPdf,
} from "../../lib/local/pdf";
import { readTextFile } from "../../lib/local/workspace";
import { makePdf } from "../make-pdf";

let root: string;
before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "chatbot-pdf-"));
});
after(() => rm(root, { recursive: true, force: true }));

test("lê por páginas e informa se há mais", async () => {
  await writeFile(
    path.join(root, "a.pdf"),
    makePdf(["Primeira pagina", "Multa de dez por cento", "Fim"])
  );
  const first = await readPdf(root, "a.pdf", 1, 2);
  assert.equal(first.totalPages, 3);
  assert.equal(first.nextPage, 3);
  assert.deepEqual(first.pages[1], { page: 2, text: "Multa de dez por cento" });
  assert.equal((await readPdf(root, "a.pdf", 3)).nextPage, null);
  await assert.rejects(readPdf(root, "a.pdf", 4), /apenas 3 páginas/);

  const found = await searchPdf(root, "a.pdf", "MULTA  de dez");
  assert.deepEqual(
    found.matches.map((m) => m.page),
    [2]
  );
});

test("avisa sobre PDF sem texto em vez de devolver vazio", async () => {
  await writeFile(path.join(root, "scan.pdf"), makePdf(["", ""]));
  const result = await readPdf(root, "scan.pdf");
  assert.match(result.warning ?? "", /OCR/);
  assert.deepEqual(result.pagesWithoutText, [1, 2]);
});

test("rejeita arquivo inválido, outros tipos e caminhos externos", async () => {
  await writeFile(path.join(root, "falso.pdf"), "não sou um pdf");
  await assert.rejects(readPdf(root, "falso.pdf"), /inválido/);
  await assert.rejects(readPdf(root, "notas.txt"), /Não é um PDF/);
  await assert.rejects(readPdf(root, "../a.pdf"));
  await assert.rejects(readTextFile(root, "a.pdf"), /binário/);
});

test("anexo não sobrescreve nem sai da pasta documentos", async () => {
  const one = makePdf(["um"]);
  const names = [
    (await savePdfAttachment(root, "Lei nº 1.pdf", one)).path,
    (await savePdfAttachment(root, "Lei nº 1.pdf", makePdf(["dois"]))).path,
    (await savePdfAttachment(root, "Lei nº 1.pdf", one)).path,
    (await savePdfAttachment(root, "../../fora.pdf", one)).path,
  ];
  assert.deepEqual(names, [
    "documentos/Lei nº 1.pdf",
    "documentos/Lei nº 1-2.pdf",
    "documentos/Lei nº 1.pdf",
    "documentos/_.._fora.pdf",
  ]);
  assert.equal((await readdir(path.join(root, "documentos"))).length, 3);
  assert.equal(attachmentPath(attachmentUrl(names[0])), names[0]);
  assert.equal(attachmentPath("https://exemplo.com/a.pdf"), null);
});

test("divide páginas longas sem perder texto e mantém a página", () => {
  const long = "linha de texto\n".repeat(600);
  const chunks = pdfChunks(["curta", "", long]);
  assert.equal(chunks[0].line, 1);
  assert.ok(chunks.slice(1).every((c) => c.line === 3));
  assert.equal(
    chunks
      .slice(1)
      .map((c) => c.content)
      .join(""),
    long
  );
});
