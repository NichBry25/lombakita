ALTER TABLE "users" ALTER COLUMN "language" SET DEFAULT 'id';--> statement-breakpoint
UPDATE "users" SET "language" = 'id' WHERE "language" IS NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "language" SET NOT NULL;