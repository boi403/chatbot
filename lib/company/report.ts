import "server-only";

import { generateText, Output } from "ai";
import { z } from "zod";
import { getLanguageModel } from "@/lib/ai/providers";
import { getProjectById } from "@/lib/bridge/queries";
import type { CompanySettings } from "@/lib/db/schema";
import {
  companyPanelUrl,
  emailConfigured,
  markdownToEmailHtml,
  notifyOwnerWhatsApp,
  sendEmail,
} from "./notify";
import {
  claimWeeklyReport,
  countOpenTasks,
  insertReport,
  listActivity,
  listApprovals,
  listCompanyAgents,
  listRunsSince,
  listTasksTouchedSince,
  logActivity,
  setReportDeliveries,
  weekAgo,
} from "./queries";
import { getCompanyModelId } from "./runner";
import { ROLE_LABELS } from "./templates";

const WHATSAPP_SUMMARY_MAX = 900;
/** Se o agendador ficou parado no dia do relatório, envia mesmo assim. */
const OVERDUE_MS = 7.5 * 24 * 60 * 60 * 1000;

function localParts(date: Date, timezone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "numeric",
      hourCycle: "h23",
    }).formatToParts(date);
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const index = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      weekday
    );
    return { weekday: index, hour };
  } catch {
    return { weekday: date.getUTCDay(), hour: date.getUTCHours() };
  }
}

export function isReportDue(settings: CompanySettings, now = new Date()) {
  if (
    settings.lastReportAt &&
    now.getTime() - settings.lastReportAt.getTime() > OVERDUE_MS
  ) {
    return true;
  }
  const { weekday, hour } = localParts(now, settings.timezone);
  return weekday === settings.reportWeekday && hour >= settings.reportHour;
}

function fmtDate(date: Date, timezone: string) {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      timeZone: timezone,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function clip(value: string | null | undefined, max: number) {
  if (!value) {
    return "";
  }
  const flat = value.replaceAll("\n", " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

async function collect(projectId: string, since: Date) {
  const [agents, runs, tasks, openCounts, activity, pending, decided] =
    await Promise.all([
      listCompanyAgents(projectId),
      listRunsSince(projectId, since),
      listTasksTouchedSince(projectId, since),
      countOpenTasks(projectId),
      listActivity(projectId, {
        since,
        limit: 200,
        kinds: ["progress", "alert", "error", "task", "approval"],
      }),
      listApprovals(projectId, { status: "pending", limit: 50 }),
      listApprovals(projectId, { limit: 100 }),
    ]);

  const names = new Map(agents.map((a) => [a.id, a.name]));
  const costs = runs
    .map((r) => r.costUsd)
    .filter((c): c is number => typeof c === "number");

  const stats = {
    runs: runs.length,
    succeeded: runs.filter((r) => r.status === "succeeded").length,
    failed: runs.filter((r) => r.status === "failed").length,
    skipped: runs.filter((r) => r.status === "skipped").length,
    inputTokens: runs.reduce((s, r) => s + r.inputTokens, 0),
    outputTokens: runs.reduce((s, r) => s + r.outputTokens, 0),
    costUsd: costs.length ? costs.reduce((s, c) => s + c, 0) : null,
    tasksCreated: tasks.filter((t) => t.createdAt >= since).length,
    tasksDone: tasks.filter(
      (t) => t.status === "done" && t.completedAt && t.completedAt >= since
    ).length,
    openByStatus: Object.fromEntries(
      openCounts.map((c) => [c.status, Number(c.n)])
    ),
    approvalsPending: pending.length,
    approvalsExecuted: decided.filter(
      (a) => a.status === "executed" && a.decidedAt && a.decidedAt >= since
    ).length,
    approvalsRejected: decided.filter(
      (a) => a.status === "rejected" && a.decidedAt && a.decidedAt >= since
    ).length,
    alerts: activity.filter((a) => a.kind === "alert").length,
    errors: activity.filter((a) => a.kind === "error").length,
    perAgent: agents.map((a) => {
      const mine = runs.filter((r) => r.agentId === a.id);
      const last = [...mine]
        .reverse()
        .find((r) => r.summary && r.status === "succeeded");
      return {
        name: a.name,
        role: ROLE_LABELS[a.role],
        enabled: a.enabled,
        runs: mine.length,
        failed: mine.filter((r) => r.status === "failed").length,
        tokens: mine.reduce((s, r) => s + r.inputTokens + r.outputTokens, 0),
        lastSummary: last?.summary ? clip(last.summary, 400) : null,
      };
    }),
  };

  return { agents, names, runs, tasks, activity, pending, stats };
}

function buildDetails(
  data: Awaited<ReturnType<typeof collect>>,
  projectId: string
) {
  const { names, tasks, activity, pending, stats } = data;
  const who = (id: string | null) => (id ? (names.get(id) ?? "?") : "sistema");
  const done = tasks.filter((t) => t.status === "done");
  const blocked = tasks.filter((t) => t.status === "blocked");
  const inProgress = tasks.filter((t) =>
    ["doing", "review"].includes(t.status)
  );
  const progress = activity.filter((a) => a.kind === "progress");
  const problems = activity.filter(
    (a) => a.kind === "alert" || a.kind === "error"
  );

  const lines: string[] = [];
  lines.push("## Números da semana");
  lines.push(
    `- Ciclos de trabalho: ${stats.runs} (${stats.succeeded} ok, ${stats.failed} falhas, ${stats.skipped} pulados)`
  );
  lines.push(
    `- Tarefas: ${stats.tasksCreated} criadas, ${stats.tasksDone} concluídas; abertas agora: ${
      Object.entries(stats.openByStatus)
        .map(([s, n]) => `${s} ${n}`)
        .join(", ") || "nenhuma"
    }`
  );
  lines.push(
    `- IA: ${(stats.inputTokens + stats.outputTokens).toLocaleString("pt-BR")} tokens${
      stats.costUsd === null
        ? ""
        : ` · custo informado pelo gateway US$ ${stats.costUsd.toFixed(2)}`
    }`
  );
  lines.push(
    `- Aprovações: ${stats.approvalsExecuted} executadas, ${stats.approvalsRejected} recusadas, ${stats.approvalsPending} pendentes`
  );
  lines.push(`- Alertas: ${stats.alerts} · erros: ${stats.errors}`);

  lines.push("", "## Concluído");
  lines.push(
    ...(done.length
      ? done
          .slice(0, 30)
          .map(
            (t) =>
              `- **${t.title}** (${who(t.assigneeId)})${t.result ? `: ${clip(t.result, 200)}` : ""}`
          )
      : ["- Nada concluído no período."])
  );

  if (inProgress.length || blocked.length) {
    lines.push("", "## Em andamento e bloqueado");
    lines.push(
      ...inProgress
        .slice(0, 20)
        .map((t) => `- [${t.status}] ${t.title} (${who(t.assigneeId)})`),
      ...blocked
        .slice(0, 20)
        .map(
          (t) =>
            `- **[bloqueado]** ${t.title} (${who(t.assigneeId)})${t.result ? `: ${clip(t.result, 160)}` : ""}`
        )
    );
  }

  if (progress.length) {
    lines.push("", "## Marcos registrados pelos agentes");
    lines.push(
      ...progress.slice(0, 40).map((a) => `- ${who(a.agentId)}: ${a.title}`)
    );
  }

  if (problems.length) {
    lines.push("", "## Alertas e falhas");
    lines.push(
      ...problems
        .slice(0, 20)
        .map(
          (a) =>
            `- ${a.kind === "alert" ? "🚨" : "⚠️"} ${who(a.agentId)}: ${a.title}`
        )
    );
  }

  if (pending.length) {
    lines.push("", "## Esperando sua decisão");
    lines.push(
      ...pending
        .slice(0, 20)
        .map(
          (p) =>
            `- ${who(p.agentId)} quer **${p.tool}**: ${clip(JSON.stringify(p.args), 140)}`
        ),
      `- Decida em: ${companyPanelUrl(projectId, "#aprovacoes")}`
    );
  }

  lines.push("", "## Equipe");
  lines.push(
    ...stats.perAgent.map(
      (a) =>
        `- **${a.name}** (${a.role})${a.enabled ? "" : " [desligado]"}: ${a.runs} ciclos, ${a.tokens.toLocaleString("pt-BR")} tokens${a.failed ? `, ${a.failed} falhas` : ""}${a.lastSummary ? `\n  Último: ${a.lastSummary}` : ""}`
    )
  );
  return lines.join("\n");
}

const narrativeSchema = z.object({
  summary: z
    .string()
    .describe(
      "Resumo para WhatsApp em texto simples (sem markdown), até 6 linhas curtas: o que avançou, problemas e o que precisa do dono."
    ),
  narrative: z
    .string()
    .describe(
      "Resumo executivo em markdown (3 a 8 itens): resultados, riscos, próximos passos e decisões pendentes do dono."
    ),
});

async function writeNarrative(input: {
  projectName: string;
  details: string;
  modelId: string;
}) {
  try {
    const { output } = await generateText({
      model: getLanguageModel(input.modelId),
      system:
        "Você é o gerente de uma software house operada por agentes de IA e escreve o relatório semanal para o dono. Português do Brasil, direto, sem elogios, sem inventar nada além dos dados. Se a semana teve pouco resultado, diga isso claramente.",
      prompt: `Empresa: ${input.projectName}\n\nDados da semana:\n${input.details}`,
      output: Output.object({ schema: narrativeSchema }),
      abortSignal: AbortSignal.timeout(90_000),
    });
    return output;
  } catch (error) {
    console.error("[company] falha ao redigir relatório com IA", error);
    return null;
  }
}

/**
 * Gera, salva e entrega o relatório dos últimos 7 dias.
 * `force` ignora o intervalo mínimo entre relatórios (botão "gerar agora").
 */
export async function generateWeeklyReport(
  settings: CompanySettings,
  opts: { force?: boolean; deliver?: boolean } = {}
) {
  // Relatório manual ("gerar agora") não mexe no agendamento semanal.
  const claimed = opts.force
    ? true
    : await claimWeeklyReport(settings.projectId);
  if (!claimed) {
    return null;
  }
  const project = await getProjectById(settings.projectId);
  if (!project) {
    return null;
  }

  const periodEnd = new Date();
  const periodStart = weekAgo();
  const data = await collect(project.id, periodStart);
  const details = buildDetails(data, project.id);
  const manager = data.agents.find((a) => a.role === "manager");
  const modelId =
    process.env.COMPANY_REPORT_MODEL ||
    getCompanyModelId(manager ?? { model: null });
  const narrative = await writeNarrative({
    projectName: project.name,
    details,
    modelId,
  });

  const title = `Relatório semanal — ${project.name} (${fmtDate(periodStart, settings.timezone)} a ${fmtDate(periodEnd, settings.timezone)})`;
  const fallbackSummary = `${data.stats.tasksDone} tarefas concluídas, ${data.stats.tasksCreated} criadas, ${data.stats.runs} ciclos, ${data.stats.alerts} alertas, ${data.stats.approvalsPending} aprovações pendentes.`;
  const summary = clip(
    narrative?.summary || fallbackSummary,
    WHATSAPP_SUMMARY_MAX
  );
  const content = `# ${title}\n\n${narrative?.narrative ? `${narrative.narrative.trim()}\n\n` : ""}${details}`;

  const report = await insertReport({
    projectId: project.id,
    periodStart,
    periodEnd,
    summary,
    content,
    stats: data.stats,
    deliveries: {},
  });

  const deliveries: Record<string, string> = { panel: "ok" };
  if (opts.deliver !== false) {
    const link = companyPanelUrl(project.id, `&report=${report.id}#relatorios`);
    deliveries.whatsapp = await notifyOwnerWhatsApp(
      settings,
      `📊 ${title}\n\n${summary}\n\nCompleto: ${link}`
    );
    if (settings.reportEmail) {
      deliveries.email = emailConfigured()
        ? await sendEmail({
            to: settings.reportEmail,
            subject: title,
            html: markdownToEmailHtml(content),
            text: content,
          })
        : "not_configured";
    }
  }
  await setReportDeliveries(report.id, deliveries);
  await logActivity({
    projectId: project.id,
    kind: "report",
    title: `Relatório semanal gerado (${Object.entries(deliveries)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ")})`,
    detail: { reportId: report.id },
  });
  return { ...report, deliveries };
}
