CREATE TYPE "public"."saved_listing_deadline_kind" AS ENUM('registration_close', 'submission_deadline');--> statement-breakpoint
ALTER TYPE "public"."competition_audience" ADD VALUE 'tk';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'religious' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'language_speech' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'fine_arts' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'creative_writing' BEFORE 'other';--> statement-breakpoint
CREATE TABLE "competition_categories" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"position" smallint NOT NULL,
	"title" text NOT NULL,
	"registration_end_at" timestamp with time zone,
	"registration_end_has_time" boolean,
	"submission_deadline_at" timestamp with time zone,
	"submission_deadline_has_time" boolean,
	"audience" "competition_audience"[],
	"mode" "competition_mode",
	"min_team_size" integer,
	"max_team_size" integer,
	"fee_state" "repost_fee_state",
	"fee_basis" "repost_fee_basis",
	"prize_total_amount" bigint,
	"prize_first_amount" bigint,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_categories_position_chk" CHECK ("competition_categories"."position" BETWEEN 0 AND 19),
	CONSTRAINT "competition_categories_registration_end_pair_chk" CHECK (("competition_categories"."registration_end_at" IS NULL) = ("competition_categories"."registration_end_has_time" IS NULL)),
	CONSTRAINT "competition_categories_submission_deadline_pair_chk" CHECK (("competition_categories"."submission_deadline_at" IS NULL) = ("competition_categories"."submission_deadline_has_time" IS NULL)),
	CONSTRAINT "competition_categories_audience_chk" CHECK ("competition_categories"."audience" IS NULL OR cardinality("competition_categories"."audience") > 0),
	CONSTRAINT "competition_categories_team_size_mode_chk" CHECK (("competition_categories"."mode" IS NOT NULL AND "competition_categories"."mode" IN ('team', 'both')) OR ("competition_categories"."min_team_size" IS NULL AND "competition_categories"."max_team_size" IS NULL)),
	CONSTRAINT "competition_categories_min_team_size_chk" CHECK ("competition_categories"."min_team_size" IS NULL OR "competition_categories"."min_team_size" >= 1),
	CONSTRAINT "competition_categories_team_size_order_chk" CHECK ("competition_categories"."min_team_size" IS NULL OR "competition_categories"."max_team_size" IS NULL OR "competition_categories"."max_team_size" >= "competition_categories"."min_team_size"),
	CONSTRAINT "competition_categories_fee_basis_chk" CHECK ("competition_categories"."fee_basis" IS NULL OR "competition_categories"."fee_state" IS NOT DISTINCT FROM 'stated'),
	CONSTRAINT "competition_categories_prize_total_amount_chk" CHECK ("competition_categories"."prize_total_amount" IS NULL OR "competition_categories"."prize_total_amount" > 0),
	CONSTRAINT "competition_categories_prize_first_amount_chk" CHECK ("competition_categories"."prize_first_amount" IS NULL OR "competition_categories"."prize_first_amount" > 0),
	CONSTRAINT "competition_categories_prize_first_within_total_chk" CHECK ("competition_categories"."prize_first_amount" IS NULL OR "competition_categories"."prize_total_amount" IS NULL OR "competition_categories"."prize_first_amount" <= "competition_categories"."prize_total_amount"),
	CONSTRAINT "competition_categories_description_length_chk" CHECK ("competition_categories"."description" IS NULL OR char_length("competition_categories"."description") <= 500)
);
--> statement-breakpoint
CREATE TABLE "competition_category_fee_waves" (
	"category_id" text NOT NULL,
	"position" smallint NOT NULL,
	"amount" bigint NOT NULL,
	"ends_on" date,
	CONSTRAINT "competition_category_fee_waves_category_id_position_pk" PRIMARY KEY("category_id","position"),
	CONSTRAINT "competition_category_fee_waves_position_chk" CHECK ("competition_category_fee_waves"."position" BETWEEN 0 AND 4),
	CONSTRAINT "competition_category_fee_waves_amount_chk" CHECK ("competition_category_fee_waves"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "competition_category_topics" (
	"category_id" text NOT NULL,
	"topic" "competition_topic" NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "competition_category_topics_category_id_topic_pk" PRIMARY KEY("category_id","topic"),
	CONSTRAINT "competition_category_topics_position_chk" CHECK ("competition_category_topics"."position" BETWEEN 0 AND 4)
);
--> statement-breakpoint
CREATE TABLE "competition_repost_images" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"r2_key" text NOT NULL,
	"position" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_repost_images_position_chk" CHECK ("competition_repost_images"."position" BETWEEN 0 AND 9),
	CONSTRAINT "competition_repost_images_r2_key_prefix_chk" CHECK (left("competition_repost_images"."r2_key", char_length('repost-posters/' || "competition_repost_images"."competition_id" || '/')) = 'repost-posters/' || "competition_repost_images"."competition_id" || '/')
);
--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_registration_end_before_event_start_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_repost_published_required_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_published_repost_not_blank_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_repost_published_city_chk";--> statement-breakpoint
ALTER TABLE "saved_listing_reminders" ADD COLUMN "deadline_kind" "saved_listing_deadline_kind" DEFAULT 'registration_close' NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_category_fee_waves" ADD CONSTRAINT "competition_category_fee_waves_category_id_competition_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."competition_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_category_topics" ADD CONSTRAINT "competition_category_topics_category_id_competition_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."competition_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_repost_images" ADD CONSTRAINT "competition_repost_images_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_categories_competition_id_idx" ON "competition_categories" USING btree ("competition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_categories_competition_id_position_idx" ON "competition_categories" USING btree ("competition_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_category_fee_waves_one_open_ended_idx" ON "competition_category_fee_waves" USING btree ("category_id") WHERE "competition_category_fee_waves"."ends_on" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_category_topics_category_id_position_idx" ON "competition_category_topics" USING btree ("category_id","position");--> statement-breakpoint
CREATE INDEX "competition_category_topics_topic_idx" ON "competition_category_topics" USING btree ("topic");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_repost_images_r2_key_unique_idx" ON "competition_repost_images" USING btree ("r2_key");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_repost_images_competition_id_position_idx" ON "competition_repost_images" USING btree ("competition_id","position");--> statement-breakpoint
ALTER TABLE "saved_listing_reminders" DROP CONSTRAINT "saved_listing_reminders_pk";
--> statement-breakpoint
ALTER TABLE "saved_listing_reminders" ADD CONSTRAINT "saved_listing_reminders_pk" PRIMARY KEY("competition_id","user_id","deadline_kind","reminder_kind","close_at");--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_cabang_columns_retired_chk" CHECK ("competitions"."channel" = 'hosted' OR ("competitions"."mode" IS NULL AND "competitions"."min_team_size" IS NULL AND "competitions"."max_team_size" IS NULL AND "competitions"."audience" IS NULL AND "competitions"."poster_r2_key" IS NULL AND "competitions"."repost_fee_state" IS NULL AND "competitions"."repost_fee_basis" IS NULL AND "competitions"."repost_fee_amount" IS NULL AND "competitions"."prize_total_amount" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_registration_end_before_event_start_chk" CHECK ("competitions"."channel" <> 'hosted' OR "competitions"."registration_end_at" IS NULL OR "competitions"."event_start_at" IS NULL OR "competitions"."registration_end_at" < "competitions"."event_start_at");--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_required_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR ("competitions"."source_platform" IS NOT NULL AND "competitions"."source_account" IS NOT NULL AND "competitions"."source_taken_on" IS NOT NULL AND "competitions"."registration_url" IS NOT NULL AND "competitions"."registration_url_key" IS NOT NULL AND "competitions"."registration_end_at" IS NOT NULL AND "competitions"."registration_end_has_time" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_published_repost_not_blank_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR (("competitions"."organizer_display_name" IS NULL OR btrim("competitions"."organizer_display_name") <> '') AND btrim("competitions"."source_account") <> '' AND btrim("competitions"."registration_url") <> '' AND btrim("competitions"."registration_url_key") <> ''));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_city_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR "competitions"."location_city" IS NULL OR ("competitions"."location" IS NOT NULL AND "competitions"."location" IN ('offline', 'hybrid')));