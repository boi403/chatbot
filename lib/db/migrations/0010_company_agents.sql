CREATE TABLE IF NOT EXISTS "CompanyActivity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"agentId" uuid,
	"runId" uuid,
	"kind" varchar(32) NOT NULL,
	"title" varchar(300) NOT NULL,
	"detail" json,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyAgent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"role" varchar NOT NULL,
	"instructions" text NOT NULL,
	"model" varchar(128),
	"tools" json NOT NULL,
	"autoApprove" json NOT NULL,
	"computerId" uuid,
	"whatsappAccountId" uuid,
	"intervalMinutes" integer DEFAULT 60 NOT NULL,
	"weeklyTokenBudget" integer DEFAULT 500000 NOT NULL,
	"maxSteps" integer DEFAULT 12 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"nextRunAt" timestamp DEFAULT now() NOT NULL,
	"lockedUntil" timestamp,
	"lastRunAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyApproval" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"agentId" uuid NOT NULL,
	"runId" uuid,
	"tool" varchar(64) NOT NULL,
	"args" json NOT NULL,
	"reason" text,
	"status" varchar DEFAULT 'pending' NOT NULL,
	"result" json,
	"decidedBy" varchar(128),
	"decidedAt" timestamp,
	"expiresAt" timestamp NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyNote" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"agentId" uuid,
	"key" varchar(100) NOT NULL,
	"content" text NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyReport" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"periodStart" timestamp NOT NULL,
	"periodEnd" timestamp NOT NULL,
	"summary" text NOT NULL,
	"content" text NOT NULL,
	"stats" json NOT NULL,
	"deliveries" json NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyRun" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"agentId" uuid NOT NULL,
	"trigger" varchar(32) NOT NULL,
	"status" varchar DEFAULT 'running' NOT NULL,
	"summary" text,
	"steps" integer DEFAULT 0 NOT NULL,
	"inputTokens" integer DEFAULT 0 NOT NULL,
	"outputTokens" integer DEFAULT 0 NOT NULL,
	"costUsd" double precision,
	"error" text,
	"startedAt" timestamp DEFAULT now() NOT NULL,
	"finishedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanySettings" (
	"projectId" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"mission" text,
	"weeklyTokenBudget" integer DEFAULT 2000000 NOT NULL,
	"timezone" varchar(64) DEFAULT 'America/Sao_Paulo' NOT NULL,
	"reportWeekday" integer DEFAULT 1 NOT NULL,
	"reportHour" integer DEFAULT 8 NOT NULL,
	"reportWhatsappAccountId" uuid,
	"reportWhatsappTo" varchar(32),
	"reportEmail" varchar(255),
	"notifyApprovals" boolean DEFAULT true NOT NULL,
	"lastReportAt" timestamp,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "CompanyTask" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"status" varchar DEFAULT 'todo' NOT NULL,
	"priority" integer DEFAULT 3 NOT NULL,
	"assigneeId" uuid,
	"createdBy" varchar(128) NOT NULL,
	"result" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"completedAt" timestamp
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyActivity" ADD CONSTRAINT "CompanyActivity_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyActivity" ADD CONSTRAINT "CompanyActivity_agentId_CompanyAgent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."CompanyAgent"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyActivity" ADD CONSTRAINT "CompanyActivity_runId_CompanyRun_id_fk" FOREIGN KEY ("runId") REFERENCES "public"."CompanyRun"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyAgent" ADD CONSTRAINT "CompanyAgent_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyAgent" ADD CONSTRAINT "CompanyAgent_computerId_BridgeAgent_id_fk" FOREIGN KEY ("computerId") REFERENCES "public"."BridgeAgent"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyAgent" ADD CONSTRAINT "CompanyAgent_whatsappAccountId_WhatsAppAccount_id_fk" FOREIGN KEY ("whatsappAccountId") REFERENCES "public"."WhatsAppAccount"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyApproval" ADD CONSTRAINT "CompanyApproval_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyApproval" ADD CONSTRAINT "CompanyApproval_agentId_CompanyAgent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."CompanyAgent"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyApproval" ADD CONSTRAINT "CompanyApproval_runId_CompanyRun_id_fk" FOREIGN KEY ("runId") REFERENCES "public"."CompanyRun"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyNote" ADD CONSTRAINT "CompanyNote_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyNote" ADD CONSTRAINT "CompanyNote_agentId_CompanyAgent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."CompanyAgent"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyReport" ADD CONSTRAINT "CompanyReport_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyRun" ADD CONSTRAINT "CompanyRun_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyRun" ADD CONSTRAINT "CompanyRun_agentId_CompanyAgent_id_fk" FOREIGN KEY ("agentId") REFERENCES "public"."CompanyAgent"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanySettings" ADD CONSTRAINT "CompanySettings_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanySettings" ADD CONSTRAINT "CompanySettings_reportWhatsappAccountId_WhatsAppAccount_id_fk" FOREIGN KEY ("reportWhatsappAccountId") REFERENCES "public"."WhatsAppAccount"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyTask" ADD CONSTRAINT "CompanyTask_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "CompanyTask" ADD CONSTRAINT "CompanyTask_assigneeId_CompanyAgent_id_fk" FOREIGN KEY ("assigneeId") REFERENCES "public"."CompanyAgent"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyActivity_project_createdAt_idx" ON "CompanyActivity" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyAgent_projectId_idx" ON "CompanyAgent" USING btree ("projectId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyAgent_due_idx" ON "CompanyAgent" USING btree ("enabled","nextRunAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyApproval_project_status_idx" ON "CompanyApproval" USING btree ("projectId","status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "CompanyNote_project_agent_key_idx" ON "CompanyNote" USING btree ("projectId","agentId","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyReport_project_createdAt_idx" ON "CompanyReport" USING btree ("projectId","createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyRun_agent_startedAt_idx" ON "CompanyRun" USING btree ("agentId","startedAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyRun_project_startedAt_idx" ON "CompanyRun" USING btree ("projectId","startedAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyTask_project_status_idx" ON "CompanyTask" USING btree ("projectId","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CompanyTask_assignee_status_idx" ON "CompanyTask" USING btree ("assigneeId","status");