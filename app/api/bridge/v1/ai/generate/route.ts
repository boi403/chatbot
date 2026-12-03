import { z } from "zod";
import { generateForBridge } from "@/lib/bridge/ai";
import {
  BridgeHttpError,
  handler,
  parseBody,
  requireApiKey,
} from "@/lib/bridge/http";

export const maxDuration = 60;

const schema = z.object({
  prompt: z.string().min(1).max(20_000),
  mode: z.enum(["text", "code"]).default("text"),
  language: z.string().max(40).optional(),
  system: z.string().max(5000).optional(),
  context: z.string().max(50_000).optional(),
});

/** IA como serviço para outros projetos: texto livre ou código multi-arquivo. */
export const POST = handler(async (request: Request) => {
  await requireApiKey(request, "ai");
  const body = await parseBody(request, schema);
  try {
    return Response.json(await generateForBridge(body));
  } catch (error) {
    console.error("[bridge] falha na geração de IA", error);
    throw new BridgeHttpError(
      502,
      "ai_unavailable",
      "Falha ao chamar o modelo de IA. Verifique AI_GATEWAY_API_KEY/BRIDGE_AI_MODEL no servidor."
    );
  }
});
