import { handler, requireAgent } from "@/lib/bridge/http";
import { claimNextAgentJob, recordAgentHeartbeat } from "@/lib/bridge/queries";

/**
 * Long-polling simples: o agente chama em loop. Funciona atrás de NAT/firewall
 * porque a conexão sempre parte do computador para o hub.
 */
const WAIT_MS = 20_000;
const STEP_MS = 1500;

export const maxDuration = 30;

export const POST = handler(async (request: Request) => {
  const agent = await requireAgent(request);
  await recordAgentHeartbeat(agent.id, {});

  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const job = await claimNextAgentJob(agent.id);
    if (job) {
      return Response.json({ job });
    }
    if (request.signal.aborted) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, STEP_MS));
  }
  return new Response(null, { status: 204 });
});
