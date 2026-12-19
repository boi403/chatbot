import "server-only";

import { getProjectById } from "@/lib/bridge/queries";
import {
  decideApproval,
  getCompanyAgentInProject,
  getCompanySettings,
  logActivity,
  setApprovalResult,
  wakeCompanyAgent,
} from "./queries";
import { executeTool, isToolName, type ToolContext } from "./tools";

/**
 * Decide um pedido de aprovação. Aprovado → executa a ação exatamente uma vez
 * (a transição pending→approved é atômica) e acorda o agente para ele ver o
 * resultado no próximo ciclo.
 */
export async function decideAndExecute(input: {
  approvalId: string;
  projectId: string;
  userId: string;
  decision: "approved" | "rejected";
}) {
  const approval = await decideApproval({
    approvalId: input.approvalId,
    projectId: input.projectId,
    decision: input.decision,
    decidedBy: `user:${input.userId}`,
  });
  if (!approval) {
    throw new Error("Pedido não está mais pendente (já decidido ou expirado).");
  }

  if (input.decision === "rejected") {
    await logActivity({
      projectId: input.projectId,
      agentId: approval.agentId,
      kind: "approval",
      title: `Dono recusou: ${approval.tool}`,
      detail: { approvalId: approval.id },
    });
    await wakeCompanyAgent(approval.agentId);
    return { status: "rejected" as const };
  }

  const [project, agent, settings] = await Promise.all([
    getProjectById(input.projectId),
    getCompanyAgentInProject(approval.agentId, input.projectId),
    getCompanySettings(input.projectId),
  ]);
  if (!project || !agent || !isToolName(approval.tool)) {
    await setApprovalResult(approval.id, "failed", {
      error: "Agente ou ferramenta não existe mais.",
    });
    throw new Error("Agente ou ferramenta não existe mais.");
  }

  const ctx: ToolContext = {
    project: { id: project.id, userId: project.userId, name: project.name },
    agent,
    runId: approval.runId,
    settings,
    state: { tainted: false, approvalsRequested: 0 },
  };

  try {
    const result = await executeTool(ctx, approval.tool, approval.args);
    const failed =
      typeof result === "object" &&
      result !== null &&
      Boolean((result as { error?: unknown }).error);
    await setApprovalResult(
      approval.id,
      failed ? "failed" : "executed",
      result
    );
    await logActivity({
      projectId: project.id,
      agentId: agent.id,
      kind: "approval",
      title: `${failed ? "Aprovado, mas falhou" : "Aprovado e executado"}: ${approval.tool}`,
      detail: { approvalId: approval.id },
    });
    return {
      status: failed ? ("failed" as const) : ("executed" as const),
      result,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await setApprovalResult(approval.id, "failed", { error: message });
    await logActivity({
      projectId: project.id,
      agentId: agent.id,
      kind: "error",
      title: `Aprovado, mas falhou: ${approval.tool} — ${message.slice(0, 200)}`,
    });
    return { status: "failed" as const, error: message };
  } finally {
    await wakeCompanyAgent(agent.id);
  }
}
