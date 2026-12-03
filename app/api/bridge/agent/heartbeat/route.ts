import { z } from "zod";
import { handler, parseBody, requireAgent } from "@/lib/bridge/http";
import { recordAgentHeartbeat } from "@/lib/bridge/queries";

const schema = z.object({
  hostname: z.string().max(255).optional(),
  platform: z.string().max(64).optional(),
  capabilities: z
    .object({
      jobTypes: z.array(z.string().max(64)).max(50),
      commands: z.array(z.string().max(64)).max(200).optional(),
      workspaces: z.array(z.string().max(64)).max(100).optional(),
      version: z.string().max(32).optional(),
    })
    .optional(),
});

export const POST = handler(async (request: Request) => {
  const agent = await requireAgent(request);
  const body = await parseBody(request, schema);
  await recordAgentHeartbeat(agent.id, body);
  return Response.json({ ok: true, agentId: agent.id, name: agent.name });
});
