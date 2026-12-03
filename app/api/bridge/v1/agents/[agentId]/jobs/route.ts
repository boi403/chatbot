import { handler, notFound, parseBody, requireApiKey } from "@/lib/bridge/http";
import { createJobSchema, createValidatedJob } from "@/lib/bridge/jobs";
import { getAgentInProject } from "@/lib/bridge/queries";

type Params = { params: Promise<{ agentId: string }> };

/** Enfileira um job para um agente (computador) do mesmo projeto. */
export const POST = handler(async (request: Request, { params }: Params) => {
  const { project, key } = await requireApiKey(request, "agents");
  const { agentId } = await params;
  const agent = await getAgentInProject(agentId, project.id).catch(() => null);
  if (!agent) {
    throw notFound("Agente");
  }
  const body = await parseBody(request, createJobSchema);
  const job = await createValidatedJob({
    agent,
    type: body.type,
    payload: body.payload,
    requestedBy: `api:${key.id}`,
  });
  return Response.json({ job }, { status: 201 });
});
