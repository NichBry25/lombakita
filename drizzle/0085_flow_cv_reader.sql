ALTER TABLE "user_profiles" ALTER COLUMN "resume_public" SET DEFAULT true;--> statement-breakpoint
UPDATE "user_profiles" SET "resume_public" = true WHERE "resume_r2_key" IS NOT NULL;
