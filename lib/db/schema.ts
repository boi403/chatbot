import type { InferSelectModel } from "drizzle-orm";
import {
  boolean,
  date,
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
    /** Permite que a IA registre pedidos de reserva de hotel nesta conta. */
    reservationsEnabled: boolean("reservationsEnabled")
      .notNull()
      .default(false),
    /** Chave PIX (pública) enviada ao hóspede para o pagamento antecipado da reserva. */
    pixKey: varchar("pixKey", { length: 140 }),
    /** Nome do recebedor exibido junto da chave (o hóspede confere no app do banco). */
    pixHolder: varchar("pixHolder", { length: 100 }),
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
/*                         RESERVAS DE HOTEL (WhatsApp)                       */
/*  A IA registra o pedido (pendente); a recepção confirma no painel/API.     */
/*  Na confirmação o hub emite custom.reserva.criada para o Hotel Bridge.     */
/* -------------------------------------------------------------------------- */

export const hotelReservationStatus = [
  "pendente",
  /** Disponibilidade aprovada pela recepção; aguardando o PIX antecipado do hóspede. */
  "aguardando_pagamento",
  "confirmada",
  "cancelada",
  "recusada",
] as const;

export type HotelReservationStatus = (typeof hotelReservationStatus)[number];

export const hotelReservation = pgTable(
  "HotelReservation",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    projectId: uuid("projectId")
      .notNull()
      .references(() => bridgeProject.id, { onDelete: "cascade" }),
    accountId: uuid("accountId").references(() => whatsappAccount.id, {
      onDelete: "set null",
    }),
    conversationId: uuid("conversationId").references(
      () => whatsappConversation.id,
      { onDelete: "set null" }
    ),
    /** Código que o hóspede usa no totem (ex.: RES-7K2M9P). */
    code: varchar("code", { length: 20 }).notNull(),
    status: varchar("status", { enum: hotelReservationStatus })
      .notNull()
      .default("pendente"),
    guestName: varchar("guestName", { length: 120 }).notNull(),
    /** Telefone da conversa do WhatsApp (E.164 sem +), não digitado pela IA. */
    guestPhone: varchar("guestPhone", { length: 32 }).notNull(),
    guestEmail: varchar("guestEmail", { length: 160 }),
    checkIn: date("checkIn", { mode: "string" }).notNull(),
    checkOut: date("checkOut", { mode: "string" }).notNull(),
    adults: integer("adults").notNull().default(1),
    children: integer("children").notNull().default(0),
    roomType: varchar("roomType", { length: 60 }),
    notes: text("notes"),
    /**
     * Número da reserva no sistema do hotel (PMS, ex.: "Reserva Nº" do Newhotel), digitado pela
     * recepção. O robô do Hotel Bridge usa esse número para achar a reserva no check-in.
     */
    pmsReservationNumber: varchar("pmsReservationNumber", { length: 20 }),
    /** Valor cobrado por PIX antecipado, em centavos (definido ao aprovar). */
    amountCents: integer("amountCents"),
    /** Prazo para o hóspede pagar; vencido, a recepção cancela. */
    paymentDueAt: timestamp("paymentDueAt"),
    /** Quando a recepção conferiu o PIX no extrato do banco. */
    paidAt: timestamp("paidAt"),
    /** Identificador do PIX (E2E/ID do comprovante), digitado pela recepção. */
    paymentRef: varchar("paymentRef", { length: 64 }),
    /** Quem decidiu: "user:<id>" (painel) ou "api:<keyId>". */
    decidedBy: varchar("decidedBy", { length: 128 }),
    decidedAt: timestamp("decidedAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
    updatedAt: timestamp("updatedAt").notNull().defaultNow(),
  },
  (table) => ({
    codeIdx: uniqueIndex("HotelReservation_code_idx").on(table.code),
    projectIdx: index("HotelReservation_project_status_idx").on(
      table.projectId,
      table.status,
      table.checkIn
    ),
    conversationIdx: index("HotelReservation_conversation_idx").on(
      table.conversationId
    ),
  })
);

export type HotelReservation = InferSelectModel<typeof hotelReservation>;
