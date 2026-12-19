import type { InferSelectModel } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const user = pgTable("User", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  email: varchar("email", { length: 64 }).notNull(),
  password: varchar("password", { length: 64 }),
});

export type User = InferSelectModel<typeof user>;

export const chat = pgTable("Chat", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  createdAt: timestamp("createdAt").notNull(),
  title: text("title").notNull(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id),
  visibility: varchar("visibility", { enum: ["public", "private"] })
    .notNull()
    .default("private"),
});

export type Chat = InferSelectModel<typeof chat>;

// DEPRECATED: The following schema is deprecated and will be removed in the future.
// Read the migration guide at https://chatbot.dev/docs/migration-guides/message-parts
export const messageDeprecated = pgTable("Message", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chatId: uuid("chatId")
    .notNull()
    .references(() => chat.id),
  role: varchar("role").notNull(),
  content: json("content").notNull(),
  createdAt: timestamp("createdAt").notNull(),
});

export type MessageDeprecated = InferSelectModel<typeof messageDeprecated>;

export const message = pgTable("Message_v2", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chatId: uuid("chatId")
    .notNull()
    .references(() => chat.id),
  role: varchar("role").notNull(),
  parts: json("parts").notNull(),
  attachments: json("attachments").notNull(),
  createdAt: timestamp("createdAt").notNull(),
});

export type DBMessage = InferSelectModel<typeof message>;

// DEPRECATED: The following schema is deprecated and will be removed in the future.
// Read the migration guide at https://chatbot.dev/docs/migration-guides/message-parts
export const voteDeprecated = pgTable(
  "Vote",
  {
    chatId: uuid("chatId")
      .notNull()
      .references(() => chat.id),
    messageId: uuid("messageId")
      .notNull()
      .references(() => messageDeprecated.id),
    isUpvoted: boolean("isUpvoted").notNull(),
  },
  (table) => {
    return {
      pk: primaryKey({ columns: [table.chatId, table.messageId] }),
    };
  }
);

export type VoteDeprecated = InferSelectModel<typeof voteDeprecated>;

export const vote = pgTable(
  "Vote_v2",
  {
    chatId: uuid("chatId")
      .notNull()
      .references(() => chat.id),
    messageId: uuid("messageId")
      .notNull()
      .references(() => message.id),
    isUpvoted: boolean("isUpvoted").notNull(),
  },
  (table) => {
    return {
      pk: primaryKey({ columns: [table.chatId, table.messageId] }),
    };
  }
);

export type Vote = InferSelectModel<typeof vote>;

export const document = pgTable(
  "Document",
  {
    id: uuid("id").notNull().defaultRandom(),
    createdAt: timestamp("createdAt").notNull(),
    title: text("title").notNull(),
    content: text("content"),
    kind: varchar("text", { enum: ["text", "code", "image", "sheet"] })
      .notNull()
      .default("text"),
    userId: uuid("userId")
      .notNull()
      .references(() => user.id),
  },
  (table) => {
    return {
      pk: primaryKey({ columns: [table.id, table.createdAt] }),
    };
  }
);

export type Document = InferSelectModel<typeof document>;

export const suggestion = pgTable(
  "Suggestion",
  {
    id: uuid("id").notNull().defaultRandom(),
    documentId: uuid("documentId").notNull(),
    documentCreatedAt: timestamp("documentCreatedAt").notNull(),
    originalText: text("originalText").notNull(),
    suggestedText: text("suggestedText").notNull(),
    description: text("description"),
    isResolved: boolean("isResolved").notNull().default(false),
    userId: uuid("userId")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.id] }),
    documentRef: foreignKey({
      columns: [table.documentId, table.documentCreatedAt],
      foreignColumns: [document.id, document.createdAt],
    }),
  })
);

export type Suggestion = InferSelectModel<typeof suggestion>;

export const stream = pgTable(
  "Stream",
  {
    id: uuid("id").notNull().defaultRandom(),
    chatId: uuid("chatId").notNull(),
    createdAt: timestamp("createdAt").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.id] }),
    chatRef: foreignKey({
      columns: [table.chatId],
      foreignColumns: [chat.id],
    }),
  })
);

export type Stream = InferSelectModel<typeof stream>;

/* -------------------------------------------------------------------------- */
/*                                   BRIDGE                                   */
/*  Hub multi-projeto: projetos externos (API key), agentes em computadores,  */
/*  contas WhatsApp, automações e webhooks de saída.                          */
/* -------------------------------------------------------------------------- */

export const bridgeProject = pgTable(
  "BridgeProject",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    userId: uuid("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    description: text("description"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    userIdx: index("BridgeProject_userId_idx").on(table.userId),
  })
);

export type BridgeProject = InferSelectModel<typeof bridgeProject>;

export const bridgeApiKey = pgTable(
  "BridgeApiKey",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    keyPrefix: varchar("keyPrefix", { length: 16 }).notNull(),
    keyHash: varchar("keyHash", { length: 64 }).notNull(),
    scopes: json("scopes").$type<string[]>().notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    revokedAt: timestamp("revokedAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    hashIdx: uniqueIndex("BridgeApiKey_keyHash_idx").on(table.keyHash),
  })
);

export type BridgeApiKey = InferSelectModel<typeof bridgeApiKey>;

export const bridgeWebhook = pgTable(
  "BridgeWebhook",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secret: varchar("secret", { length: 128 }).notNull(),
    events: json("events").$type<string[]>().notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("BridgeWebhook_projectId_idx").on(table.projectId),
  })
);

export type BridgeWebhook = InferSelectModel<typeof bridgeWebhook>;

export const bridgeAgent = pgTable(
  "BridgeAgent",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    tokenPrefix: varchar("tokenPrefix", { length: 16 }).notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    hostname: varchar("hostname", { length: 255 }),
    platform: varchar("platform", { length: 64 }),
    capabilities: json("capabilities").$type<AgentCapabilities>(),
    lastSeenAt: timestamp("lastSeenAt"),
    revokedAt: timestamp("revokedAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    hashIdx: uniqueIndex("BridgeAgent_tokenHash_idx").on(table.tokenHash),
    projectIdx: index("BridgeAgent_projectId_idx").on(table.projectId),
  })
);

export type AgentCapabilities = {
  jobTypes: string[];
  commands?: string[];
  workspaces?: string[];
  version?: string;
};

export type BridgeAgent = InferSelectModel<typeof bridgeAgent>;

export const agentJobStatus = [
  "pending",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export const bridgeAgentJob = pgTable(
  "BridgeAgentJob",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    agentId: uuid("agentId")
      .notNull()
      .references(() => bridgeAgent.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 64 }).notNull(),
    payload: json("payload").notNull(),
    status: varchar("status", { enum: agentJobStatus })
      .notNull()
      .default("pending"),
    result: json("result"),
    error: text("error"),
    requestedBy: varchar("requestedBy", { length: 128 }).notNull(),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
    startedAt: timestamp("startedAt"),
    finishedAt: timestamp("finishedAt"),
  },
  (table) => ({
    queueIdx: index("BridgeAgentJob_agent_status_idx").on(
      table.agentId,
      table.status,
      table.createdAt
    ),
  })
);

export type BridgeAgentJob = InferSelectModel<typeof bridgeAgentJob>;

export const whatsappAccount = pgTable(
  "WhatsAppAccount",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    provider: varchar("provider", { enum: ["cloud", "evolution"] }).notNull(),
    /** Config não-secreta (phoneNumberId, baseUrl, instance, ...) */
    config: json("config").$type<Record<string, string>>().notNull(),
    /** Credenciais criptografadas (AES-256-GCM) com BRIDGE_ENCRYPTION_KEY */
    encryptedSecrets: text("encryptedSecrets").notNull(),
    /** Token usado no GET de verificação do webhook (Meta) */
    verifyToken: varchar("verifyToken", { length: 64 }).notNull(),
    aiAutoReply: boolean("aiAutoReply").notNull().default(false),
    aiSystemPrompt: text("aiSystemPrompt"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("WhatsAppAccount_projectId_idx").on(table.projectId),
  })
);

export type WhatsAppAccount = InferSelectModel<typeof whatsappAccount>;

export const whatsappConversation = pgTable(
  "WhatsAppConversation",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    accountId: uuid("accountId")
      .notNull()
      .references(() => whatsappAccount.id, { onDelete: "cascade" }),
    contactPhone: varchar("contactPhone", { length: 32 }).notNull(),
    contactName: varchar("contactName", { length: 255 }),
    /** false = atendimento humano assumiu (handoff) */
    aiEnabled: boolean("aiEnabled").notNull().default(true),
    lastMessageAt: timestamp("lastMessageAt").notNull().defaultNow(),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    contactIdx: uniqueIndex("WhatsAppConversation_account_contact_idx").on(
      table.accountId,
      table.contactPhone
    ),
  })
);

export type WhatsAppConversation = InferSelectModel<
  typeof whatsappConversation
>;

export const whatsappMessage = pgTable(
  "WhatsAppMessage",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    conversationId: uuid("conversationId")
      .notNull()
      .references(() => whatsappConversation.id, { onDelete: "cascade" }),
    direction: varchar("direction", { enum: ["in", "out"] }).notNull(),
    type: varchar("type", { length: 32 }).notNull(),
    text: text("text"),
    providerMessageId: varchar("providerMessageId", { length: 255 }),
    status: varchar("status", { length: 32 }),
    /** "contact" | "ai" | "automation" | "api:<projectId>" | "user:<userId>" */
    source: varchar("source", { length: 128 }).notNull(),
    raw: json("raw"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    convIdx: index("WhatsAppMessage_conversation_createdAt_idx").on(
      table.conversationId,
      table.createdAt
    ),
    providerIdx: uniqueIndex("WhatsAppMessage_providerMessageId_idx").on(
      table.providerMessageId
    ),
  })
);

export type WhatsAppMessage = InferSelectModel<typeof whatsappMessage>;

export const automationTriggers = [
  "whatsapp.message.received",
  "bridge.event",
] as const;

export type AutomationTrigger = (typeof automationTriggers)[number];

export type AutomationConditions = {
  /** Todas as palavras precisam aparecer (case-insensitive). */
  containsAll?: string[];
  /** Pelo menos uma das palavras precisa aparecer. */
  containsAny?: string[];
  /** Regex (JS) aplicada no texto. */
  regex?: string;
  /** Lista de telefones permitidos (E.164 sem +). */
  fromPhones?: string[];
  /** Para bridge.event: nome do evento customizado. */
  eventName?: string;
  /** Restringe a uma conta de WhatsApp. */
  accountId?: string;
};

export type AutomationAction =
  | { type: "whatsapp.reply"; text: string }
  | { type: "whatsapp.send"; accountId: string; to: string; text: string }
  | { type: "ai.reply"; systemPrompt?: string }
  | { type: "webhook.post"; url: string }
  | {
      type: "agent.job";
      agentId: string;
      jobType: string;
      payload: Record<string, unknown>;
    }
  | { type: "conversation.handoff" };

export const automation = pgTable(
  "Automation",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    trigger: varchar("trigger", { enum: automationTriggers }).notNull(),
    conditions: json("conditions").$type<AutomationConditions>().notNull(),
    actions: json("actions").$type<AutomationAction[]>().notNull(),
    /** Se true, para de avaliar outras automações após esta casar. */
    stopOnMatch: boolean("stopOnMatch").notNull().default(true),
    priority: integer("priority").notNull().default(100),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("Automation_project_trigger_idx").on(
      table.projectId,
      table.trigger
    ),
  })
);

export type Automation = InferSelectModel<typeof automation>;

export const bridgeEvent = pgTable(
  "BridgeEvent",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 128 }).notNull(),
    payload: json("payload").notNull(),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("BridgeEvent_project_createdAt_idx").on(
      table.projectId,
      table.createdAt
    ),
  })
);

export type BridgeEvent = InferSelectModel<typeof bridgeEvent>;

/* -------------------------------------------------------------------------- */
/*                         EMPRESA (agentes de IA)                            */
/*  Uma "empresa" por projeto do Bridge: agentes de IA com função própria     */
/*  (gerente, dev, QA, DevOps, atendimento, analista) que trabalham sozinhos  */
/*  em ciclos agendados, coordenados por um quadro de tarefas compartilhado,  */
/*  com orçamento, aprovação para ações sensíveis e relatório semanal.        */
/* -------------------------------------------------------------------------- */

export const companyAgentRoles = [
  "manager",
  "developer",
  "qa",
  "devops",
  "support",
  "analyst",
  "custom",
] as const;

export type CompanyAgentRole = (typeof companyAgentRoles)[number];

export const companySettings = pgTable("CompanySettings", {
  projectId: uuid("projectId")
    .primaryKey()
    .notNull()
    .references(() => bridgeProject.id, { onDelete: "cascade" }),
  /** Chave geral: false = nenhum agente do projeto roda. */
  enabled: boolean("enabled").notNull().default(false),
  /** Missão/contexto da empresa, entra no prompt de todos os agentes. */
  mission: text("mission"),
  /** Teto semanal de tokens somando todos os agentes (0 = sem teto). */
  weeklyTokenBudget: integer("weeklyTokenBudget").notNull().default(2_000_000),
  timezone: varchar("timezone", { length: 64 })
    .notNull()
    .default("America/Sao_Paulo"),
  /** 0 = domingo ... 6 = sábado */
  reportWeekday: integer("reportWeekday").notNull().default(1),
  reportHour: integer("reportHour").notNull().default(8),
  reportWhatsappAccountId: uuid("reportWhatsappAccountId").references(
    () => whatsappAccount.id,
    { onDelete: "set null" }
  ),
  reportWhatsappTo: varchar("reportWhatsappTo", { length: 32 }),
  reportEmail: varchar("reportEmail", { length: 255 }),
  /** Também usado para alertas urgentes (escalate) e avisos de aprovação. */
  notifyApprovals: boolean("notifyApprovals").notNull().default(true),
  lastReportAt: timestamp("lastReportAt"),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
});

export type CompanySettings = InferSelectModel<typeof companySettings>;

export const companyAgent = pgTable(
  "CompanyAgent",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    role: varchar("role", { enum: companyAgentRoles }).notNull(),
    instructions: text("instructions").notNull(),
    model: varchar("model", { length: 128 }),
    /** Ferramentas que o agente pode usar. */
    tools: json("tools").$type<string[]>().notNull(),
    /** Ferramentas com efeito externo que rodam sem pedir aprovação. */
    autoApprove: json("autoApprove").$type<string[]>().notNull(),
    /** Computador (BridgeAgent) onde executa comandos/arquivos. */
    computerId: uuid("computerId").references(() => bridgeAgent.id, {
      onDelete: "set null",
    }),
    whatsappAccountId: uuid("whatsappAccountId").references(
      () => whatsappAccount.id,
      { onDelete: "set null" }
    ),
    intervalMinutes: integer("intervalMinutes").notNull().default(60),
    weeklyTokenBudget: integer("weeklyTokenBudget").notNull().default(500_000),
    maxSteps: integer("maxSteps").notNull().default(12),
    enabled: boolean("enabled").notNull().default(true),
    nextRunAt: timestamp("nextRunAt").notNull().defaultNow(),
    /** Lease: impede duas execuções simultâneas do mesmo agente. */
    lockedUntil: timestamp("lockedUntil"),
    lastRunAt: timestamp("lastRunAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("CompanyAgent_projectId_idx").on(table.projectId),
    dueIdx: index("CompanyAgent_due_idx").on(table.enabled, table.nextRunAt),
  })
);

export type CompanyAgent = InferSelectModel<typeof companyAgent>;

export const companyTaskStatus = [
  "todo",
  "doing",
  "review",
  "blocked",
  "done",
  "cancelled",
] as const;

export type CompanyTaskStatus = (typeof companyTaskStatus)[number];

export const companyTask = pgTable(
  "CompanyTask",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    status: varchar("status", { enum: companyTaskStatus })
      .notNull()
      .default("todo"),
    /** 1 = urgente ... 5 = baixa */
    priority: integer("priority").notNull().default(3),
    assigneeId: uuid("assigneeId").references(() => companyAgent.id, {
      onDelete: "set null",
    }),
    /** "user:<id>" | "agent:<id>" */
    createdBy: varchar("createdBy", { length: 128 }).notNull(),
    result: text("result"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
    updatedAt: timestamp("updatedAt").notNull().defaultNow(),
    completedAt: timestamp("completedAt"),
  },
  (table) => ({
    projectStatusIdx: index("CompanyTask_project_status_idx").on(
      table.projectId,
      table.status
    ),
    assigneeIdx: index("CompanyTask_assignee_status_idx").on(
      table.assigneeId,
      table.status
    ),
  })
);

export type CompanyTask = InferSelectModel<typeof companyTask>;

export const companyRunStatus = [
  "running",
  "succeeded",
  "failed",
  "skipped",
] as const;

export const companyRun = pgTable(
  "CompanyRun",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    agentId: uuid("agentId")
      .notNull()
      .references(() => companyAgent.id, { onDelete: "cascade" }),
    /** schedule | manual | task | approval */
    trigger: varchar("trigger", { length: 32 }).notNull(),
    status: varchar("status", { enum: companyRunStatus })
      .notNull()
      .default("running"),
    summary: text("summary"),
    steps: integer("steps").notNull().default(0),
    inputTokens: integer("inputTokens").notNull().default(0),
    outputTokens: integer("outputTokens").notNull().default(0),
    /** Custo informado pelo AI Gateway, quando disponível. */
    costUsd: doublePrecision("costUsd"),
    error: text("error"),
    startedAt: timestamp("startedAt").notNull().defaultNow(),
    finishedAt: timestamp("finishedAt"),
  },
  (table) => ({
    agentIdx: index("CompanyRun_agent_startedAt_idx").on(
      table.agentId,
      table.startedAt
    ),
    projectIdx: index("CompanyRun_project_startedAt_idx").on(
      table.projectId,
      table.startedAt
    ),
  })
);

export type CompanyRun = InferSelectModel<typeof companyRun>;

export const companyActivity = pgTable(
  "CompanyActivity",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    agentId: uuid("agentId").references(() => companyAgent.id, {
      onDelete: "set null",
    }),
    runId: uuid("runId").references(() => companyRun.id, {
      onDelete: "set null",
    }),
    /** progress | tool | task | approval | alert | error | report | system */
    kind: varchar("kind", { length: 32 }).notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    detail: json("detail"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("CompanyActivity_project_createdAt_idx").on(
      table.projectId,
      table.createdAt
    ),
  })
);

export type CompanyActivity = InferSelectModel<typeof companyActivity>;

export const companyApprovalStatus = [
  "pending",
  "approved",
  "rejected",
  "executed",
  "failed",
  "expired",
] as const;

export const companyApproval = pgTable(
  "CompanyApproval",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    agentId: uuid("agentId")
      .notNull()
      .references(() => companyAgent.id, { onDelete: "cascade" }),
    runId: uuid("runId").references(() => companyRun.id, {
      onDelete: "set null",
    }),
    tool: varchar("tool", { length: 64 }).notNull(),
    args: json("args").notNull(),
    reason: text("reason"),
    status: varchar("status", { enum: companyApprovalStatus })
      .notNull()
      .default("pending"),
    result: json("result"),
    decidedBy: varchar("decidedBy", { length: 128 }),
    decidedAt: timestamp("decidedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectStatusIdx: index("CompanyApproval_project_status_idx").on(
      table.projectId,
      table.status
    ),
  })
);

export type CompanyApproval = InferSelectModel<typeof companyApproval>;

export const companyNote = pgTable(
  "CompanyNote",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    /** null = memória compartilhada da empresa */
    agentId: uuid("agentId").references(() => companyAgent.id, {
      onDelete: "cascade",
    }),
    key: varchar("key", { length: 100 }).notNull(),
    content: text("content").notNull(),
    updatedAt: timestamp("updatedAt").notNull().defaultNow(),
  },
  (table) => ({
    keyIdx: uniqueIndex("CompanyNote_project_agent_key_idx").on(
      table.projectId,
      table.agentId,
      table.key
    ),
  })
);

export type CompanyNote = InferSelectModel<typeof companyNote>;

export const companyReport = pgTable(
  "CompanyReport",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    periodStart: timestamp("periodStart").notNull(),
    periodEnd: timestamp("periodEnd").notNull(),
    summary: text("summary").notNull(),
    content: text("content").notNull(),
    stats: json("stats").notNull(),
    /** { whatsapp?: "sent" | "erro: ...", email?: ... } */
    deliveries: json("deliveries").$type<Record<string, string>>().notNull(),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  (table) => ({
    projectIdx: index("CompanyReport_project_createdAt_idx").on(
      table.projectId,
      table.createdAt
    ),
  })
);

export type CompanyReport = InferSelectModel<typeof companyReport>;
