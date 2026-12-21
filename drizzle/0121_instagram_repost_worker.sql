CREATE TYPE "public"."instagram_seen_post_outcome" AS ENUM('in_progress', 'draft_created', 'borderline_draft', 'no_image_draft', 'duplicate', 'no_title', 'closed', 'school_only', 'carousel', 'video', 'reading_failed');--> statement-breakpoint
CREATE TYPE "public"."instagram_worker_alert_cause" AS ENUM('token_refused', 'key_refused', 'config_missing', 'stale_run', 'empty_runs', 'readings_failed');--> statement-breakpoint
CREATE TYPE "public"."instagram_worker_run_outcome" AS ENUM('running', 'completed', 'failed', 'token_refused', 'key_refused', 'config_missing');--> statement-breakpoint
CREATE TYPE "public"."repost_origin" AS ENUM('instagram_worker');--> statement-breakpoint
CREATE TABLE "instagram_seen_posts" (
	"post_id" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"outcome" "instagram_seen_post_outcome" NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"draft_id" text,
	"duplicate_of_id" text,
	"judul_key" text,
	"organizer_key" text,
	"latest_close_at" timestamp with time zone,
	"model_calls" smallint DEFAULT 0 NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instagram_worker_alert" (
	"id" smallint PRIMARY KEY NOT NULL,
	"cause" "instagram_worker_alert_cause",
	"since" timestamp with time zone,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "instagram_worker_alert_one_row_chk" CHECK ("instagram_worker_alert"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "instagram_worker_call_days" (
	"wib_date" date PRIMARY KEY NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "instagram_worker_call_days_calls_chk" CHECK ("instagram_worker_call_days"."calls" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "instagram_worker_runs" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" "instagram_worker_run_outcome" DEFAULT 'running' NOT NULL,
	"new_posts" integer DEFAULT 0 NOT NULL,
	"drafts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_hosted_no_repost_columns_chk";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "repost_origin" "repost_origin";--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "possible_duplicate_of_id" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "worker_review_notes" jsonb;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "organizer_instagram_handle" text;--> statement-breakpoint
ALTER TABLE "instagram_seen_posts" ADD CONSTRAINT "instagram_seen_posts_draft_id_competitions_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instagram_seen_posts" ADD CONSTRAINT "instagram_seen_posts_duplicate_of_id_competitions_id_fk" FOREIGN KEY ("duplicate_of_id") REFERENCES "public"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_possible_duplicate_of_id_fk" FOREIGN KEY ("possible_duplicate_of_id") REFERENCES "public"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competitions_possible_duplicate_of_id_idx" ON "competitions" USING btree ("possible_duplicate_of_id");--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_hosted_no_repost_columns_chk" CHECK ("competitions"."channel" <> 'hosted' OR ("competitions"."organizer_display_name" IS NULL AND "competitions"."organizer_website_url" IS NULL AND "competitions"."source_platform" IS NULL AND "competitions"."source_platform_other" IS NULL AND "competitions"."source_account" IS NULL AND "competitions"."source_taken_on" IS NULL AND "competitions"."original_post_url" IS NULL AND "competitions"."original_post_url_key" IS NULL AND "competitions"."registration_url" IS NULL AND "competitions"."registration_url_key" IS NULL AND "competitions"."poster_r2_key" IS NULL AND "competitions"."registration_end_has_time" IS NULL AND "competitions"."repost_fee_state" IS NULL AND "competitions"."repost_fee_basis" IS NULL AND "competitions"."repost_fee_amount" IS NULL AND "competitions"."prize_total_amount" IS NULL AND "competitions"."claimed_at" IS NULL AND "competitions"."claimed_by_user_id" IS NULL AND "competitions"."taken_down_at" IS NULL AND "competitions"."taken_down_kind" IS NULL AND "competitions"."taken_down_reason" IS NULL AND "competitions"."taken_down_by_user_id" IS NULL AND "competitions"."links_released_at" IS NULL AND "competitions"."links_released_by_user_id" IS NULL AND "competitions"."repost_origin" IS NULL AND "competitions"."possible_duplicate_of_id" IS NULL AND "competitions"."worker_review_notes" IS NULL AND "competitions"."organizer_instagram_handle" IS NULL));
--> statement-breakpoint
-- The Instagram worker's own account. It holds platform_ops and has no password, no linked
-- account, no MFA factor and no verified email, so no sign-in path reaches it. Running this file
-- again writes nothing. A workspace slug and a username share one namespace, so a workspace that
-- already holds the slug pembaca-instagram stops the migration with a message and writes nothing.
-- A user that already holds the email or the username is refused by their unique indexes.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "users"
    WHERE "id" = '8d3f6a2e-5b1c-4e7a-9f20-6c4b1a7e9d35'
  ) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "institutions"
    WHERE "slug" = 'pembaca-instagram'
  ) THEN
    RAISE EXCEPTION
      'instagram worker account not created: institution slug pembaca-instagram is already held by a workspace';
  END IF;

  INSERT INTO "users" ("id", "name", "email", "username", "role", "status", "candidate_verified_at")
  VALUES (
    '8d3f6a2e-5b1c-4e7a-9f20-6c4b1a7e9d35',
    'Pembaca Instagram',
    'pembaca-instagram@lombakita.invalid',
    'pembaca_instagram',
    'platform_ops',
    'active',
    now()
  );
END;
$$;