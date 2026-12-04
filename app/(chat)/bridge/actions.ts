"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/app/(auth)/auth";
import { assertSafeOutboundUrl } from "@/lib/bridge/events";
import {
  API_KEY_SCOPES,
  createAgent,
  createApiKey,
  createAutomation,
  createProject,
  createWebhook,
  createWhatsAppAccount,
  deleteAutomation,
  deleteProject,
  deleteWebhook,
  deleteWhatsAppAccount,
  getProjectForUser,
  revokeAgent,
  revokeApiKey,
  setAutomationEnabled,
  updateWhatsAppAccount,
} from "@/lib/bridge/queries";
import {
  amountSchema,
  paymentRefSchema,
  pmsNumberSchema,
} from "@/lib/bridge/reservation-rules";
import {
  decideReservation,
  setPmsReservationNumber,
} from "@/lib/bridge/reservations";
import {
  automationActionSchema,
  automationConditionsSchema,
} from "@/lib/bridge/schemas";
import { automationTriggers } from "@/lib/db/schema";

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
  return project;
}

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    revalidatePath("/bridge");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        ok: false,
        error: error.issues.map((i) => i.message).join("; "),
      };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Erro inesperado",
    };
  }
}

export async function createProjectAction(input: {
  name: string;
  description?: string;
}) {
  return await run(async () => {
    const session = await auth();
    if (!session?.user || session.user.type !== "regular") {
      throw new Error("Faça login com uma conta registrada.");
    }
    const data = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(500).optional(),
      })
      .parse(input);
    const project = await createProject({ userId: session.user.id, ...data });
    return { id: project.id };
  });
}

export async function deleteProjectAction(projectId: string) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await deleteProject(project.id, project.userId);
  });
}

export async function createApiKeyAction(input: {
  projectId: string;
  name: string;
  scopes: string[];
}) {
  return await run(async () => {
    const project = await requireOwner(input.projectId);
    const data = z
      .object({
        name: z.string().trim().min(1).max(100),
        scopes: z
          .array(z.enum(API_KEY_SCOPES))
          .min(1, "Selecione ao menos um escopo"),
      })
      .parse(input);
    const key = await createApiKey({ projectId: project.id, ...data });
    return { token: key.token };
  });
}

export async function revokeApiKeyAction(projectId: string, keyId: string) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await revokeApiKey(keyId, project.id);
  });
}

export async function createAgentAction(input: {
  projectId: string;
  name: string;
}) {
  return await run(async () => {
    const project = await requireOwner(input.projectId);
    const name = z.string().trim().min(1).max(100).parse(input.name);
    const agent = await createAgent({ projectId: project.id, name });
    return { token: agent.token, id: agent.id };
  });
}

export async function revokeAgentAction(projectId: string, agentId: string) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await revokeAgent(agentId, project.id);
  });
}

export async function createWebhookAction(input: {
  projectId: string;
  url: string;
  events: string;
}) {
  return await run(async () => {
    const project = await requireOwner(input.projectId);
    const url = z.string().url("URL inválida").parse(input.url);
    assertSafeOutboundUrl(url);
    const events = input.events
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean);
    const hook = await createWebhook({
      projectId: project.id,
      url,
      events: events.length ? events : ["*"],
    });
    return { secret: hook.secret };
  });
}

export async function deleteWebhookAction(
  projectId: string,
  webhookId: string
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await deleteWebhook(webhookId, project.id);
  });
}

const whatsappSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("cloud"),
    name: z.string().trim().min(1).max(100),
    phoneNumberId: z.string().trim().min(1, "phoneNumberId obrigatório"),
    accessToken: z.string().trim().min(1, "accessToken obrigatório"),
    appSecret: z.string().trim().min(1, "appSecret obrigatório"),
  }),
  z.object({
    provider: z.literal("evolution"),
    name: z.string().trim().min(1).max(100),
    baseUrl: z.string().trim().url("baseUrl inválida"),
    instance: z.string().trim().min(1, "instance obrigatória"),
    apiKey: z.string().trim().min(1, "apiKey obrigatória"),
  }),
]);

export async function createWhatsAppAccountAction(
  projectId: string,
  input: Record<string, string>
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    const data = whatsappSchema.parse(input);
    const account =
      data.provider === "cloud"
        ? await createWhatsAppAccount({
            projectId: project.id,
            name: data.name,
            provider: "cloud",
            config: { phoneNumberId: data.phoneNumberId },
            secrets: {
              accessToken: data.accessToken,
              appSecret: data.appSecret,
            },
          })
        : await createWhatsAppAccount({
            projectId: project.id,
            name: data.name,
            provider: "evolution",
            config: { baseUrl: data.baseUrl, instance: data.instance },
            secrets: { apiKey: data.apiKey },
          });
    return { id: account.id };
  });
}

export async function updateWhatsAppAccountAction(
  projectId: string,
  accountId: string,
  patch: {
    aiAutoReply?: boolean;
    aiSystemPrompt?: string;
    active?: boolean;
    reservationsEnabled?: boolean;
    pixKey?: string;
    pixHolder?: string;
  }
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    const data = z
      .object({
        aiAutoReply: z.boolean().optional(),
        reservationsEnabled: z.boolean().optional(),
        aiSystemPrompt: z.string().max(8000).optional(),
        active: z.boolean().optional(),
        // Chave PIX é pública (vai para o hóspede); vazio apaga.
        pixKey: z
          .string()
          .trim()
          .max(140)
          .optional()
          .transform((v) => (v === "" ? null : v)),
        pixHolder: z
          .string()
          .trim()
          .max(100)
          .optional()
          .transform((v) => (v === "" ? null : v)),
      })
      .parse(patch);
    await updateWhatsAppAccount(accountId, project.id, data);
  });
}

export async function deleteWhatsAppAccountAction(
  projectId: string,
  accountId: string
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await deleteWhatsAppAccount(accountId, project.id);
  });
}

const automationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  trigger: z.enum(automationTriggers),
  conditions: automationConditionsSchema,
  actions: z
    .array(automationActionSchema)
    .min(1, "Informe ao menos uma ação")
    .max(10),
  priority: z.number().int().min(0).max(1000).default(100),
});

export async function createAutomationAction(
  projectId: string,
  input: {
    name: string;
    trigger: string;
    conditions: string;
    actions: string;
    priority?: number;
  }
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    let conditions: unknown;
    let actions: unknown;
    try {
      conditions = JSON.parse(input.conditions || "{}");
      actions = JSON.parse(input.actions || "[]");
    } catch {
      throw new Error("Condições/ações precisam ser JSON válido");
    }
    const data = automationSchema.parse({ ...input, conditions, actions });
    const row = await createAutomation({
      projectId: project.id,
      name: data.name,
      trigger: data.trigger,
      conditions: data.conditions,
      actions: data.actions,
      priority: data.priority,
    });
    return { id: row.id };
  });
}

export async function toggleAutomationAction(
  projectId: string,
  automationId: string,
  enabled: boolean
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await setAutomationEnabled(automationId, project.id, enabled);
  });
}

export async function deleteAutomationAction(
  projectId: string,
  automationId: string
) {
  return await run(async () => {
    const project = await requireOwner(projectId);
    await deleteAutomation(automationId, project.id);
  });
}

export async function decideReservationAction(input: {
  projectId: string;
  code: string;
  decision: "approve" | "confirm" | "decline" | "cancel";
  message?: string;
  pmsNumber?: string;
  /** Valor em reais digitado na recepção (ex.: "350,00"). */
  amount?: string;
  paymentRef?: string;
}) {
  return await run(async () => {
    const project = await requireOwner(input.projectId);
    const session = await auth();
    const data = z
      .object({
        code: z.string().trim().min(3).max(20),
        decision: z.enum(["approve", "confirm", "decline", "cancel"]),
        message: z.string().max(1000).optional(),
        pmsNumber: pmsNumberSchema.optional(),
        amount: amountSchema.optional(),
        paymentRef: paymentRefSchema.optional(),
      })
      .parse(input);
    const result = await decideReservation({
      projectId: project.id,
      code: data.code,
      decision: data.decision,
      actor: `user:${session?.user?.id ?? "?"}`,
      message: data.message,
      pmsNumber: data.pmsNumber,
      amountCents: data.amount,
      paymentRef: data.paymentRef,
    });
    return { notified: result.notified, notifyError: result.notifyError };
  });
}

export async function setPmsReservationNumberAction(input: {
  projectId: string;
  code: string;
  pmsNumber: string;
}) {
  return await run(async () => {
    const project = await requireOwner(input.projectId);
    const data = z
      .object({
        code: z.string().trim().min(3).max(20),
        pmsNumber: pmsNumberSchema,
      })
      .parse(input);
    await setPmsReservationNumber({
      projectId: project.id,
      code: data.code,
      pmsNumber: data.pmsNumber,
    });
  });
}
