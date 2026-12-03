import { handler, notFound, requireApiKey } from "@/lib/bridge/http";
import { getAgentJob } from "@/lib/bridge/queries";

type Params = { params: Promise<{ jobId: string }> };

/** Status/resultado de um job. Faça polling até status != pending/running. */
export const GET = handler(async (request: Request, { params }: Params) => {
  const { project } = await requireApiKey(request, "agents");
  const { jobId } = await params;
  const found = await getAgentJob(jobId).catch(() => null);
  if (!found || found.projectId !== project.id) {
    throw notFound("Job");
  }
  return Response.json({ job: found.job });
});
