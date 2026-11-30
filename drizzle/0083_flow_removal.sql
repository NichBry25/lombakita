CREATE TYPE "public"."participant_removal_scope" AS ENUM('participant', 'team_member', 'team');--> statement-breakpoint
CREATE TABLE "competition_participant_removals" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"removal_group_id" text NOT NULL,
	"competition_id" text NOT NULL,
	"team_id" text,
	"registration_id" text,
	"removed_user_id" text,
	"removed_user_name" text NOT NULL,
	"previous_status" "competition_registration_status" NOT NULL,
	"previous_membership_role" "team_membership_role",
	"removed_by_user_id" text,
	"reason" text NOT NULL,
	"scope" "participant_removal_scope" NOT NULL,
	"new_captain_user_id" text,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by_user_id" text,
	CONSTRAINT "competition_participant_removals_reason_length_chk" CHECK (char_length("competition_participant_removals"."reason") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_competition_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_team_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_registration_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."competition_registrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_removed_user_fk" FOREIGN KEY ("removed_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_removed_by_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_new_captain_fk" FOREIGN KEY ("new_captain_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_participant_removals" ADD CONSTRAINT "competition_participant_removals_undone_by_fk" FOREIGN KEY ("undone_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_participant_removals_competition_user_idx" ON "competition_participant_removals" USING btree ("competition_id","removed_user_id");