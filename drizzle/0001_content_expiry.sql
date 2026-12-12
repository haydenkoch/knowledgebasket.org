ALTER TABLE "funding" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "funding" ADD COLUMN "last_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "open_until_filled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "last_confirmed_at" timestamp with time zone;