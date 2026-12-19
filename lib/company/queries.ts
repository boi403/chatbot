import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { db } from "@/lib/db/queries";
import {
  type CompanyActivity,
  type CompanyAgent,
  type CompanyAgentRole,
  type CompanyApproval,
  type CompanySettings,
  type CompanyTask,
  type CompanyTaskStatus,
  companyActivity,
  companyAgent,
  companyApproval,
  companyNote,
  companyReport,
  companyRun,
  companySettings,
  companyTask,
} from "@/lib/db/schema";

/** Tempo máximo de uma execução antes de a trava expirar. */
export const AGENT_LEASE_MINUTES = 15;
export const APPROVAL_TTL_HOURS = 72;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function weekAgo() {
  return new Date(Date.now() - WEEK_MS);
}

/* -------------------------------- Settings -------------------------------- */

export async function getCompanySettings(projectId: string) {
  const [row] = await db
    .select()
    .from(companySettings)
    .where(eq(companySettings.projectId, projectId));
  return row ?? null;
}

export async function upsertCompanySettings(
  projectId: string,
  patch: Partial<Omit<CompanySettings, "projectId" | "updatedAt">>
) {
  const [row] = await db
    .insert(companySettings)
    .values({ projectId, ...patch })
    .onConflictDoUpdate({
      target: companySettings.projectId,
      set: { ...patch, updatedAt: new Date() },
    })
    .returning();
  return row;
}

export function listEnabledCompanies() {
  return db
    .select()
    .from(companySettings)
    .where(eq(companySettings.enabled, true));
}

/**
 * Reserva o envio do relatório semanal: só um processo consegue, e só se o
 * último foi há mais de 6 dias.
 */
export async function claimWeeklyReport(projectId: string) {
  const rows = await db
    .update(companySettings)
    .set({ lastReportAt: new Date() })
    .where(
      and(
        eq(companySettings.projectId, projectId),
        or(
          isNull(companySettings.lastReportAt),
          sql`${companySettings.lastReportAt} < now() - interval '6 days'`
        )
      )
    )
    .returning({ projectId: companySettings.projectId });
  return rows.length > 0;
}

/* --------------------------------- Agents --------------------------------- */

export function listCompanyAgents(projectId: string) {
  return db
    .select()
    .from(companyAgent)
    .where(eq(companyAgent.projectId, projectId))
    .orderBy(asc(companyAgent.createdAt));
}

export async function getCompanyAgentInProject(
  agentId: string,
  projectId: string
) {
  const [row] = await db
    .select()
    .from(companyAgent)
    .where(
      and(eq(companyAgent.id, agentId), eq(companyAgent.projectId, projectId))
    );
  return row ?? null;
}

export async function createCompanyAgent(input: {
  projectId: string;
  name: string;
  role: CompanyAgentRole;
  instructions: string;
  model?: string | null;
  tools: string[];
  autoApprove: string[];
  computerId?: string | null;
  whatsappAccountId?: string | null;
  intervalMinutes: number;
  weeklyTokenBudget: number;
  maxSteps?: number;
}) {
  const [row] = await db.insert(companyAgent).values(input).returning();
  return row;
}

export async function updateCompanyAgent(
  agentId: string,
  projectId: string,
  patch: Partial<
    Pick<
      CompanyAgent,
      | "name"
      | "instructions"
      | "model"
      | "tools"
      | "autoApprove"
      | "computerId"
      | "whatsappAccountId"
      | "intervalMinutes"
      | "weeklyTokenBudget"
      | "maxSteps"
      | "enabled"
      | "nextRunAt"
    >
  >
) {
  const [row] = await db
    .update(companyAgent)
    .set(patch)
    .where(
      and(eq(companyAgent.id, agentId), eq(companyAgent.projectId, projectId))
    )
    .returning();
  return row ?? null;
}

export async function deleteCompanyAgent(agentId: string, projectId: string) {
  await db
    .delete(companyAgent)
    .where(
      and(eq(companyAgent.id, agentId), eq(companyAgent.projectId, projectId))
    );
}

/** Acorda o agente no próximo ciclo do agendador. */
export async function wakeCompanyAgent(agentId: string) {
  await db
    .update(companyAgent)
    .set({ nextRunAt: new Date() })
    .where(eq(companyAgent.id, agentId));
}

/**
 * Reserva (lease) até `limit` agentes vencidos de empresas ligadas.
 * FOR UPDATE SKIP LOCKED + lockedUntil: dois agendadores simultâneos nunca
 * executam o mesmo agente.
 */
export async function claimDueAgents(limit: number): Promise<CompanyAgent[]> {
  const rows = await db.execute(sql`
    UPDATE "CompanyAgent" AS a
       SET "lockedUntil" = now() + make_interval(mins => ${AGENT_LEASE_MINUTES})
     WHERE a."id" IN (
       SELECT ca."id"
         FROM "CompanyAgent" ca
         JOIN "CompanySettings" cs ON cs."projectId" = ca."projectId"
        WHERE cs."enabled" = true
          AND ca."enabled" = true
          AND ca."nextRunAt" <= now()
          AND (ca."lockedUntil" IS NULL OR ca."lockedUntil" < now())
        ORDER BY ca."nextRunAt" ASC
        LIMIT ${limit}
        FOR UPDATE OF ca SKIP LOCKED
     )
    RETURNING a.*
  `);
  return rows as unknown as CompanyAgent[];
}

/** Reserva um agente específico (execução manual). */
export async function lockCompanyAgent(agentId: string, projectId: string) {
  const [row] = await db
    .update(companyAgent)
    .set({
      lockedUntil: sql`now() + make_interval(mins => ${AGENT_LEASE_MINUTES})`,
    })
    .where(
      and(
        eq(companyAgent.id, agentId),
        eq(companyAgent.projectId, projectId),
        or(
          isNull(companyAgent.lockedUntil),
          sql`${companyAgent.lockedUntil} < now()`
        )
      )
    )
    .returning();
  return row ?? null;
}

export async function releaseCompanyAgent(agentId: string, nextRunAt: Date) {
  await db
    .update(companyAgent)
    .set({ lockedUntil: null, lastRunAt: new Date(), nextRunAt })
    .where(eq(companyAgent.id, agentId));
}

/* ---------------------------------- Runs ---------------------------------- */

export async function createRun(input: {
  projectId: string;
  agentId: string;
  trigger: string;
  status?: "running" | "skipped";
  summary?: string;
}) {
  const [row] = await db
    .insert(companyRun)
    .values({
      ...input,
      finishedAt: input.status === "skipped" ? new Date() : null,
    })
    .returning();
  return row;
}

export async function finishRun(
  runId: string,
  patch: {
    status: "succeeded" | "failed";
    summary?: string | null;
    steps: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number | null;
    error?: string | null;
  }
) {
  await db
    .update(companyRun)
    .set({ ...patch, finishedAt: new Date() })
    .where(eq(companyRun.id, runId));
}

/** Execuções que ficaram "running" porque o processo caiu no meio. */
export async function failStaleRuns(agentId: string) {
  await db
    .update(companyRun)
    .set({
      status: "failed",
      error: "Execução interrompida (processo reiniciado ou tempo esgotado).",
      finishedAt: new Date(),
    })
    .where(
      and(
        eq(companyRun.agentId, agentId),
        eq(companyRun.status, "running"),
        sql`${companyRun.startedAt} < now() - make_interval(mins => ${AGENT_LEASE_MINUTES})`
      )
    );
}

export async function tokensUsedSince(
  since: Date,
  filter: { projectId: string; agentId?: string }
) {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${companyRun.inputTokens} + ${companyRun.outputTokens}), 0)::int`,
    })
    .from(companyRun)
    .where(
      and(
        eq(companyRun.projectId, filter.projectId),
        filter.agentId ? eq(companyRun.agentId, filter.agentId) : undefined,
        gte(companyRun.startedAt, since)
      )
    );
  return Number(row?.total ?? 0);
}

export function listRuns(projectId: string, limit = 30) {
  return db
    .select()
    .from(companyRun)
    .where(eq(companyRun.projectId, projectId))
    .orderBy(desc(companyRun.startedAt))
    .limit(limit);
}

export function listRunsSince(projectId: string, since: Date) {
  return db
    .select()
    .from(companyRun)
    .where(
      and(eq(companyRun.projectId, projectId), gte(companyRun.startedAt, since))
    )
    .orderBy(asc(companyRun.startedAt));
}

/* -------------------------------- Activity -------------------------------- */

export async function logActivity(input: {
  projectId: string;
  agentId?: string | null;
  runId?: string | null;
  kind: string;
  title: string;
  detail?: unknown;
}) {
  try {
    await db.insert(companyActivity).values({
      ...input,
      title: input.title.slice(0, 300),
      detail: input.detail ?? null,
    });
  } catch (error) {
    // Log de atividade nunca derruba a execução do agente.
    console.error("[company] falha ao registrar atividade", error);
  }
}

export function listActivity(
  projectId: string,
  opts: { since?: Date; limit?: number; kinds?: string[] } = {}
): Promise<CompanyActivity[]> {
  return db
    .select()
    .from(companyActivity)
    .where(
      and(
        eq(companyActivity.projectId, projectId),
        opts.since ? gte(companyActivity.createdAt, opts.since) : undefined,
        opts.kinds?.length
          ? inArray(companyActivity.kind, opts.kinds)
          : undefined
      )
    )
    .orderBy(desc(companyActivity.createdAt))
    .limit(opts.limit ?? 50);
}

export async function countActivitySince(
  projectId: string,
  kind: string,
  since: Date
) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(companyActivity)
    .where(
      and(
        eq(companyActivity.projectId, projectId),
        eq(companyActivity.kind, kind),
        gte(companyActivity.createdAt, since)
      )
    );
  return Number(row?.n ?? 0);
}

/* ---------------------------------- Tasks --------------------------------- */

const OPEN_STATUSES: CompanyTaskStatus[] = [
  "todo",
  "doing",
  "review",
  "blocked",
];

export async function createTask(input: {
  projectId: string;
  title: string;
  description?: string | null;
  priority?: number;
  assigneeId?: string | null;
  createdBy: string;
}) {
  const [row] = await db.insert(companyTask).values(input).returning();
  return row;
}

export async function getTaskInProject(taskId: string, projectId: string) {
  const [row] = await db
    .select()
    .from(companyTask)
    .where(
      and(eq(companyTask.id, taskId), eq(companyTask.projectId, projectId))
    );
  return row ?? null;
}

export async function updateTask(
  taskId: string,
  projectId: string,
  patch: Partial<
    Pick<
      CompanyTask,
      "status" | "result" | "assigneeId" | "priority" | "title" | "description"
    >
  >
) {
  const completed =
    patch.status === "done"
      ? { completedAt: new Date() }
      : patch.status
        ? { completedAt: null }
        : {};
  const [row] = await db
    .update(companyTask)
    .set({ ...patch, ...completed, updatedAt: new Date() })
    .where(
      and(eq(companyTask.id, taskId), eq(companyTask.projectId, projectId))
    )
    .returning();
  return row ?? null;
}

export function listTasks(
  projectId: string,
  opts: {
    statuses?: CompanyTaskStatus[];
    assigneeId?: string | null;
    openOnly?: boolean;
    limit?: number;
  } = {}
) {
  const statuses = opts.openOnly ? OPEN_STATUSES : opts.statuses;
  return db
    .select()
    .from(companyTask)
    .where(
      and(
        eq(companyTask.projectId, projectId),
        statuses?.length ? inArray(companyTask.status, statuses) : undefined,
        opts.assigneeId === null
          ? isNull(companyTask.assigneeId)
          : opts.assigneeId
            ? eq(companyTask.assigneeId, opts.assigneeId)
            : undefined
      )
    )
    .orderBy(asc(companyTask.priority), desc(companyTask.updatedAt))
    .limit(opts.limit ?? 100);
}

export function listTasksTouchedSince(projectId: string, since: Date) {
  return db
    .select()
    .from(companyTask)
    .where(
      and(
        eq(companyTask.projectId, projectId),
        gte(companyTask.updatedAt, since)
      )
    )
    .orderBy(desc(companyTask.updatedAt));
}

export async function countOpenTasks(projectId: string) {
  return await db
    .select({
      status: companyTask.status,
      n: sql<number>`count(*)::int`,
    })
    .from(companyTask)
    .where(
      and(
        eq(companyTask.projectId, projectId),
        notInArray(companyTask.status, ["done", "cancelled"])
      )
    )
    .groupBy(companyTask.status);
}

export async function deleteTask(taskId: string, projectId: string) {
  await db
    .delete(companyTask)
    .where(
      and(eq(companyTask.id, taskId), eq(companyTask.projectId, projectId))
    );
}

/* -------------------------------- Approvals ------------------------------- */

export async function createApproval(input: {
  projectId: string;
  agentId: string;
  runId: string | null;
  tool: string;
  args: unknown;
  reason?: string | null;
}) {
  const [row] = await db
    .insert(companyApproval)
    .values({
      ...input,
      args: input.args ?? {},
      expiresAt: new Date(Date.now() + APPROVAL_TTL_HOURS * 60 * 60 * 1000),
    })
    .returning();
  return row;
}

export function listApprovals(
  projectId: string,
  opts: { status?: CompanyApproval["status"]; limit?: number } = {}
) {
  return db
    .select()
    .from(companyApproval)
    .where(
      and(
        eq(companyApproval.projectId, projectId),
        opts.status ? eq(companyApproval.status, opts.status) : undefined
      )
    )
    .orderBy(desc(companyApproval.createdAt))
    .limit(opts.limit ?? 50);
}

export function listAgentApprovals(
  agentId: string,
  opts: { since?: Date; pendingOnly?: boolean } = {}
) {
  return db
    .select()
    .from(companyApproval)
    .where(
      and(
        eq(companyApproval.agentId, agentId),
        opts.pendingOnly ? eq(companyApproval.status, "pending") : undefined,
        opts.since ? gte(companyApproval.decidedAt, opts.since) : undefined
      )
    )
    .orderBy(desc(companyApproval.createdAt))
    .limit(20);
}

/**
 * Decide uma aprovação pendente. A transição é condicional (status =
 * 'pending' e não expirada), então um duplo clique executa uma vez só.
 */
export async function decideApproval(input: {
  approvalId: string;
  projectId: string;
  decision: "approved" | "rejected";
  decidedBy: string;
}) {
  const [row] = await db
    .update(companyApproval)
    .set({
      status: input.decision,
      decidedBy: input.decidedBy,
      decidedAt: new Date(),
    })
    .where(
      and(
        eq(companyApproval.id, input.approvalId),
        eq(companyApproval.projectId, input.projectId),
        eq(companyApproval.status, "pending"),
        sql`${companyApproval.expiresAt} > now()`
      )
    )
    .returning();
  return row ?? null;
}

export async function setApprovalResult(
  approvalId: string,
  status: "executed" | "failed",
  result: unknown
) {
  await db
    .update(companyApproval)
    .set({ status, result: result ?? null })
    .where(eq(companyApproval.id, approvalId));
}

export async function expireApprovals() {
  await db
    .update(companyApproval)
    .set({ status: "expired" })
    .where(
      and(
        eq(companyApproval.status, "pending"),
        sql`${companyApproval.expiresAt} <= now()`
      )
    );
}

/* ---------------------------------- Notes --------------------------------- */

export async function upsertNote(input: {
  projectId: string;
  agentId: string | null;
  key: string;
  content: string;
}) {
  const where = and(
    eq(companyNote.projectId, input.projectId),
    input.agentId
      ? eq(companyNote.agentId, input.agentId)
      : isNull(companyNote.agentId),
    eq(companyNote.key, input.key)
  );
  const updated = await db
    .update(companyNote)
    .set({ content: input.content, updatedAt: new Date() })
    .where(where)
    .returning({ id: companyNote.id });
  if (updated.length > 0) {
    return;
  }
  await db.insert(companyNote).values(input);
}

/** Notas compartilhadas da empresa + notas privadas do agente. */
export function listNotes(projectId: string, agentId?: string) {
  return db
    .select()
    .from(companyNote)
    .where(
      and(
        eq(companyNote.projectId, projectId),
        agentId
          ? or(isNull(companyNote.agentId), eq(companyNote.agentId, agentId))
          : undefined
      )
    )
    .orderBy(desc(companyNote.updatedAt))
    .limit(40);
}

/* --------------------------------- Reports -------------------------------- */

export async function insertReport(input: {
  projectId: string;
  periodStart: Date;
  periodEnd: Date;
  summary: string;
  content: string;
  stats: unknown;
  deliveries: Record<string, string>;
}) {
  const [row] = await db
    .insert(companyReport)
    .values({ ...input, stats: input.stats ?? {} })
    .returning();
  return row;
}

export async function setReportDeliveries(
  reportId: string,
  deliveries: Record<string, string>
) {
  await db
    .update(companyReport)
    .set({ deliveries })
    .where(eq(companyReport.id, reportId));
}

export function listReports(projectId: string, limit = 12) {
  return db
    .select()
    .from(companyReport)
    .where(eq(companyReport.projectId, projectId))
    .orderBy(desc(companyReport.createdAt))
    .limit(limit);
}
