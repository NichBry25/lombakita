CREATE TYPE "public"."team_captain_offer_status" AS ENUM('open', 'accepted', 'declined', 'withdrawn', 'lapsed', 'superseded', 'expired');--> statement-breakpoint
CREATE TABLE "team_captain_offers" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"team_id" text NOT NULL,
	"from_user_id" text,
	"to_user_id" text,
	"status" "team_captain_offer_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "team_captain_offers" ADD CONSTRAINT "team_captain_offers_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_captain_offers" ADD CONSTRAINT "team_captain_offers_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_captain_offers" ADD CONSTRAINT "team_captain_offers_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_captain_offers_team_open_unique_idx" ON "team_captain_offers" USING btree ("team_id") WHERE "team_captain_offers"."status" = 'open';--> statement-breakpoint
CREATE INDEX "team_captain_offers_to_user_id_idx" ON "team_captain_offers" USING btree ("to_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_memberships_team_active_captain_unique_idx" ON "team_memberships" USING btree ("team_id") WHERE "team_memberships"."role" = 'captain' AND "team_memberships"."status" = 'active';