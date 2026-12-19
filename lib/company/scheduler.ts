import "server-only";

import {
  claimDueAgents,
  expireApprovals,
  listEnabledCompanies,
} from "./queries";
import { generateWeeklyReport, isReportDue } from "./report";
import { type RunOutcome, runCompanyAgent } from "./runner";

function maxAgentsPerTick() {
  const value = Number(process.env.COMPANY_MAX_AGENTS_PER_TICK ?? 4);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 20) : 4;
}

/**
 * Um "tique" do agendador: expira aprovações vencidas, executa os agentes
 * vencidos (em paralelo, com trava por agente) e envia relatórios semanais
 * devidos. Seguro para chamar várias vezes ao mesmo tempo.
 */
export async function runSchedulerTick() {
  const started = Date.now();
  await expireApprovals();

  const agents = await claimDueAgents(maxAgentsPerTick());
  const settled = await Promise.allSettled(
    agents.map((agent) => runCompanyAgent(agent, "schedule"))
  );
  const runs: RunOutcome[] = settled.map((s, i) =>
    s.status === "fulfilled"
      ? s.value
      : {
          agentId: agents[i].id,
          status: "failed",
          error:
            s.reason instanceof Error ? s.reason.message : String(s.reason),
        }
  );

  const reports: { projectId: string; reportId?: string; error?: string }[] =
    [];
  for (const settings of await listEnabledCompanies()) {
    if (!isReportDue(settings)) {
      continue;
    }
    try {
      const report = await generateWeeklyReport(settings);
      if (report) {
        reports.push({ projectId: settings.projectId, reportId: report.id });
      }
    } catch (error) {
      reports.push({
        projectId: settings.projectId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    ms: Date.now() - started,
    runs: runs.map(({ agentId, status, runId, error }) => ({
      agentId,
      status,
      runId,
      error,
    })),
    reports,
  };
}
