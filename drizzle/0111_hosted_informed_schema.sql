CREATE TYPE "public"."organizer_activity_kind" AS ENUM('registration', 'document', 'submission');--> statement-breakpoint
CREATE TYPE "public"."registrant_reminder_kind" AS ENUM('submission_three_days', 'submission_one_day', 'event_start_one_day');--> statement-breakpoint
CREATE TABLE "pending_cabang_edit_notices" (
	"category_id" text NOT NULL,
	"competition_id" text NOT NULL,
	"changed_fields" text[] NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_edit_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pending_cabang_edit_notices_pk" PRIMARY KEY("category_id")
);
--> statement-breakpoint
CREATE TABLE "pending_organizer_activity" (
	"category_id" text NOT NULL,
	"activity_kind" "organizer_activity_kind" NOT NULL,
	"count" integer NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pending_organizer_activity_pk" PRIMARY KEY("category_id","activity_kind")
);
--> statement-breakpoint
CREATE TABLE "registrant_reminders" (
	"category_id" text NOT NULL,
	"user_id" text NOT NULL,
	"reminder_kind" "registrant_reminder_kind" NOT NULL,
	"due_for" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "registrant_reminders_pk" PRIMARY KEY("category_id","user_id","reminder_kind","due_for")
);
--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "group_link" text;--> statement-breakpoint
ALTER TABLE "competition_registrations" ADD COLUMN "legal_version" text;--> statement-breakpoint
ALTER TABLE "competition_results" ADD COLUMN "is_winner" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_results" ADD COLUMN "first_published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD COLUMN "legal_version" text;--> statement-breakpoint
ALTER TABLE "pending_cabang_edit_notices" ADD CONSTRAINT "pending_cabang_edit_notices_cabang_fk" FOREIGN KEY ("competition_id","category_id") REFERENCES "public"."competition_categories"("competition_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_organizer_activity" ADD CONSTRAINT "pending_organizer_activity_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."competition_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registrant_reminders" ADD CONSTRAINT "registrant_reminders_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."competition_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registrant_reminders" ADD CONSTRAINT "registrant_reminders_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "registrant_reminders_user_id_idx" ON "registrant_reminders" USING btree ("user_id");
--> statement-breakpoint
-- A published result takes its published time as its first published time.
UPDATE "competition_results"
SET "first_published_at" = "published_at"
WHERE "result_status" = 'published'
  AND "published_at" IS NOT NULL
  AND "first_published_at" IS NULL;
--> statement-breakpoint
-- A result that is a draft again takes the earliest time its publish reached the audit log. A row is
-- found by its own registration or, for a team, through the team of the registration that was pressed.
-- Only a row without a first published time is written, so running the file again changes nothing.
UPDATE "competition_results" r
SET "first_published_at" = earliest."first_audit_at"
FROM (
  SELECT cr."id" AS "result_id", min(a."created_at") AS "first_audit_at"
  FROM "competition_results" cr
  JOIN "competition_registrations" g ON g."id" = cr."registration_id"
  JOIN "institution_audit_logs" a
    ON a."action" = 'result_published'
   AND a."metadata"->>'competitionId' = cr."competition_id"
   AND (
     a."metadata"->>'registrationId' = cr."registration_id"
     OR a."metadata"->>'teamId' = g."team_id"
   )
  GROUP BY cr."id"
) earliest
WHERE r."id" = earliest."result_id"
  AND r."first_published_at" IS NULL;