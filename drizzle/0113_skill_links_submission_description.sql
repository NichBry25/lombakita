ALTER TABLE "profile_skills" ADD COLUMN "position" integer;
--> statement-breakpoint
-- Numbers each account's skills from 1 in the order the profile read used before this column: lower(name).
UPDATE "profile_skills" SET "position" = "numbered"."position"
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "user_id" ORDER BY lower("name")) AS "position"
  FROM "profile_skills"
) AS "numbered"
WHERE "profile_skills"."id" = "numbered"."id";
--> statement-breakpoint
ALTER TABLE "profile_skills" ALTER COLUMN "position" SET NOT NULL;
--> statement-breakpoint
-- Code that adds a skill without naming a position puts it after the account's last skill.
CREATE OR REPLACE FUNCTION "profile_skills_position_at_end"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."position" IS NULL THEN
    SELECT coalesce(max("position"), 0) + 1 INTO NEW."position"
    FROM "profile_skills"
    WHERE "user_id" = NEW."user_id";
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "profile_skills_position_at_end"
  BEFORE INSERT ON "profile_skills"
  FOR EACH ROW
  EXECUTE FUNCTION "profile_skills_position_at_end"();
--> statement-breakpoint
ALTER TABLE "competition_submissions" ADD COLUMN "description" text;
--> statement-breakpoint
ALTER TABLE "competition_submissions" ADD CONSTRAINT "competition_submissions_description_length_chk" CHECK (char_length("competition_submissions"."description") <= 2000);
--> statement-breakpoint
CREATE UNIQUE INDEX "profile_skills_id_user_id_unique_idx" ON "profile_skills" USING btree ("id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "profile_experiences_id_user_id_unique_idx" ON "profile_experiences" USING btree ("id","user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "profile_certifications_id_user_id_unique_idx" ON "profile_certifications" USING btree ("id","user_id");
--> statement-breakpoint
CREATE TABLE "profile_skill_links" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"user_id" text NOT NULL,
	"skill_id" text NOT NULL,
	"experience_id" text,
	"certification_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_skill_links_one_item_chk" CHECK (num_nonnulls("profile_skill_links"."experience_id", "profile_skill_links"."certification_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "profile_skill_links" ADD CONSTRAINT "profile_skill_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profile_skill_links" ADD CONSTRAINT "profile_skill_links_skill_fk" FOREIGN KEY ("skill_id","user_id") REFERENCES "public"."profile_skills"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profile_skill_links" ADD CONSTRAINT "profile_skill_links_experience_fk" FOREIGN KEY ("experience_id","user_id") REFERENCES "public"."profile_experiences"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profile_skill_links" ADD CONSTRAINT "profile_skill_links_certification_fk" FOREIGN KEY ("certification_id","user_id") REFERENCES "public"."profile_certifications"("id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "profile_skill_links_user_id_idx" ON "profile_skill_links" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "profile_skill_links_experience_id_idx" ON "profile_skill_links" USING btree ("experience_id");
--> statement-breakpoint
CREATE INDEX "profile_skill_links_certification_id_idx" ON "profile_skill_links" USING btree ("certification_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "profile_skill_links_skill_experience_unique_idx" ON "profile_skill_links" USING btree ("skill_id","experience_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "profile_skill_links_skill_certification_unique_idx" ON "profile_skill_links" USING btree ("skill_id","certification_id");
