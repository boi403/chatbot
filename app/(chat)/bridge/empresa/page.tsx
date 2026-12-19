import Link from "next/link";
import { Suspense } from "react";
import { auth } from "@/app/(auth)/auth";
import { CompanyDashboard } from "@/components/company-dashboard";
import { chatModels } from "@/lib/ai/models";
import {
  listAgents,
  listProjectsByUser,
  listWhatsAppAccounts,
} from "@/lib/bridge/queries";
import { emailConfigured } from "@/lib/company/notify";
import {
  getCompanySettings,
  listActivity,
  listApprovals,
  listCompanyAgents,
  listReports,
  listRuns,
  listRunsSince,
  listTasks,
  weekAgo,
} from "@/lib/company/queries";
import { TOOL_CATALOG } from "@/lib/company/tools";

type PageProps = {
  searchParams: Promise<{ project?: string; report?: string }>;
};

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<div className="flex h-dvh" />}>
      <CompanyPage {...props} />
    </Suspense>
  );
}

const ONLINE_WINDOW_MS = 90_000;

async function CompanyPage({ searchParams }: PageProps) {
  const session = await auth();
  if (!session?.user || session.user.type !== "regular") {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="font-semibold text-xl">Empresa de agentes</h1>
        <p className="text-muted-foreground">
          Entre com uma conta registrada para montar e acompanhar sua equipe de
          agentes.
        </p>
        <Link className="text-primary underline" href="/login">
          Entrar
        </Link>
      </div>
    );
  }

  const { project: projectParam, report: reportParam } = await searchParams;
  const projects = await listProjectsByUser(session.user.id);
  const project =
    projects.find((p) => p.id === projectParam) ?? projects[0] ?? null;

  if (!project) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="font-semibold text-xl">Empresa de agentes</h1>
        <p className="text-muted-foreground">
          Crie primeiro um projeto no Bridge. Cada projeto vira uma empresa com
          sua própria equipe de agentes.
        </p>
        <Link className="text-primary underline" href="/bridge">
          Ir para o Bridge
        </Link>
      </div>
    );
  }

  const [
    settings,
    agents,
    openTasks,
    doneTasks,
    approvals,
    activity,
    reports,
    runs,
    weekRuns,
    computers,
    accounts,
  ] = await Promise.all([
    getCompanySettings(project.id),
    listCompanyAgents(project.id),
    listTasks(project.id, { openOnly: true, limit: 100 }),
    listTasks(project.id, { statuses: ["done", "cancelled"], limit: 20 }),
    listApprovals(project.id, { limit: 30 }),
    listActivity(project.id, { limit: 50 }),
    listReports(project.id, 12),
    listRuns(project.id, 25),
    listRunsSince(project.id, weekAgo()),
    listAgents(project.id),
    listWhatsAppAccounts(project.id),
  ]);

  const tokensByAgent: Record<string, number> = {};
  for (const r of weekRuns) {
    tokensByAgent[r.agentId] =
      (tokensByAgent[r.agentId] ?? 0) + r.inputTokens + r.outputTokens;
  }

  return (
    <CompanyDashboard
      data={{
        project: { id: project.id, name: project.name },
        settings,
        agents: agents.map(({ lockedUntil, ...a }) => ({
          ...a,
          working: Boolean(lockedUntil && lockedUntil > new Date()),
          weekTokens: tokensByAgent[a.id] ?? 0,
        })),
        tasks: [...openTasks, ...doneTasks],
        approvals,
        activity,
        reports,
        runs,
        computers: computers
          .filter((c) => !c.revokedAt)
          .map((c) => ({
            id: c.id,
            name: c.name,
            online: Boolean(
              c.lastSeenAt &&
                Date.now() - new Date(c.lastSeenAt).getTime() < ONLINE_WINDOW_MS
            ),
          })),
        accounts: accounts.map((a) => ({ id: a.id, name: a.name })),
        weekTokens: weekRuns.reduce(
          (s, r) => s + r.inputTokens + r.outputTokens,
          0
        ),
      }}
      env={{
        cronConfigured: Boolean(
          process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16
        ),
        emailConfigured: emailConfigured(),
      }}
      models={chatModels.map((m) => ({ id: m.id, name: m.name }))}
      openReportId={reportParam ?? null}
      projects={projects.map((p) => ({ id: p.id, name: p.name }))}
      toolCatalog={TOOL_CATALOG}
    />
  );
}
