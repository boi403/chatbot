export class BridgeError extends Error {
  status: number;
  code: string;
}

export type BridgeJob = {
  id: string;
  agentId: string;
  type: "ping" | "run_command" | "write_files" | "read_file" | "list_files";
  status: "pending" | "running" | "succeeded" | "failed" | "cancelled";
  result: unknown;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export class BridgeClient {
  constructor(options: { baseUrl: string; apiKey: string; timeoutMs?: number });
  health(): Promise<{ ok: true; project: { id: string; name: string } }>;
  generate(input: {
    prompt: string;
    mode?: "text" | "code";
    language?: string;
    system?: string;
    context?: string;
  }): Promise<
    | { mode: "text"; text: string }
    | {
        mode: "code";
        language: string;
        files: { path: string; content: string }[];
        instructions: string;
      }
  >;
  listWhatsAppAccounts(): Promise<{
    accounts: { id: string; name: string; provider: string }[];
  }>;
  sendWhatsApp(input: {
    accountId: string;
    to: string;
    text: string;
  }): Promise<{ ok: true; providerMessageId: string | null }>;
  listConversations(input: {
    accountId: string;
    limit?: number;
  }): Promise<{ conversations: unknown[] }>;
  getConversation(input: {
    accountId: string;
    phone: string;
    limit?: number;
  }): Promise<{ conversation: unknown; messages: unknown[] }>;
  setConversationAi(input: {
    accountId: string;
    phone: string;
    aiEnabled: boolean;
  }): Promise<{ ok: true }>;
  listAgents(): Promise<{ agents: unknown[] }>;
  createJob(input: {
    agentId: string;
    type: BridgeJob["type"];
    payload?: Record<string, unknown>;
  }): Promise<{ job: BridgeJob }>;
  getJob(jobId: string): Promise<{ job: BridgeJob }>;
  runJob(input: {
    agentId: string;
    type: BridgeJob["type"];
    payload?: Record<string, unknown>;
    timeoutMs?: number;
    intervalMs?: number;
  }): Promise<BridgeJob>;
  emitEvent(input: {
    name: string;
    data?: Record<string, unknown>;
    text?: string;
  }): Promise<{ accepted: true }>;
}

export function verifyBridgeSignature(input: {
  rawBody: string;
  signatureHeader: string;
  secret: string;
  toleranceSeconds?: number;
}): boolean;
