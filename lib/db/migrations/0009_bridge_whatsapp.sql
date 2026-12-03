CREATE TABLE IF NOT EXISTS "Automation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"trigger" varchar NOT NULL,
	"conditions" json NOT NULL,
	"actions" json NOT NULL,
	"stopOnMatch" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeAgent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"tokenPrefix" varchar(16) NOT NULL,
	"tokenHash" varchar(64) NOT NULL,
	"hostname" varchar(255),
	"platform" varchar(64),
	"capabilities" json,
	"lastSeenAt" timestamp,
	"revokedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeAgentJob" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agentId" uuid NOT NULL,
	"type" varchar(64) NOT NULL,
	"payload" json NOT NULL,
	"status" varchar DEFAULT 'pending' NOT NULL,
	"result" json,
	"error" text,
	"requestedBy" varchar(128) NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"startedAt" timestamp,
	"finishedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeApiKey" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"keyPrefix" varchar(16) NOT NULL,
	"keyHash" varchar(64) NOT NULL,
	"scopes" json NOT NULL,
	"lastUsedAt" timestamp,
	"revokedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeEvent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"type" varchar(128) NOT NULL,
	"payload" json NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeProject" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"userId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "BridgeWebhook" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"url" text NOT NULL,
	"secret" varchar(128) NOT NULL,
	"events" json NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "WhatsAppAccount" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"provider" varchar NOT NULL,
	"config" json NOT NULL,
	"encryptedSecrets" text NOT NULL,
	"verifyToken" varchar(64) NOT NULL,
	"aiAutoReply" boolean DEFAULT false NOT NULL,
	"aiSystemPrompt" text,
	"active" boolean DEFAULT true NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "WhatsAppConversation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"accountId" uuid NOT NULL,
	"contactPhone" varchar(32) NOT NULL,
	"contactName" varchar(255),
	"aiEnabled" boolean DEFAULT true NOT NULL,
	"lastMessageAt" timestamp DEFAULT now() NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "WhatsAppMessage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversationId" uuid NOT NULL,
	"direction" varchar NOT NULL,
	"type" varchar(32) NOT NULL,
	"text" text,
	"providerMessageId" varchar(255),
	"status" varchar(32),
	"source" varchar(128) NOT NULL,
	"raw" json,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "Automation" ADD CONSTRAINT "Automation_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeAgent" ADD CONSTRAINT "BridgeAgent_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeAgentJob" ADD CONSTRAINT "BridgeAgentJob_agentId_BridgeAgent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."BridgeAgent"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeApiKey" ADD CONSTRAINT "BridgeApiKey_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeEvent" ADD CONSTRAINT "BridgeEvent_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeProject" ADD CONSTRAINT "BridgeProject_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "BridgeWebhook" ADD CONSTRAINT "BridgeWebhook_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "WhatsAppAccount" ADD CONSTRAINT "WhatsAppAccount_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "WhatsAppConversation" ADD CONSTRAINT "WhatsAppConversation_accountId_WhatsAppAccount_id_fk" FOREIGN KEY ("accountId") REFERENCES "public"."WhatsAppAccount"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_conversationId_WhatsAppConversation_id_fk" FOREIGN KEY ("conversationId") REFERENCES "public"."WhatsAppConversation"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "Automation_project_trigger_idx" ON "Automation" USING btree ("projectId","trigger");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "BridgeAgent_tokenHash_idx" ON "BridgeAgent" USING btree ("tokenHash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BridgeAgent_projectId_idx" ON "BridgeAgent" USING btree ("projectId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BridgeAgentJob_agent_status_idx" ON "BridgeAgentJob" USING btree ("agentId","status","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "BridgeApiKey_keyHash_idx" ON "BridgeApiKey" USING btree ("keyHash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BridgeEvent_project_createdAt_idx" ON "BridgeEvent" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BridgeProject_userId_idx" ON "BridgeProject" USING btree ("userId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BridgeWebhook_projectId_idx" ON "BridgeWebhook" USING btree ("projectId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "WhatsAppAccount_projectId_idx" ON "WhatsAppAccount" USING btree ("projectId");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppConversation_account_contact_idx" ON "WhatsAppConversation" USING btree ("accountId","contactPhone");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "WhatsAppMessage_conversation_createdAt_idx" ON "WhatsAppMessage" USING btree ("conversationId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppMessage_providerMessageId_idx" ON "WhatsAppMessage" USING btree ("providerMessageId");