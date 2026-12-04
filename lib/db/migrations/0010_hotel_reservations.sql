CREATE TABLE IF NOT EXISTS "HotelReservation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"projectId" uuid NOT NULL,
	"accountId" uuid,
	"conversationId" uuid,
	"code" varchar(20) NOT NULL,
	"status" varchar DEFAULT 'pendente' NOT NULL,
	"guestName" varchar(120) NOT NULL,
	"guestPhone" varchar(32) NOT NULL,
	"guestEmail" varchar(160),
	"checkIn" date NOT NULL,
	"checkOut" date NOT NULL,
	"adults" integer DEFAULT 1 NOT NULL,
	"children" integer DEFAULT 0 NOT NULL,
	"roomType" varchar(60),
	"notes" text,
	"decidedBy" varchar(128),
	"decidedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "WhatsAppAccount" ADD COLUMN "reservationsEnabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_projectId_BridgeProject_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."BridgeProject"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_accountId_WhatsAppAccount_id_fk" FOREIGN KEY ("accountId") REFERENCES "public"."WhatsAppAccount"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_conversationId_WhatsAppConversation_id_fk" FOREIGN KEY ("conversationId") REFERENCES "public"."WhatsAppConversation"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "HotelReservation_code_idx" ON "HotelReservation" USING btree ("code");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "HotelReservation_project_status_idx" ON "HotelReservation" USING btree ("projectId","status","checkIn");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "HotelReservation_conversation_idx" ON "HotelReservation" USING btree ("conversationId");--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_dates_chk" CHECK ("checkOut" > "checkIn");--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_guests_chk" CHECK ("adults" BETWEEN 1 AND 10 AND "children" BETWEEN 0 AND 10);
