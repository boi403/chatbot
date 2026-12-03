import "server-only";

import { generateText, Output, stepCountIs, type ToolSet } from "ai";
import { z } from "zod";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";
import { getLanguageModel } from "@/lib/ai/providers";
import type { WhatsAppMessage } from "@/lib/db/schema";

const HANDOFF_TOKEN = "[HANDOFF]";

export function getBridgeModelId() {
  return process.env.BRIDGE_AI_MODEL || DEFAULT_CHAT_MODEL;
}

export const defaultWhatsAppSystemPrompt = `Você é um atendente virtual educado e objetivo que responde clientes pelo WhatsApp em português do Brasil.
Regras:
- Respostas curtas (até 3 parágrafos curtos), sem markdown pesado.
- Nunca invente preços, prazos, políticas ou dados que não foram informados.
- Se não souber, diga que vai verificar com a equipe.
- Se o cliente pedir para falar com um humano, estiver irritado, ou o assunto exigir decisão humana (reembolso, reclamação grave, negociação), responda com uma frase curta avisando que vai transferir e termine a mensagem com ${HANDOFF_TOKEN}.`;

export async function generateWhatsAppReply(input: {
  systemPrompt?: string | null;
  history: WhatsAppMessage[];
  /** Ferramentas opcionais (ex.: reservas). Sem elas o comportamento é o de antes. */
  tools?: ToolSet;
  extraSystem?: string;
}) {
  const messages = input.history
    .filter((m) => m.text)
    .map((m) => ({
      role: m.direction === "in" ? ("user" as const) : ("assistant" as const),
      content: m.text as string,
    }));

  if (messages.length === 0 || messages.at(-1)?.role !== "user") {
    return null;
  }

  const { text } = await generateText({
    model: getLanguageModel(getBridgeModelId()),
    system: `${input.systemPrompt || defaultWhatsAppSystemPrompt}${input.extraSystem ? `\n${input.extraSystem}` : ""}\n\nSe precisar transferir para humano, inclua ${HANDOFF_TOKEN} no final.`,
    messages,
    maxOutputTokens: 600,
    ...(input.tools ? { tools: input.tools, stopWhen: stepCountIs(4) } : {}),
  });

  const handoff = text.includes(HANDOFF_TOKEN);
  return { text: text.replaceAll(HANDOFF_TOKEN, "").trim(), handoff };
}

export const codeGenerationSchema = z.object({
  language: z.string().describe("Linguagem do código, ex.: typescript, python"),
  files: z
    .array(
      z.object({
        path: z.string().describe("Caminho relativo do arquivo"),
        content: z.string().describe("Conteúdo completo do arquivo"),
      })
    )
    .min(1),
  instructions: z
    .string()
    .describe("Como instalar/executar/testar, em português"),
});

export type GeneratedCode = z.infer<typeof codeGenerationSchema>;

const codeSystemPrompt = `Você é um engenheiro de software sênior. Gere código completo, executável e seguro.
- Nunca coloque segredos no código: use variáveis de ambiente.
- Trate erros e valide entradas.
- Prefira bibliotecas padrão; só adicione dependências quando necessário e liste-as nas instruções.
- Caminhos de arquivo sempre relativos e sem "..".`;

/** Geração de texto livre ou de código estruturado (multi-arquivo). */
export async function generateForBridge(input: {
  prompt: string;
  mode: "text" | "code";
  language?: string;
  system?: string;
  context?: string;
}) {
  const model = getLanguageModel(getBridgeModelId());
  const prompt = input.context
    ? `${input.prompt}\n\nContexto do projeto:\n${input.context}`
    : input.prompt;

  if (input.mode === "code") {
    const { output } = await generateText({
      model,
      system: `${codeSystemPrompt}${input.language ? `\nLinguagem preferida: ${input.language}.` : ""}${input.system ? `\n${input.system}` : ""}`,
      prompt,
      output: Output.object({ schema: codeGenerationSchema }),
    });
    return { mode: "code" as const, ...output };
  }

  const { text, usage } = await generateText({
    model,
    system: input.system,
    prompt,
  });
  return { mode: "text" as const, text, usage };
}
