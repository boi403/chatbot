import { z } from "zod";

/** Tipos de job conhecidos (o agente só executa os que habilitar localmente). */
export const JOB_TYPES = [
  "ping",
  "run_command",
  "write_files",
  "read_file",
  "list_files",
] as const;

export type JobType = (typeof JOB_TYPES)[number];

export const automationConditionsSchema = z
  .object({
    containsAll: z.array(z.string()).optional(),
    containsAny: z.array(z.string()).optional(),
    regex: z.string().max(200).optional(),
    fromPhones: z.array(z.string()).optional(),
    eventName: z.string().optional(),
    accountId: z.string().uuid().optional(),
  })
  .strict();

export const automationActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("whatsapp.reply"), text: z.string().min(1) }),
  z.object({
    type: z.literal("whatsapp.send"),
    accountId: z.string().uuid(),
    to: z.string(),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal("ai.reply"),
    systemPrompt: z.string().optional(),
  }),
  z.object({ type: z.literal("webhook.post"), url: z.string().url() }),
  z.object({
    type: z.literal("agent.job"),
    agentId: z.string().uuid(),
    jobType: z.enum(JOB_TYPES),
    payload: z.record(z.unknown()),
  }),
  z.object({ type: z.literal("conversation.handoff") }),
]);
