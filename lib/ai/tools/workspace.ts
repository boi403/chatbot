import { tool } from "ai";
import { z } from "zod";
import { searchKnowledge } from "@/lib/local/knowledge";
import { readPdf, searchPdf } from "@/lib/local/pdf";
import {
  cloneRepository,
  editTextFile,
  listDir,
  readTextFile,
  runShell,
  searchText,
  writeTextFiles,
} from "@/lib/local/workspace";

export const workspaceToolNames = [
  "workspaceList",
  "workspaceRead",
  "workspaceReadPdf",
  "workspaceSearch",
  "workspaceKnowledge",
  "workspaceWrite",
  "workspaceEdit",
  "workspaceClone",
  "workspaceRun",
] as const;

const relativePath = z
  .string()
  .min(1)
  .max(500)
  .describe(
    "Caminho relativo à pasta de trabalho, ex.: meu-projeto/src/app.ts"
  );

/** Devolve o erro ao modelo para que ele possa corrigir e tentar de novo. */
async function attempt<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Falha" };
  }
}

/** Leitura é automática; tudo que altera a máquina exige aprovação. */
export const workspaceTools = ({
  root,
  enabled,
}: {
  root: string;
  enabled: boolean;
}) => {
  const guarded = <T>(action: () => Promise<T>) =>
    enabled
      ? attempt(action)
      : Promise.resolve({ error: "Disponível apenas com `pnpm local`." });

  return {
    workspaceList: tool({
      description:
        "Lista arquivos e pastas da pasta de trabalho na máquina do usuário. Cada repositório é uma subpasta.",
      inputSchema: z.object({ path: relativePath.default(".") }),
      execute: ({ path }) => guarded(() => listDir(root, path)),
    }),

    workspaceRead: tool({
      description:
        "Lê um arquivo de texto da pasta de trabalho. Para PDF use workspaceReadPdf.",
      inputSchema: z.object({
        path: relativePath,
        startLine: z.number().int().min(1).default(1),
        maxLines: z.number().int().min(1).max(2000).default(1000),
      }),
      execute: ({ path, startLine, maxLines }) =>
        guarded(() => readTextFile(root, path, startLine, maxLines)),
    }),

    workspaceReadPdf: tool({
      description:
        "Lê o texto de um PDF da pasta de trabalho, por páginas. Com query, devolve só as páginas que contêm a expressão exata: use em PDFs longos e depois leia as páginas encontradas.",
      inputSchema: z.object({
        path: relativePath.describe("Caminho do PDF, ex.: documentos/lei.pdf"),
        startPage: z.number().int().min(1).default(1),
        maxPages: z.number().int().min(1).max(30).default(10),
        query: z.string().min(2).max(200).optional(),
      }),
      execute: ({ path, startPage, maxPages, query }) =>
        guarded<
          | Awaited<ReturnType<typeof readPdf>>
          | Awaited<ReturnType<typeof searchPdf>>
        >(() =>
          query
            ? searchPdf(root, path, query)
            : readPdf(root, path, startPage, maxPages)
        ),
    }),

    workspaceSearch: tool({
      description:
        "Procura um texto exato (sem diferenciar maiúsculas) nos arquivos da pasta de trabalho.",
      inputSchema: z.object({
        query: z.string().min(2).max(200),
        path: relativePath
          .default(".")
          .describe("Subpasta onde procurar, ex.: meu-projeto"),
      }),
      execute: ({ query, path }) =>
        guarded(() => searchText(root, query, path)),
    }),

    workspaceKnowledge: tool({
      description:
        "Busca por relevância no acervo indexado (Constituição, leis federais, jurisprudência, instruções normativas da Receita e PDFs da pasta documentos). Todos os termos precisam aparecer no trecho: use de 2 a 5 palavras do vocabulário legal, com acentos, e o número da norma com ponto quando souber. Ex.: 'Lei 8.078 desistir contrato', 'Lei 10.406 prescreve reparação civil'. Aspas procuram a expressão exata. Refaça com outros termos se o resultado não responder.",
      inputSchema: z.object({
        query: z.string().min(2).max(300),
        repo: z
          .string()
          .max(100)
          .optional()
          .describe(
            "Pasta do repositório, ex.: leis. Omita para buscar em todos"
          ),
      }),
      execute: ({ query, repo }) => guarded(() => searchKnowledge(query, repo)),
    }),

    workspaceWrite: tool({
      description:
        "Cria arquivos (ou substitui por inteiro) na máquina do usuário. Requer aprovação. Envie o conteúdo completo.",
      inputSchema: z.object({
        files: z
          .array(z.object({ path: relativePath, content: z.string() }))
          .min(1)
          .max(30),
      }),
      needsApproval: true,
      execute: ({ files }) => guarded(() => writeTextFiles(root, files)),
    }),

    workspaceEdit: tool({
      description:
        "Troca um trecho de um arquivo existente. Requer aprovação. oldText precisa ser idêntico ao arquivo e aparecer uma única vez.",
      inputSchema: z.object({
        path: relativePath,
        oldText: z.string().min(1),
        newText: z.string(),
      }),
      needsApproval: true,
      execute: ({ path, oldText, newText }) =>
        guarded(() => editTextFile(root, path, oldText, newText)),
    }),

    workspaceClone: tool({
      description:
        "Clona um repositório Git (inteiro) na pasta de trabalho. Requer aprovação. Repositórios privados usam o login do Git já configurado na máquina.",
      inputSchema: z.object({
        url: z.string().max(500),
        folder: z.string().max(100).optional(),
      }),
      needsApproval: true,
      execute: ({ url, folder }) =>
        guarded(() => cloneRepository(root, url, folder)),
    }),

    workspaceRun: tool({
      description:
        "Executa um comando no terminal da máquina do usuário (testes, build, scripts, git). Requer aprovação. Não use para processos que não terminam, como servidores de desenvolvimento.",
      inputSchema: z.object({
        command: z.string().min(1).max(4000),
        path: relativePath
          .default(".")
          .describe("Pasta onde executar, ex.: meu-projeto"),
        timeoutSeconds: z.number().int().min(1).max(600).default(120),
      }),
      needsApproval: true,
      execute: ({ command, path, timeoutSeconds }) =>
        guarded(() => runShell(root, command, path, timeoutSeconds * 1000)),
    }),
  };
};
