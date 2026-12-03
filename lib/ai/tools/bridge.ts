import { tool } from "ai";
import type { Session } from "next-auth";
import { z } from "zod";
import { createValidatedJob } from "@/lib/bridge/jobs";
import {
  createAutomation as createAutomationRow,
  getAgentForUser,
  getAgentJob,
  getConversation,
  getProjectForUser,
  getWhatsAppAccountForUser,
  listAgentsForUser,
  listConversations,
  listProjectsByUser,
  listRecentMessages,
  listWhatsAppAccountsForUser,
} from "@/lib/bridge/queries";
import {
  automationActionSchema,
  automationConditionsSchema,
  JOB_TYPES,
} from "@/lib/bridge/schemas";
import { automationTriggers } from "@/lib/db/schema";
import { normalizePhone } from "@/lib/whatsapp/providers";
import { sendWhatsAppText } from "@/lib/whatsapp/service";

export const bridgeToolNames = [
  "bridgeOverview",
  "whatsappListConversations",
  "whatsappReadConversation",
  "whatsappSendMessage",
  "runAgentJob",
  "createAutomation",
] as const;

const JOB_WAIT_MS = 25_000;

async function waitForJob(jobId: string) {
  const deadline = Date.now() + JOB_WAIT_MS;
  while (Date.now() < deadline) {
    const found = await getAgentJob(jobId);
    if (found && !["pending", "running"].includes(found.job.status)) {
      return found.job;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

export const bridgeTools = ({ session }: { session: Session }) => {
  const userId = session.user.id;
  // Convidados (guest) não acessam o Bridge: são contas temporárias.
  const allowed = session.user.type === "regular";
  const denied = {
    error: "Faça login com uma conta registrada para usar o Bridge.",
  };

  return {
    bridgeOverview: tool({
      description:
        "Lista projetos do Bridge, contas de WhatsApp e agentes (computadores conectados) do usuário, com IDs. Use antes de qualquer ação de WhatsApp, agente ou automação.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!allowed) {
          return denied;
        }
        const [projects, accounts, agents] = await Promise.all([
          listProjectsByUser(userId),
          listWhatsAppAccountsForUser(userId),
          listAgentsForUser(userId),
        ]);
        const onlineCutoff = Date.now() - 90_000;
        return {
          projects: projects.map((p) => ({ id: p.id, name: p.name })),
          whatsappAccounts: accounts,
          agents: agents.map((a) => ({
            ...a,
            online: Boolean(
              a.lastSeenAt && a.lastSeenAt.getTime() > onlineCutoff
            ),
          })),
        };
      },
    }),

    whatsappListConversations: tool({
      description: "Lista as conversas mais recentes de uma conta de WhatsApp.",
      inputSchema: z.object({
        accountId: z.string().uuid(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      execute: async ({ accountId, limit }) => {
        if (!allowed) {
          return denied;
        }
        const account = await getWhatsAppAccountForUser(accountId, userId);
        if (!account) {
          return { error: "Conta não encontrada" };
        }
        return { conversations: await listConversations(account.id, limit) };
      },
    }),

    whatsappReadConversation: tool({
      description: "Lê as últimas mensagens de uma conversa de WhatsApp.",
      inputSchema: z.object({
        accountId: z.string().uuid(),
        phone: z
          .string()
          .describe("Telefone do contato, formato internacional"),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      execute: async ({ accountId, phone, limit }) => {
        if (!allowed) {
          return denied;
        }
        const account = await getWhatsAppAccountForUser(accountId, userId);
        if (!account) {
          return { error: "Conta não encontrada" };
        }
        const conversation = await getConversation(
          account.id,
          normalizePhone(phone)
        );
        if (!conversation) {
          return { error: "Conversa não encontrada" };
        }
        const messages = await listRecentMessages(conversation.id, limit);
        return {
          conversation,
          messages: messages.map((m) => ({
            direction: m.direction,
            text: m.text,
            source: m.source,
            status: m.status,
            createdAt: m.createdAt,
          })),
        };
      },
    }),

    whatsappSendMessage: tool({
      description:
        "Envia uma mensagem de texto pelo WhatsApp. Requer aprovação do usuário. Na Cloud API (Meta), fora da janela de 24h só é possível enviar templates aprovados.",
      inputSchema: z.object({
        accountId: z.string().uuid(),
        to: z.string().describe("Telefone com DDI e DDD, ex.: 5511999999999"),
        text: z.string().min(1).max(4096),
      }),
      needsApproval: true,
      execute: async ({ accountId, to, text }) => {
        if (!allowed) {
          return denied;
        }
        const account = await getWhatsAppAccountForUser(accountId, userId);
        if (!account) {
          return { error: "Conta não encontrada" };
        }
        try {
          const result = await sendWhatsAppText({
            account,
            to,
            text,
            source: `user:${userId}`,
          });
          return { ok: true, providerMessageId: result.providerMessageId };
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : "Falha ao enviar",
          };
        }
      },
    }),

    runAgentJob: tool({
      description: `Executa um job em um computador conectado (agente). Requer aprovação. Tipos:
- ping: testa conexão.
- run_command: { command: nome de um comando PRÉ-DEFINIDO no agente, args?: string[] }.
- write_files: { workspace, files: [{ path, content }] } grava código gerado em um workspace permitido.
- read_file: { workspace, path }.
- list_files: { workspace, path? }.
Use bridgeOverview para ver comandos e workspaces disponíveis de cada agente.`,
      inputSchema: z.object({
        agentId: z.string().uuid(),
        type: z.enum(JOB_TYPES),
        payload: z.record(z.unknown()).default({}),
      }),
      needsApproval: true,
      execute: async ({ agentId, type, payload }) => {
        if (!allowed) {
          return denied;
        }
        const agent = await getAgentForUser(agentId, userId);
        if (!agent) {
          return { error: "Agente não encontrado" };
        }
        try {
          const job = await createValidatedJob({
            agent,
            type,
            payload,
            requestedBy: `user:${userId}`,
          });
          const finished = await waitForJob(job.id);
          if (!finished) {
            return {
              jobId: job.id,
              status: "pending",
              note: "Job enfileirado; o agente ainda não respondeu (pode estar offline).",
            };
          }
          return {
            jobId: finished.id,
            status: finished.status,
            result: finished.result,
            error: finished.error,
          };
        } catch (error) {
          return {
            error:
              error instanceof Error ? error.message : "Falha ao criar job",
          };
        }
      },
    }),

    createAutomation: tool({
      description: `Cria uma automação no projeto. Requer aprovação.
Triggers: "whatsapp.message.received" (mensagem recebida) ou "bridge.event" (evento enviado por outro projeto via API).
Condições opcionais: containsAll, containsAny, regex, fromPhones, eventName, accountId.
Ações: whatsapp.reply, whatsapp.send, ai.reply, webhook.post, agent.job, conversation.handoff.
Textos aceitam {{text}}, {{from}}, {{contactName}}, {{data.campo}}.`,
      inputSchema: z.object({
        projectId: z.string().uuid(),
        name: z.string().min(1).max(100),
        trigger: z.enum(automationTriggers),
        conditions: automationConditionsSchema.default({}),
        actions: z.array(automationActionSchema).min(1).max(10),
        priority: z.number().int().min(0).max(1000).default(100),
        stopOnMatch: z.boolean().default(true),
      }),
      needsApproval: true,
      execute: async (input) => {
        if (!allowed) {
          return denied;
        }
        const project = await getProjectForUser(input.projectId, userId);
        if (!project) {
          return { error: "Projeto não encontrado" };
        }
        const row = await createAutomationRow(input);
        return { ok: true, automationId: row.id, name: row.name };
      },
    }),
  };
};
