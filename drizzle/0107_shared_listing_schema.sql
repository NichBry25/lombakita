CREATE TABLE "host_check_fee_consents" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"check_id" text NOT NULL,
	"competition_id" text NOT NULL,
	"category_id" text NOT NULL,
	"wave_position" smallint NOT NULL,
	"fee_rule_id" text NOT NULL,
	"fee_basis_points" integer NOT NULL,
	"fee_flat_amount" bigint NOT NULL,
	"fee_amount" bigint NOT NULL,
	"consented_by_user_id" text NOT NULL,
	"consented_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "host_check_fee_consents_wave_position_chk" CHECK ("host_check_fee_consents"."wave_position" BETWEEN 0 AND 4),
	CONSTRAINT "host_check_fee_consents_fee_amount_chk" CHECK ("host_check_fee_consents"."fee_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "competition_categories" DROP CONSTRAINT "competition_categories_cancellation_window_chk";--> statement-breakpoint
ALTER TABLE "competition_categories" DROP CONSTRAINT "competition_categories_participation_confirmation_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_hosted_no_repost_columns_chk";--> statement-breakpoint
ALTER TABLE "finance_fee_disclosure_acknowledgements" ADD COLUMN "wave_position" smallint;--> statement-breakpoint
ALTER TABLE "host_check_fee_consents" ADD CONSTRAINT "host_check_fee_consents_check_id_recruiter_verification_submissions_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."recruiter_verification_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_check_fee_consents" ADD CONSTRAINT "host_check_fee_consents_fee_rule_id_finance_fee_rules_id_fk" FOREIGN KEY ("fee_rule_id") REFERENCES "public"."finance_fee_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_check_fee_consents" ADD CONSTRAINT "host_check_fee_consents_consented_by_user_id_users_id_fk" FOREIGN KEY ("consented_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_check_fee_consents" ADD CONSTRAINT "host_check_fee_consents_category_fk" FOREIGN KEY ("competition_id","category_id") REFERENCES "public"."competition_categories"("competition_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "host_check_fee_consents_check_category_wave_unique_idx" ON "host_check_fee_consents" USING btree ("check_id","category_id","wave_position");--> statement-breakpoint
CREATE INDEX "host_check_fee_consents_check_id_idx" ON "host_check_fee_consents" USING btree ("check_id");--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_cancellation_window_chk" CHECK ("competition_categories"."cancelled_at" IS NULL OR (COALESCE("competition_categories"."minimum_participant_entries", 0) >= 1 AND "competition_categories"."registration_end_at" IS NOT NULL AND "competition_categories"."cancelled_at" >= "competition_categories"."registration_end_at"));--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_participation_confirmation_chk" CHECK ("competition_categories"."participation_confirmed_at" IS NULL OR (COALESCE("competition_categories"."minimum_participant_entries", 0) >= 1 AND "competition_categories"."registration_end_at" IS NOT NULL AND "competition_categories"."participation_confirmed_at" >= "competition_categories"."registration_end_at"));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_hosted_no_repost_columns_chk" CHECK ("competitions"."channel" <> 'hosted' OR ("competitions"."organizer_display_name" IS NULL AND "competitions"."organizer_website_url" IS NULL AND "competitions"."source_platform" IS NULL AND "competitions"."source_platform_other" IS NULL AND "competitions"."source_account" IS NULL AND "competitions"."source_taken_on" IS NULL AND "competitions"."original_post_url" IS NULL AND "competitions"."original_post_url_key" IS NULL AND "competitions"."registration_url" IS NULL AND "competitions"."registration_url_key" IS NULL AND "competitions"."poster_r2_key" IS NULL AND "competitions"."registration_end_has_time" IS NULL AND "competitions"."repost_fee_state" IS NULL AND "competitions"."repost_fee_basis" IS NULL AND "competitions"."repost_fee_amount" IS NULL AND "competitions"."prize_total_amount" IS NULL AND "competitions"."claimed_at" IS NULL AND "competitions"."claimed_by_user_id" IS NULL AND "competitions"."taken_down_at" IS NULL AND "competitions"."taken_down_kind" IS NULL AND "competitions"."taken_down_reason" IS NULL AND "competitions"."taken_down_by_user_id" IS NULL AND "competitions"."links_released_at" IS NULL AND "competitions"."links_released_by_user_id" IS NULL));--> statement-breakpoint
ALTER TABLE "finance_fee_disclosure_acknowledgements" ADD CONSTRAINT "finance_fee_disclosure_acknowledgements_wave_position_chk" CHECK ("finance_fee_disclosure_acknowledgements"."wave_position" IS NULL OR "finance_fee_disclosure_acknowledgements"."wave_position" BETWEEN 0 AND 4);