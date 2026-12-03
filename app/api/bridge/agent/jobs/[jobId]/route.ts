import { z } from "zod";
import { emitBridgeEvent } from "@/lib/bridge/events";
import { handler, notFound, parseBody, requireAgent } from "@/lib/bridge/http";
import { finishAgentJob } from "@/lib/bridge/queries";

type Params = { params: Promise<{ jobId: string }> };

const schema = z.object({
  status: z.enum(["succeeded", "failed"]),
  result: z.unknown().optional(),
  error: z.string().max(10_000).optional(),
});

/** O agente reporta o resultado do job que ele reservou. */
export const POST = handler(async (request: Request, { params }: Params) => {
  const agent = await requireAgent(request);
  const { jobId } = await params;
  const body = await parseBody(request, schema);
  const job = await finishAgentJob({ jobId, agentId: agent.id, ...body }).catch(
    () => null
  );
  if (!job) {
    throw notFound("Job em execução");
  }
  await emitBridgeEvent(agent.projectId, "agent.job.finished", {
    jobId: job.id,
    agentId: agent.id,
    type: job.type,
    status: job.status,
    error: job.error,
  });
  return Response.json({ ok: true });
});
