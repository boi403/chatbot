import { z } from "zod";
import { handler, notFound, parseBody, requireApiKey } from "@/lib/bridge/http";
import {
  getConversation,
  getWhatsAppAccountInProject,
  listRecentMessages,
  setConversationAi,
} from "@/lib/bridge/queries";
import { normalizePhone } from "@/lib/whatsapp/providers";

type Params = { params: Promise<{ phone: string }> };

async function resolve(
  request: Request,
  params: Params["params"],
  scope: "whatsapp:read" | "whatsapp:send"
) {
  const { project } = await requireApiKey(request, scope);
  const { phone } = await params;
  const accountId = new URL(request.url).searchParams.get("accountId") ?? "";
  const account = await getWhatsAppAccountInProject(
    accountId,
    project.id
  ).catch(() => null);
  if (!account) {
    throw notFound("Conta WhatsApp");
  }
  const conversation = await getConversation(account.id, normalizePhone(phone));
  if (!conversation) {
    throw notFound("Conversa");
  }
  return conversation;
}

/** Histórico de mensagens da conversa (?accountId=...&limit=50). */
export const GET = handler(async (request: Request, { params }: Params) => {
  const conversation = await resolve(request, params, "whatsapp:read");
  const limit = Math.min(
    Number(new URL(request.url).searchParams.get("limit") ?? 50) || 50,
    200
  );
  const messages = await listRecentMessages(conversation.id, limit);
  return Response.json({
    conversation,
    messages: messages.map(({ raw: _raw, ...m }) => m),
  });
});

const patchSchema = z.object({ aiEnabled: z.boolean() });

/** Liga/desliga IA na conversa (handoff humano). */
export const PATCH = handler(async (request: Request, { params }: Params) => {
  const conversation = await resolve(request, params, "whatsapp:send");
  const body = await parseBody(request, patchSchema);
  await setConversationAi(conversation.id, body.aiEnabled);
  return Response.json({ ok: true, aiEnabled: body.aiEnabled });
});
