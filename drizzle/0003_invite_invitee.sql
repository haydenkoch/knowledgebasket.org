ALTER TABLE "organization_invites" ADD COLUMN "invitee_user_id" text;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD COLUMN "invitee_recorded" boolean DEFAULT false NOT NULL;