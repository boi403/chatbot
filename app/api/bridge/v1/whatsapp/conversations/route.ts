import { handler, notFound, requireApiKey } from "@/lib/bridge/http";
import {
  getWhatsAppAccountInProject,
  listConversations,
} from "@/lib/bridge/queries";

export const GET = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "whatsapp:read");
  const { searchParams } = new URL(request.url);
  const accountId = searchParams.get("accountId") ?? "";
  const limit = Math.min(Number(searchParams.get("limit") ?? 50) || 50, 200);
  const account = await getWhatsAppAccountInProject(
    accountId,
    project.id
  ).catch(() => null);
  if (!account) {
    throw notFound("Conta WhatsApp");
  }
  return Response.json({
    conversations: await listConversations(account.id, limit),
  });
});
