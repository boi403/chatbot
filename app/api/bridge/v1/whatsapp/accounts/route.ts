import { handler, requireApiKey } from "@/lib/bridge/http";
import { listWhatsAppAccounts } from "@/lib/bridge/queries";

export const GET = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "whatsapp:read");
  const accounts = await listWhatsAppAccounts(project.id);
  return Response.json({
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name,
      provider: a.provider,
      active: a.active,
      aiAutoReply: a.aiAutoReply,
    })),
  });
});
