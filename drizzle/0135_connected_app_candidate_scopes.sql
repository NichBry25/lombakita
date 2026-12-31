ALTER TYPE "public"."connected_app_scope" ADD VALUE 'candidate_view';--> statement-breakpoint
ALTER TYPE "public"."connected_app_scope" ADD VALUE 'candidate_saves';--> statement-breakpoint
ALTER TABLE "connected_app_calls" ADD COLUMN "competition_id" text;--> statement-breakpoint
ALTER TABLE "connected_app_calls" ADD CONSTRAINT "connected_app_calls_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connected_app_calls_competition_id_idx" ON "connected_app_calls" USING btree ("competition_id");