import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument } from "../../lib/local/knowledge";

test("lê o cabeçalho e aponta a linha original do trecho", () => {
  const filler = "x".repeat(1200);
  const doc = parseDocument(
    [
      "---",
      'titulo: "Lei nº 1"',
      'ementa: "Dispõe sobre algo."',
      "revogada: true",
      'versao_texto: "compilado"',
      'fonte: "https://exemplo.gov.br/?urn=urn:lex:br;1"',
      "---",
      "# Lei nº 1",
      filler,
      "**Art. 2º** Segundo artigo.",
    ].join("\r\n"),
    "arquivo.md"
  );
  assert.equal(doc.title, "Lei nº 1");
  assert.equal(doc.revoked, true);
  assert.equal(doc.version, "compilado");
  assert.equal(doc.source, "https://exemplo.gov.br/?urn=urn:lex:br;1");
  assert.deepEqual(
    doc.chunks.map((c) => c.line),
    [8, 10]
  );
  assert.equal(doc.chunks[1].content, "**Art. 2º** Segundo artigo.");
});

test("não perde texto ao dividir linhas enormes", () => {
  for (const length of [5999, 6000, 6001, 12_000, 15_000]) {
    const line = "abcdefghij".repeat(length / 10 + 1).slice(0, length);
    const doc = parseDocument(line, "sem-titulo.md");
    assert.equal(doc.title, "sem-titulo.md");
    assert.equal(doc.chunks.map((c) => c.content).join(""), line);
  }
});
