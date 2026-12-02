CREATE TYPE "public"."competition_channel" AS ENUM('hosted', 'staff_repost', 'manual_repost');--> statement-breakpoint
CREATE TYPE "public"."repost_claim_method" AS ENUM('instagram_bio', 'organization_email', 'staff_check');--> statement-breakpoint
CREATE TYPE "public"."repost_claim_status" AS ENUM('pending', 'approved', 'refused', 'disputed', 'overturned');--> statement-breakpoint
CREATE TYPE "public"."repost_fee_basis" AS ENUM('per_person', 'per_team');--> statement-breakpoint
CREATE TYPE "public"."repost_fee_state" AS ENUM('free', 'stated', 'not_stated');--> statement-breakpoint
CREATE TYPE "public"."repost_request_status" AS ENUM('open', 'done', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."repost_source_platform" AS ENUM('instagram', 'tiktok', 'x', 'linkedin', 'whatsapp', 'facebook', 'other');--> statement-breakpoint
CREATE TYPE "public"."repost_takedown_kind" AS ENUM('organizer_request', 'staff', 'poster');--> statement-breakpoint
CREATE TYPE "public"."repost_takedown_scope" AS ENUM('whole_listing', 'own_contact_only');--> statement-breakpoint
CREATE TYPE "public"."saved_listing_reminder_kind" AS ENUM('three_days', 'one_day');--> statement-breakpoint
CREATE TABLE "competition_address_redirects" (
	"old_institution_slug" text NOT NULL,
	"old_competition_slug" text NOT NULL,
	"competition_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_address_redirects_pk" PRIMARY KEY("old_institution_slug","old_competition_slug")
);
--> statement-breakpoint
CREATE TABLE "repost_claims" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"claimant_user_id" text NOT NULL,
	"method" "repost_claim_method" NOT NULL,
	"proof_value" text,
	"status" "repost_claim_status" DEFAULT 'pending' NOT NULL,
	"target_institution_id" text,
	"document_r2_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repost_claims_proof_value_chk" CHECK ("repost_claims"."method" = 'staff_check' OR "repost_claims"."proof_value" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "repost_contacts" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"role_label" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repost_takedown_requests" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"requester_email" text NOT NULL,
	"reason" text NOT NULL,
	"scope" "repost_takedown_scope" NOT NULL,
	"contact_id" text,
	"status" "repost_request_status" DEFAULT 'open' NOT NULL,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_listing_reminders" (
	"competition_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reminder_kind" "saved_listing_reminder_kind" NOT NULL,
	"close_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "saved_listing_reminders_pk" PRIMARY KEY("competition_id","user_id","reminder_kind","close_at")
);
--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "channel" "competition_channel" DEFAULT 'hosted' NOT NULL;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "organizer_display_name" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "organizer_website_url" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "source_platform" "repost_source_platform";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "source_platform_other" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "source_account" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "source_taken_on" date;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "original_post_url" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "original_post_url_key" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "registration_url" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "registration_url_key" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "guidebook_url" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "poster_r2_key" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "location_city" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "registration_end_has_time" boolean;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "repost_fee_state" "repost_fee_state";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "repost_fee_basis" "repost_fee_basis";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "repost_fee_amount" bigint;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "prize_total_amount" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "claimed_by_user_id" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "taken_down_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "taken_down_kind" "repost_takedown_kind";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "taken_down_reason" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "taken_down_by_user_id" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "links_released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "links_released_by_user_id" text;--> statement-breakpoint
ALTER TABLE "institutions" ADD COLUMN "is_house_workspace" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_address_redirects" ADD CONSTRAINT "competition_address_redirects_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_claims" ADD CONSTRAINT "repost_claims_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_claims" ADD CONSTRAINT "repost_claims_claimant_user_id_users_id_fk" FOREIGN KEY ("claimant_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_claims" ADD CONSTRAINT "repost_claims_target_institution_id_institutions_id_fk" FOREIGN KEY ("target_institution_id") REFERENCES "public"."institutions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_claims" ADD CONSTRAINT "repost_claims_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_contacts" ADD CONSTRAINT "repost_contacts_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_takedown_requests" ADD CONSTRAINT "repost_takedown_requests_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_takedown_requests" ADD CONSTRAINT "repost_takedown_requests_contact_id_repost_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."repost_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_takedown_requests" ADD CONSTRAINT "repost_takedown_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_listing_reminders" ADD CONSTRAINT "saved_listing_reminders_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_listing_reminders" ADD CONSTRAINT "saved_listing_reminders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repost_claims_competition_approved_unique_idx" ON "repost_claims" USING btree ("competition_id") WHERE "repost_claims"."status" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "repost_claims_competition_claimant_pending_unique_idx" ON "repost_claims" USING btree ("competition_id","claimant_user_id") WHERE "repost_claims"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_claimed_by_user_id_users_id_fk" FOREIGN KEY ("claimed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_taken_down_by_user_id_users_id_fk" FOREIGN KEY ("taken_down_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_links_released_by_user_id_users_id_fk" FOREIGN KEY ("links_released_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competitions_repost_original_post_url_key_unique_idx" ON "competitions" USING btree ("original_post_url_key") WHERE "competitions"."channel" <> 'hosted' AND "competitions"."deleted_at" IS NULL AND "competitions"."links_released_at" IS NULL AND ("competitions"."taken_down_kind" IS NULL OR "competitions"."taken_down_kind" <> 'poster');--> statement-breakpoint
CREATE UNIQUE INDEX "competitions_repost_registration_url_key_unique_idx" ON "competitions" USING btree ("registration_url_key") WHERE "competitions"."channel" <> 'hosted' AND "competitions"."deleted_at" IS NULL AND "competitions"."links_released_at" IS NULL AND ("competitions"."taken_down_kind" IS NULL OR "competitions"."taken_down_kind" <> 'poster');--> statement-breakpoint
CREATE UNIQUE INDEX "institutions_house_workspace_unique_idx" ON "institutions" USING btree ("is_house_workspace") WHERE "institutions"."is_house_workspace";--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_hosted_no_repost_columns_chk" CHECK ("competitions"."channel" <> 'hosted' OR ("competitions"."organizer_display_name" IS NULL AND "competitions"."organizer_website_url" IS NULL AND "competitions"."source_platform" IS NULL AND "competitions"."source_platform_other" IS NULL AND "competitions"."source_account" IS NULL AND "competitions"."source_taken_on" IS NULL AND "competitions"."original_post_url" IS NULL AND "competitions"."original_post_url_key" IS NULL AND "competitions"."registration_url" IS NULL AND "competitions"."registration_url_key" IS NULL AND "competitions"."guidebook_url" IS NULL AND "competitions"."poster_r2_key" IS NULL AND "competitions"."location_city" IS NULL AND "competitions"."registration_end_has_time" IS NULL AND "competitions"."repost_fee_state" IS NULL AND "competitions"."repost_fee_basis" IS NULL AND "competitions"."repost_fee_amount" IS NULL AND "competitions"."prize_total_amount" IS NULL AND "competitions"."claimed_at" IS NULL AND "competitions"."claimed_by_user_id" IS NULL AND "competitions"."taken_down_at" IS NULL AND "competitions"."taken_down_kind" IS NULL AND "competitions"."taken_down_reason" IS NULL AND "competitions"."taken_down_by_user_id" IS NULL AND "competitions"."links_released_at" IS NULL AND "competitions"."links_released_by_user_id" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_description_length_chk" CHECK ("competitions"."channel" = 'hosted' OR char_length("competitions"."description") <= 500);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_not_featured_chk" CHECK ("competitions"."channel" = 'hosted' OR ("competitions"."is_featured" = false AND "competitions"."featured_order" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_no_hosted_fee_chk" CHECK ("competitions"."channel" = 'hosted' OR ("competitions"."fee_amount" IS NULL AND "competitions"."fee_currency" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_no_hosted_contact_chk" CHECK ("competitions"."channel" = 'hosted' OR ("competitions"."organizer_contact_kind" IS NULL AND "competitions"."organizer_contact_value" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_no_hosted_states_chk" CHECK ("competitions"."channel" = 'hosted' OR ("competitions"."minimum_participant_entries" IS NULL AND "competitions"."participation_confirmed_at" IS NULL AND "competitions"."allow_cancellation" = false AND "competitions"."cancelled_at" IS NULL AND "competitions"."frozen_at" IS NULL AND "competitions"."date_check_required_at" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_required_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR ("competitions"."organizer_display_name" IS NOT NULL AND "competitions"."source_platform" IS NOT NULL AND "competitions"."source_account" IS NOT NULL AND "competitions"."source_taken_on" IS NOT NULL AND "competitions"."registration_url" IS NOT NULL AND "competitions"."registration_url_key" IS NOT NULL AND "competitions"."registration_end_at" IS NOT NULL AND "competitions"."registration_end_has_time" IS NOT NULL AND "competitions"."poster_r2_key" IS NOT NULL AND "competitions"."repost_fee_state" IS NOT NULL AND "competitions"."mode" IS NOT NULL AND "competitions"."location" IS NOT NULL AND "competitions"."audience" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_original_post_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR "competitions"."source_platform" = 'whatsapp' OR ("competitions"."original_post_url" IS NOT NULL AND "competitions"."original_post_url_key" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_city_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR "competitions"."location" = 'online' OR "competitions"."location_city" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_source_platform_other_chk" CHECK (("competitions"."source_platform" IS NOT DISTINCT FROM 'other') = ("competitions"."source_platform_other" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_original_post_url_pair_chk" CHECK (("competitions"."original_post_url" IS NULL) = ("competitions"."original_post_url_key" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_registration_url_pair_chk" CHECK (("competitions"."registration_url" IS NULL) = ("competitions"."registration_url_key" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_fee_stated_amount_chk" CHECK (("competitions"."repost_fee_state" IS NOT DISTINCT FROM 'stated') = ("competitions"."repost_fee_amount" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_fee_amount_positive_chk" CHECK ("competitions"."repost_fee_amount" IS NULL OR "competitions"."repost_fee_amount" > 0);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_fee_basis_chk" CHECK (("competitions"."repost_fee_basis" IS NOT NULL) = ("competitions"."repost_fee_state" IS NOT DISTINCT FROM 'stated'));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_taken_down_pair_chk" CHECK (("competitions"."taken_down_at" IS NULL) = ("competitions"."taken_down_kind" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_taken_down_detail_chk" CHECK ("competitions"."taken_down_at" IS NOT NULL OR ("competitions"."taken_down_reason" IS NULL AND "competitions"."taken_down_by_user_id" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_taken_down_claimed_not_poster_chk" CHECK ("competitions"."taken_down_kind" IS DISTINCT FROM 'poster' OR "competitions"."claimed_at" IS NULL);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_links_released_after_takedown_chk" CHECK ("competitions"."links_released_at" IS NULL OR "competitions"."taken_down_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_links_released_by_chk" CHECK ("competitions"."links_released_by_user_id" IS NULL OR "competitions"."links_released_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_claimed_by_claimed_at_chk" CHECK ("competitions"."claimed_by_user_id" IS NULL OR "competitions"."claimed_at" IS NOT NULL);