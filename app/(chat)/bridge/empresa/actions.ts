"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/app/(auth)/auth";
import { allowedModelIds } from "@/lib/ai/models";
import {
  getAgentInProject,
  getProjectForUser,
  getWhatsAppAccountInProject,
} from "@/lib/bridge/queries";
import { decideAndExecute } from "@/lib/company/approvals";
import {
  createCompanyAgent,
  createTask,
  deleteCompanyAgent,
  deleteTask,
  getCompanyAgentInProject,
  getCompanySettings,
  getTaskInProject,
  listCompanyAgents,
  lockCompanyAgent,
  logActivity,
  updateCompanyAgent,
  updateTask,
  upsertCompanySettings,
  upsertNote,
  wakeCompanyAgent,
} from "@/lib/company/queries";
import { generateWeeklyReport } from "@/lib/company/report";
import { runCompanyAgent } from "@/lib/company/runner";
import { AGENT_TEMPLATES, templateForRole } from "@/lib/company/templates";
import { isToolName } from "@/lib/company/tools";
import { companyAgentRoles, companyTaskStatus } from "@/lib/db/schema";
import { normalizePhone } from "@/lib/whatsapp/providers";

export type ActionResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

async function requireOwner(projectId: string) {
  const session = await auth();
  if (!session?.user || session.user.type !== "regular") {
    throw new Error("Faça login com uma conta registrada.");
  }
  const project = await getProjectForUser(projectId, session.user.id);
  if (!project) {
    throw new Error("Projeto não encontrado.");
  }
  return { project, userId: session.user.id };
}

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    revalidatePath("/bridge/empresa");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        ok: false,
        error: error.issues
          .map((i) => `${i.path.join(".") || "valor"}: ${i.message}`)
          .join("; "),
      };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Erro inesperado",
    };
  }
}

const uuid = z.string().uuid();

async function assertComputer(projectId: string, computerId?: string | null) {
  if (computerId && !(await getAgentInProject(computerId, projectId))) {
    throw new Error("Computador não pertence a este projeto.");
  }
}

async function assertWhatsApp(projectId: string, accountId?: string | null) {
  if (accountId && !(await getWhatsAppAccountInProject(accountId, projectId))) {
    throw new Error("Conta de WhatsApp não pertence a este projeto.");
  }
}

function cleanTools(tools: string[], autoApprove: string[]) {
  const valid = [...new Set(tools.filter(isToolName))];
  return {
    tools: valid,
    autoApprove: [
      ...new Set(autoApprove.filter((t) => valid.includes(t as never))),
    ],
  };
}

/* -------------------------------- Settings -------------------------------- */

const settingsSchema = z.object({
  mission: z.string().max(8000).optional(),
  weeklyTokenBudget: z.number().int().min(0).max(1_000_000_000),
  timezone: z.string().min(1).max(64),
  reportWeekday: z.number().int().min(0).max(6),
  reportHour: z.number().int().min(0).max(23),
  reportWhatsappAccountId: uuid.nullable(),
  reportWhatsappTo: z.string().max(32).nullable(),
  reportEmail: z.string().email().max(255).nullable(),
  notifyApprovals: z.boolean(),
});

export async function saveCompanySettingsAction(
  projectId: string,
  input: z.input<typeof settingsSchema>
) {
  return await run(async () => {
    await requireOwner(projectId);
    const data = settingsSchema.parse(input);
    try {
      new Intl.DateTimeFormat("pt-BR", { timeZone: data.timezone });
    } catch {
      throw new Error("Fuso horário inválido (ex.: America/Sao_Paulo).");
    }
    await assertWhatsApp(projectId, data.reportWhatsappAccountId);
    const to = data.reportWhatsappTo
      ? normalizePhone(data.reportWhatsappTo)
      : null;
    if (to && (to.length < 8 || to.length > 15)) {
      throw new Error("WhatsApp do dono inválido. Use 5511999999999.");
    }
    await upsertCompanySettings(projectId, {
      ...data,
      mission: data.mission?.trim() || null,
      reportWhatsappTo: to,
      reportEmail: data.reportEmail?.trim() || null,
    });
  });
}

export async function setCompanyEnabledAction(
  projectId: string,
  enabled: boolean
) {
  return await run(async () => {
    const { userId } = await requireOwner(projectId);
    await upsertCompanySettings(projectId, {
      enabled: z.boolean().parse(enabled),
    });
    await logActivity({
      projectId,
      kind: "system",
      title: enabled
        ? "Empresa ligada pelo dono"
        : "Empresa desligada pelo dono",
      detail: { by: `user:${userId}` },
    });
  });
}

/* --------------------------------- Agents --------------------------------- */

export async function createTeamFromTemplatesAction(
  projectId: string,
  input: {
    roles: string[];
    computerId?: string | null;
    whatsappAccountId?: string | null;
  }
) {
  return await run(async () => {
    await requireOwner(projectId);
    const data = z
      .object({
        roles: z.array(z.enum(companyAgentRoles)).min(1).max(10),
        computerId: uuid.nullable().optional(),
        whatsappAccountId: uuid.nullable().optional(),
      })
      .parse(input);
    await assertComputer(projectId, data.computerId);
    await assertWhatsApp(projectId, data.whatsappAccountId);

    const existing = await listCompanyAgents(projectId);
    if (existing.length + data.roles.length > 20) {
      throw new Error("Limite de 20 agentes por empresa.");
    }
    if (!(await getCompanySettings(projectId))) {
      await upsertCompanySettings(projectId, {});
    }
    const created: string[] = [];
    for (const role of data.roles) {
      const template = templateForRole(role);
      if (!template) {
        continue;
      }
      const usesComputer = template.tools.some((t) =>
        [
          "runComputerCommand",
          "writeComputerFiles",
          "readComputerFile",
        ].includes(t)
      );
      const usesWhatsApp = template.tools.includes("whatsappReadConversation");
      const agent = await createCompanyAgent({
        projectId,
        name: template.name,
        role,
        instructions: template.instructions,
        tools: template.tools,
        autoApprove: template.autoApprove,
        computerId: usesComputer ? (data.computerId ?? null) : null,
        whatsappAccountId: usesWhatsApp
          ? (data.whatsappAccountId ?? null)
          : null,
        intervalMinutes: template.intervalMinutes,
        weeklyTokenBudget: template.weeklyTokenBudget,
        maxSteps: template.maxSteps,
      });
      created.push(agent.id);
    }
    return { created: created.length };
  });
}

const agentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  instructions: z.string().trim().min(10).max(12_000),
  model: z.string().max(128).nullable(),
  tools: z.array(z.string()).max(40),
  autoApprove: z.array(z.string()).max(40),
  computerId: uuid.nullable(),
  whatsappAccountId: uuid.nullable(),
  intervalMinutes: z
    .number()
    .int()
    .min(5)
    .max(7 * 24 * 60),
  weeklyTokenBudget: z.number().int().min(0).max(1_000_000_000),
  maxSteps: z.number().int().min(1).max(40),
  enabled: z.boolean(),
});

export async function createCompanyAgentAction(
  projectId: string,
  input: { role: string; name?: string }
) {
  return await run(async () => {
    await requireOwner(projectId);
    const { role, name } = z
      .object({
        role: z.enum(companyAgentRoles),
        name: z.string().max(100).optional(),
      })
      .parse(input);
    const template = templateForRole(role) ?? {
      ...AGENT_TEMPLATES[0],
      role,
      name: "Agente",
      instructions:
        "Descreva aqui a função, responsabilidades e limites deste agente.",
      tools: [
        "listTasks",
        "listTeam",
        "readNotes",
        "createTask",
        "updateTask",
        "writeNote",
        "reportProgress",
      ],
      autoApprove: [],
    };
    if ((await listCompanyAgents(projectId)).length >= 20) {
      throw new Error("Limite de 20 agentes por empresa.");
    }
    await createCompanyAgent({
      projectId,
      name: name?.trim() || template.name,
      role,
      instructions: template.instructions,
      tools: template.tools,
      autoApprove: template.autoApprove,
      intervalMinutes: template.intervalMinutes,
      weeklyTokenBudget: template.weeklyTokenBudget,
      maxSteps: template.maxSteps,
    });
  });
}

export async function updateCompanyAgentAction(
  projectId: string,
  agentId: string,
  input: z.input<typeof agentSchema>
) {
  return await run(async () => {
    await requireOwner(projectId);
    const data = agentSchema.parse(input);
    if (data.model && !allowedModelIds.has(data.model)) {
      throw new Error("Modelo não permitido.");
    }
    await assertComputer(projectId, data.computerId);
    await assertWhatsApp(projectId, data.whatsappAccountId);
    const updated = await updateCompanyAgent(uuid.parse(agentId), projectId, {
      ...data,
      model: data.model || null,
      ...cleanTools(data.tools, data.autoApprove),
    });
    if (!updated) {
      throw new Error("Agente não encontrado.");
    }
  });
}

export async function deleteCompanyAgentAction(
  projectId: string,
  agentId: string
) {
  return await run(async () => {
    await requireOwner(projectId);
    await deleteCompanyAgent(uuid.parse(agentId), projectId);
  });
}

export async function runAgentNowAction(projectId: string, agentId: string) {
  return await run(async () => {
    await requireOwner(projectId);
    const settings = await getCompanySettings(projectId);
    if (!settings?.enabled) {
      throw new Error("Ligue a empresa antes de rodar agentes.");
    }
    const agent = await lockCompanyAgent(uuid.parse(agentId), projectId);
    if (!agent) {
      throw new Error("Agente não encontrado ou já está trabalhando agora.");
    }
    const outcome = await runCompanyAgent(agent, "manual");
    if (outcome.status === "failed") {
      throw new Error(outcome.error ?? "Falha na execução.");
    }
    return outcome.summary ?? "";
  });
}

/* ---------------------------------- Tasks --------------------------------- */

export async function createTaskAction(
  projectId: string,
  input: {
    title: string;
    description?: string;
    priority: number;
    assigneeId?: string | null;
  }
) {
  return await run(async () => {
    const { userId } = await requireOwner(projectId);
    const data = z
      .object({
        title: z.string().trim().min(3).max(200),
        description: z.string().max(8000).optional(),
        priority: z.number().int().min(1).max(5),
        assigneeId: uuid.nullable().optional(),
      })
      .parse(input);
    if (
      data.assigneeId &&
      !(await getCompanyAgentInProject(data.assigneeId, projectId))
    ) {
      throw new Error("Agente não pertence a este projeto.");
    }
    await createTask({
      projectId,
      title: data.title,
      description: data.description?.trim() || null,
      priority: data.priority,
      assigneeId: data.assigneeId ?? null,
      createdBy: `user:${userId}`,
    });
    if (data.assigneeId) {
      await wakeCompanyAgent(data.assigneeId);
    } else {
      // Sem responsável: o gerente distribui no próximo ciclo.
      const manager = (await listCompanyAgents(projectId)).find(
        (a) => a.role === "manager" && a.enabled
      );
      if (manager) {
        await wakeCompanyAgent(manager.id);
      }
    }
  });
}

export async function updateTaskStatusAction(
  projectId: string,
  taskId: string,
  status: string
) {
  return await run(async () => {
    await requireOwner(projectId);
    const parsed = z.enum(companyTaskStatus).parse(status);
    if (!(await getTaskInProject(uuid.parse(taskId), projectId))) {
      throw new Error("Tarefa não encontrada.");
    }
    await updateTask(taskId, projectId, { status: parsed });
  });
}

export async function deleteTaskAction(projectId: string, taskId: string) {
  return await run(async () => {
    await requireOwner(projectId);
    await deleteTask(uuid.parse(taskId), projectId);
  });
}

/* ----------------------------- Approvals / notes --------------------------- */

export async function decideApprovalAction(
  projectId: string,
  approvalId: string,
  decision: "approved" | "rejected"
) {
  return await run(async () => {
    const { userId } = await requireOwner(projectId);
    const result = await decideAndExecute({
      approvalId: uuid.parse(approvalId),
      projectId,
      userId,
      decision: z.enum(["approved", "rejected"]).parse(decision),
    });
    return result.status;
  });
}

export async function saveSharedNoteAction(
  projectId: string,
  input: { key: string; content: string }
) {
  return await run(async () => {
    await requireOwner(projectId);
    const data = z
      .object({
        key: z.string().trim().min(1).max(100),
        content: z.string().trim().min(1).max(8000),
      })
      .parse(input);
    await upsertNote({ projectId, agentId: null, ...data });
  });
}

/* --------------------------------- Reports -------------------------------- */

export async function generateReportNowAction(projectId: string) {
  return await run(async () => {
    await requireOwner(projectId);
    const settings =
      (await getCompanySettings(projectId)) ??
      (await upsertCompanySettings(projectId, {}));
    const report = await generateWeeklyReport(settings, { force: true });
    if (!report) {
      throw new Error("Não foi possível gerar o relatório.");
    }
    return report.deliveries;
  });
}
