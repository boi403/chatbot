import "server-only";

import { z } from "zod";
import type { BridgeAgent } from "@/lib/db/schema";
import { emitBridgeEvent } from "./events";
import { BridgeHttpError } from "./http";
import { enqueueAgentJob } from "./queries";

import { JOB_TYPES } from "./schemas";

export { JOB_TYPES } from "./schemas";

export const jobPayloadSchemas = {
  ping: z.object({}).passthrough(),
  run_command: z.object({
    command: z
      .string()
      .min(1)
      .max(64)
      .describe("Nome de um comando pré-definido no agente"),
    args: z.array(z.string().max(500)).max(20).optional(),
  }),
  write_files: z.object({
    workspace: z.string().min(1).max(64),
    files: z
      .array(
        z.object({
          path: z.string().min(1).max(300),
          content: z.string().max(500_000),
        })
      )
      .min(1)
      .max(50),
  }),
  read_file: z.object({
    workspace: z.string().min(1).max(64),
    path: z.string().min(1).max(300),
  }),
  list_files: z.object({
    workspace: z.string().min(1).max(64),
    path: z.string().max(300).optional(),
  }),
} satisfies Record<(typeof JOB_TYPES)[number], z.ZodTypeAny>;

export const createJobSchema = z.object({
  type: z.enum(JOB_TYPES),
  payload: z.record(z.unknown()).default({}),
});

export async function createValidatedJob(input: {
  agent: Pick<BridgeAgent, "id" | "projectId" | "capabilities">;
  type: (typeof JOB_TYPES)[number];
  payload: Record<string, unknown>;
  requestedBy: string;
}) {
  const parsed = jobPayloadSchemas[input.type].safeParse(input.payload);
  if (!parsed.success) {
    throw new BridgeHttpError(
      400,
      "validation_error",
      parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")
    );
  }
  const supported = input.agent.capabilities?.jobTypes;
  if (supported && !supported.includes(input.type)) {
    throw new BridgeHttpError(
      400,
      "unsupported_job",
      `Agente não habilita jobs do tipo "${input.type}". Suportados: ${supported.join(", ")}`
    );
  }
  const job = await enqueueAgentJob({
    agentId: input.agent.id,
    type: input.type,
    payload: parsed.data as Record<string, unknown>,
    requestedBy: input.requestedBy,
  });
  await emitBridgeEvent(input.agent.projectId, "agent.job.created", {
    jobId: job.id,
    agentId: input.agent.id,
    type: job.type,
    requestedBy: input.requestedBy,
  });
  return job;
}
