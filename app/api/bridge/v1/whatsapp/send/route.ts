import { z } from "zod";
import {
  BridgeHttpError,
  handler,
  notFound,
  parseBody,
  requireApiKey,
} from "@/lib/bridge/http";
import { getWhatsAppAccountInProject } from "@/lib/bridge/queries";
import { sendWhatsAppText } from "@/lib/whatsapp/service";

const schema = z.object({
  accountId: z.string().uuid(),
  to: z.string().min(8).max(32),
  text: z.string().min(1).max(4096),
});

export const POST = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "whatsapp:send");
  const body = await parseBody(request, schema);
  const account = await getWhatsAppAccountInProject(body.accountId, project.id);
  if (!account) {
    throw notFound("Conta WhatsApp");
  }
  try {
    const result = await sendWhatsAppText({
      account,
      to: body.to,
      text: body.text,
      source: `api:${project.id}`,
    });
    return Response.json({
      ok: true,
      conversationId: result.conversationId,
      messageId: result.messageId,
      providerMessageId: result.providerMessageId,
    });
  } catch (error) {
    throw new BridgeHttpError(
      502,
      "provider_error",
      error instanceof Error ? error.message : "Falha no provedor WhatsApp"
    );
  }
});
