ALTER TABLE "HotelReservation" ADD COLUMN "amountCents" integer;--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD COLUMN "paymentDueAt" timestamp;--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD COLUMN "paidAt" timestamp;--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD COLUMN "paymentRef" varchar(64);--> statement-breakpoint
ALTER TABLE "WhatsAppAccount" ADD COLUMN "pixKey" varchar(140);--> statement-breakpoint
ALTER TABLE "WhatsAppAccount" ADD COLUMN "pixHolder" varchar(100);--> statement-breakpoint
ALTER TABLE "HotelReservation" ADD CONSTRAINT "HotelReservation_amount_chk" CHECK ("amountCents" IS NULL OR "amountCents" > 0);
