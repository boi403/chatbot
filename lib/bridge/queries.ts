import "server-only";

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db/queries";
import {
  type AgentCapabilities,
  type Automation,
  type AutomationAction,
  type AutomationConditions,
  type AutomationTrigger,
  automation,
  type BridgeAgent,
  type BridgeAgentJob,
  type BridgeProject,
  bridgeAgent,
  bridgeAgentJob,
  bridgeApiKey,
  bridgeEvent,
  bridgeProject,
  bridgeWebhook,
  type WhatsAppAccount,
  type WhatsAppConversation,
  whatsappAccount,
  whatsappConversation,
  whatsappMessage,
} from "@/lib/db/schema";
import { encryptJson, generateToken, randomId, sha256 } from "./crypto";

export const API_KEY_SCOPES = [
  "ai",
  "whatsapp:send",
  "whatsapp:read",
  "agents",
  "events",
  "reservations",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/* --------------------------------- Projects -------------------------------- */

export async function createProject(input: {
  userId: string;
  name: string;
  description?: string;
}) {
  const [row] = await db.insert(bridgeProject).values(input).returning();
  return row;
}

export function listProjectsByUser(userId: string) {
  return db
    .select()
    .from(bridgeProject)
    .where(eq(bridgeProject.userId, userId))
    .orderBy(asc(bridgeProject.createdAt));
}

export async function getProjectForUser(
  projectId: string,
  userId: string
): Promise<BridgeProject | null> {
  const [row] = await db
    .select()
    .from(bridgeProject)
    .where(
      and(eq(bridgeProject.id, projectId), eq(bridgeProject.userId, userId))
    );
  return row ?? null;
}

export async function getProjectById(projectId: string) {
  const [row] = await db
    .select()
    .from(bridgeProject)
    .where(eq(bridgeProject.id, projectId));
  return row ?? null;
}

export async function deleteProject(projectId: string, userId: string) {
  await db
    .delete(bridgeProject)
    .where(
      and(eq(bridgeProject.id, projectId), eq(bridgeProject.userId, userId))
    );
}

/* --------------------------------- API keys -------------------------------- */

export async function createApiKey(input: {
  projectId: string;
  name: string;
  scopes: ApiKeyScope[];
}) {
  const { token, prefix, hash } = generateToken("brk");
  const [row] = await db
    .insert(bridgeApiKey)
    .values({
      projectId: input.projectId,
      name: input.name,
      scopes: input.scopes,
      keyPrefix: prefix,
      keyHash: hash,
    })
    .returning({ id: bridgeApiKey.id, keyPrefix: bridgeApiKey.keyPrefix });
  // O token completo só é retornado aqui; no banco fica apenas o hash.
  return { ...row, token };
}

export function listApiKeys(projectId: string) {
  return db
    .select({
      id: bridgeApiKey.id,
      name: bridgeApiKey.name,
      keyPrefix: bridgeApiKey.keyPrefix,
      scopes: bridgeApiKey.scopes,
      lastUsedAt: bridgeApiKey.lastUsedAt,
      revokedAt: bridgeApiKey.revokedAt,
      createdAt: bridgeApiKey.createdAt,
    })
    .from(bridgeApiKey)
    .where(eq(bridgeApiKey.projectId, projectId))
    .orderBy(desc(bridgeApiKey.createdAt));
}

export async function revokeApiKey(id: string, projectId: string) {
  await db
    .update(bridgeApiKey)
    .set({ revokedAt: new Date() })
    .where(and(eq(bridgeApiKey.id, id), eq(bridgeApiKey.projectId, projectId)));
}

export async function findActiveApiKey(token: string) {
  const [row] = await db
    .select({ key: bridgeApiKey, project: bridgeProject })
    .from(bridgeApiKey)
    .innerJoin(bridgeProject, eq(bridgeApiKey.projectId, bridgeProject.id))
    .where(
      and(
        eq(bridgeApiKey.keyHash, sha256(token)),
        isNull(bridgeApiKey.revokedAt)
      )
    );
  if (!row) {
    return null;
  }
  // Não bloqueia a requisição esperando o update.
  db.update(bridgeApiKey)
    .set({ lastUsedAt: new Date() })
    .where(eq(bridgeApiKey.id, row.key.id))
    .catch(() => undefined);
  return row;
}

/* --------------------------------- Webhooks -------------------------------- */

export async function createWebhook(input: {
  projectId: string;
  url: string;
  events: string[];
}) {
  const { token } = generateToken("whs");
  const [row] = await db
    .insert(bridgeWebhook)
    .values({ ...input, secret: token })
    .returning();
  return row;
}

export function listWebhooks(projectId: string) {
  return db
    .select()
    .from(bridgeWebhook)
    .where(eq(bridgeWebhook.projectId, projectId))
    .orderBy(desc(bridgeWebhook.createdAt));
}

export async function deleteWebhook(id: string, projectId: string) {
  await db
    .delete(bridgeWebhook)
    .where(
      and(eq(bridgeWebhook.id, id), eq(bridgeWebhook.projectId, projectId))
    );
}

export function listActiveWebhooks(projectId: string) {
  return db
    .select()
    .from(bridgeWebhook)
    .where(
      and(
        eq(bridgeWebhook.projectId, projectId),
        eq(bridgeWebhook.active, true)
      )
    );
}

/* ---------------------------------- Agents --------------------------------- */

export async function createAgent(input: { projectId: string; name: string }) {
  const { token, prefix, hash } = generateToken("bra");
  const [row] = await db
    .insert(bridgeAgent)
    .values({ ...input, tokenPrefix: prefix, tokenHash: hash })
    .returning({ id: bridgeAgent.id, name: bridgeAgent.name });
  return { ...row, token };
}

export function listAgents(projectId: string) {
  return db
    .select({
      id: bridgeAgent.id,
      name: bridgeAgent.name,
      tokenPrefix: bridgeAgent.tokenPrefix,
      hostname: bridgeAgent.hostname,
      platform: bridgeAgent.platform,
      capabilities: bridgeAgent.capabilities,
      lastSeenAt: bridgeAgent.lastSeenAt,
      revokedAt: bridgeAgent.revokedAt,
      createdAt: bridgeAgent.createdAt,
    })
    .from(bridgeAgent)
    .where(eq(bridgeAgent.projectId, projectId))
    .orderBy(asc(bridgeAgent.createdAt));
}

export function listAgentsForUser(userId: string) {
  return db
    .select({
      id: bridgeAgent.id,
      name: bridgeAgent.name,
      projectId: bridgeAgent.projectId,
      projectName: bridgeProject.name,
      hostname: bridgeAgent.hostname,
      platform: bridgeAgent.platform,
      capabilities: bridgeAgent.capabilities,
      lastSeenAt: bridgeAgent.lastSeenAt,
    })
    .from(bridgeAgent)
    .innerJoin(bridgeProject, eq(bridgeAgent.projectId, bridgeProject.id))
    .where(
      and(eq(bridgeProject.userId, userId), isNull(bridgeAgent.revokedAt))
    );
}

export async function getAgentInProject(agentId: string, projectId: string) {
  const [row] = await db
    .select()
    .from(bridgeAgent)
    .where(
      and(
        eq(bridgeAgent.id, agentId),
        eq(bridgeAgent.projectId, projectId),
        isNull(bridgeAgent.revokedAt)
      )
    );
  return row ?? null;
}

export async function getAgentForUser(agentId: string, userId: string) {
  const [row] = await db
    .select({ agent: bridgeAgent })
    .from(bridgeAgent)
    .innerJoin(bridgeProject, eq(bridgeAgent.projectId, bridgeProject.id))
    .where(
      and(
        eq(bridgeAgent.id, agentId),
        eq(bridgeProject.userId, userId),
        isNull(bridgeAgent.revokedAt)
      )
    );
  return row?.agent ?? null;
}

export async function findActiveAgent(
  token: string
): Promise<BridgeAgent | null> {
  const [row] = await db
    .select()
    .from(bridgeAgent)
    .where(
      and(
        eq(bridgeAgent.tokenHash, sha256(token)),
        isNull(bridgeAgent.revokedAt)
      )
    );
  return row ?? null;
}

export async function recordAgentHeartbeat(
  agentId: string,
  info: {
    hostname?: string;
    platform?: string;
    capabilities?: AgentCapabilities;
  }
) {
  await db
    .update(bridgeAgent)
    .set({ ...info, lastSeenAt: new Date() })
    .where(eq(bridgeAgent.id, agentId));
}

export async function revokeAgent(id: string, projectId: string) {
  await db
    .update(bridgeAgent)
    .set({ revokedAt: new Date() })
    .where(and(eq(bridgeAgent.id, id), eq(bridgeAgent.projectId, projectId)));
}

/* ----------------------------------- Jobs ---------------------------------- */

export async function enqueueAgentJob(input: {
  agentId: string;
  type: string;
  payload: Record<string, unknown>;
  requestedBy: string;
}) {
  const [row] = await db.insert(bridgeAgentJob).values(input).returning();
  return row;
}

/**
 * Reserva atomicamente o próximo job pendente do agente.
 * FOR UPDATE SKIP LOCKED evita que dois processos do mesmo agente
 * peguem o mesmo job.
 */
export async function claimNextAgentJob(
  agentId: string
): Promise<BridgeAgentJob | null> {
  const rows = await db.execute(sql`
    UPDATE "BridgeAgentJob"
       SET "status" = 'running', "startedAt" = now()
     WHERE "id" = (
       SELECT "id" FROM "BridgeAgentJob"
        WHERE "agentId" = ${agentId} AND "status" = 'pending'
        ORDER BY "createdAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     )
    RETURNING *
  `);
  const row = (rows as unknown as BridgeAgentJob[])[0];
  return row ?? null;
}

export async function finishAgentJob(input: {
  jobId: string;
  agentId: string;
  status: "succeeded" | "failed";
  result?: unknown;
  error?: string;
}) {
  const [row] = await db
    .update(bridgeAgentJob)
    .set({
      status: input.status,
      result: input.result ?? null,
      error: input.error ?? null,
      finishedAt: new Date(),
    })
    .where(
      and(
        eq(bridgeAgentJob.id, input.jobId),
        eq(bridgeAgentJob.agentId, input.agentId),
        eq(bridgeAgentJob.status, "running")
      )
    )
    .returning();
  return row ?? null;
}

export async function getAgentJob(jobId: string) {
  const [row] = await db
    .select({ job: bridgeAgentJob, projectId: bridgeAgent.projectId })
    .from(bridgeAgentJob)
    .innerJoin(bridgeAgent, eq(bridgeAgentJob.agentId, bridgeAgent.id))
    .where(eq(bridgeAgentJob.id, jobId));
  return row ?? null;
}

export function listAgentJobs(agentIds: string[], limit = 20) {
  if (agentIds.length === 0) {
    return Promise.resolve([]);
  }
  return db
    .select()
    .from(bridgeAgentJob)
    .where(inArray(bridgeAgentJob.agentId, agentIds))
    .orderBy(desc(bridgeAgentJob.createdAt))
    .limit(limit);
}

/* --------------------------------- WhatsApp -------------------------------- */

export async function createWhatsAppAccount(input: {
  projectId: string;
  name: string;
  provider: "cloud" | "evolution";
  config: Record<string, string>;
  secrets: Record<string, string>;
  aiAutoReply?: boolean;
  aiSystemPrompt?: string;
}) {
  const { secrets, ...rest } = input;
  const [row] = await db
    .insert(whatsappAccount)
    .values({
      ...rest,
      encryptedSecrets: encryptJson(secrets),
      verifyToken: randomId(16),
    })
    .returning();
  return row;
}

export async function getWhatsAppAccount(
  id: string
): Promise<WhatsAppAccount | null> {
  const [row] = await db
    .select()
    .from(whatsappAccount)
    .where(eq(whatsappAccount.id, id));
  return row ?? null;
}

export async function getWhatsAppAccountInProject(
  id: string,
  projectId: string
) {
  const [row] = await db
    .select()
    .from(whatsappAccount)
    .where(
      and(eq(whatsappAccount.id, id), eq(whatsappAccount.projectId, projectId))
    );
  return row ?? null;
}

export async function getWhatsAppAccountForUser(id: string, userId: string) {
  const [row] = await db
    .select({ account: whatsappAccount })
    .from(whatsappAccount)
    .innerJoin(bridgeProject, eq(whatsappAccount.projectId, bridgeProject.id))
    .where(and(eq(whatsappAccount.id, id), eq(bridgeProject.userId, userId)));
  return row?.account ?? null;
}

export function listWhatsAppAccounts(projectId: string) {
  return db
    .select()
    .from(whatsappAccount)
    .where(eq(whatsappAccount.projectId, projectId))
    .orderBy(asc(whatsappAccount.createdAt));
}

export function listWhatsAppAccountsForUser(userId: string) {
  return db
    .select({
      id: whatsappAccount.id,
      name: whatsappAccount.name,
      provider: whatsappAccount.provider,
      projectId: whatsappAccount.projectId,
      projectName: bridgeProject.name,
      aiAutoReply: whatsappAccount.aiAutoReply,
      active: whatsappAccount.active,
    })
    .from(whatsappAccount)
    .innerJoin(bridgeProject, eq(whatsappAccount.projectId, bridgeProject.id))
    .where(eq(bridgeProject.userId, userId));
}

export async function updateWhatsAppAccount(
  id: string,
  projectId: string,
  patch: Partial<
    Pick<
      WhatsAppAccount,
      | "aiAutoReply"
      | "aiSystemPrompt"
      | "active"
      | "reservationsEnabled"
      | "pixKey"
      | "pixHolder"
    >
  >
) {
  await db
    .update(whatsappAccount)
    .set(patch)
    .where(
      and(eq(whatsappAccount.id, id), eq(whatsappAccount.projectId, projectId))
    );
}

export async function deleteWhatsAppAccount(id: string, projectId: string) {
  await db
    .delete(whatsappAccount)
    .where(
      and(eq(whatsappAccount.id, id), eq(whatsappAccount.projectId, projectId))
    );
}

export async function upsertConversation(input: {
  accountId: string;
  contactPhone: string;
  contactName?: string | null;
}): Promise<WhatsAppConversation> {
  const [row] = await db
    .insert(whatsappConversation)
    .values({
      accountId: input.accountId,
      contactPhone: input.contactPhone,
      contactName: input.contactName ?? null,
    })
    .onConflictDoUpdate({
      target: [
        whatsappConversation.accountId,
        whatsappConversation.contactPhone,
      ],
      set: {
        lastMessageAt: new Date(),
        ...(input.contactName ? { contactName: input.contactName } : {}),
      },
    })
    .returning();
  return row;
}

/** Retorna null se a mensagem (providerMessageId) já foi registrada. */
export async function insertWhatsAppMessage(input: {
  conversationId: string;
  direction: "in" | "out";
  type: string;
  text?: string | null;
  providerMessageId?: string | null;
  status?: string | null;
  source: string;
  raw?: unknown;
}) {
  const [row] = await db
    .insert(whatsappMessage)
    .values(input)
    .onConflictDoNothing({ target: whatsappMessage.providerMessageId })
    .returning();
  return row ?? null;
}

export async function updateWhatsAppMessageStatus(
  providerMessageId: string,
  status: string
) {
  await db
    .update(whatsappMessage)
    .set({ status })
    .where(eq(whatsappMessage.providerMessageId, providerMessageId));
}

export function listConversations(accountId: string, limit = 50) {
  return db
    .select()
    .from(whatsappConversation)
    .where(eq(whatsappConversation.accountId, accountId))
    .orderBy(desc(whatsappConversation.lastMessageAt))
    .limit(limit);
}

export async function getConversation(accountId: string, contactPhone: string) {
  const [row] = await db
    .select()
    .from(whatsappConversation)
    .where(
      and(
        eq(whatsappConversation.accountId, accountId),
        eq(whatsappConversation.contactPhone, contactPhone)
      )
    );
  return row ?? null;
}

export async function setConversationAi(
  conversationId: string,
  aiEnabled: boolean
) {
  await db
    .update(whatsappConversation)
    .set({ aiEnabled })
    .where(eq(whatsappConversation.id, conversationId));
}

/** Últimas N mensagens em ordem cronológica. */
export async function listRecentMessages(conversationId: string, limit = 20) {
  const rows = await db
    .select()
    .from(whatsappMessage)
    .where(eq(whatsappMessage.conversationId, conversationId))
    .orderBy(desc(whatsappMessage.createdAt))
    .limit(limit);
  return rows.reverse();
}

/* -------------------------------- Automations ------------------------------ */

export async function createAutomation(input: {
  projectId: string;
  name: string;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  actions: AutomationAction[];
  stopOnMatch?: boolean;
  priority?: number;
}) {
  const [row] = await db.insert(automation).values(input).returning();
  return row;
}

export function listAutomations(projectId: string) {
  return db
    .select()
    .from(automation)
    .where(eq(automation.projectId, projectId))
    .orderBy(asc(automation.priority), asc(automation.createdAt));
}

export function listEnabledAutomations(
  projectId: string,
  trigger: AutomationTrigger
): Promise<Automation[]> {
  return db
    .select()
    .from(automation)
    .where(
      and(
        eq(automation.projectId, projectId),
        eq(automation.trigger, trigger),
        eq(automation.enabled, true)
      )
    )
    .orderBy(asc(automation.priority), asc(automation.createdAt));
}

export async function setAutomationEnabled(
  id: string,
  projectId: string,
  enabled: boolean
) {
  await db
    .update(automation)
    .set({ enabled })
    .where(and(eq(automation.id, id), eq(automation.projectId, projectId)));
}

export async function deleteAutomation(id: string, projectId: string) {
  await db
    .delete(automation)
    .where(and(eq(automation.id, id), eq(automation.projectId, projectId)));
}

/* ---------------------------------- Events --------------------------------- */

export async function insertBridgeEvent(input: {
  projectId: string;
  type: string;
  payload: unknown;
}) {
  const [row] = await db.insert(bridgeEvent).values(input).returning();
  return row;
}

export function listBridgeEvents(projectId: string, limit = 30) {
  return db
    .select()
    .from(bridgeEvent)
    .where(eq(bridgeEvent.projectId, projectId))
    .orderBy(desc(bridgeEvent.createdAt))
    .limit(limit);
}
