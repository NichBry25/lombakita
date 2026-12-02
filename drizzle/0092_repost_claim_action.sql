CREATE TYPE "public"."repost_claim_action" AS ENUM('move', 'take_down');--> statement-breakpoint
DROP INDEX "repost_claims_competition_claimant_pending_unique_idx";--> statement-breakpoint
ALTER TABLE "repost_claims" ADD COLUMN "claim_action" "repost_claim_action" NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "repost_claims_competition_claimant_open_unique_idx" ON "repost_claims" USING btree ("competition_id","claimant_user_id") WHERE "repost_claims"."status" in ('pending', 'disputed');