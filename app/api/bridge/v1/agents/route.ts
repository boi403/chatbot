import { handler, requireApiKey } from "@/lib/bridge/http";
import { listAgents } from "@/lib/bridge/queries";

export const GET = handler(async (request: Request) => {
  const { project } = await requireApiKey(request, "agents");
  const agents = await listAgents(project.id);
  return Response.json({
    agents: agents
      .filter((a) => !a.revokedAt)
      .map(({ tokenPrefix: _t, revokedAt: _r, ...a }) => a),
  });
});
