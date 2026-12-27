CREATE TYPE "public"."connected_app_call_outcome" AS ENUM('answered', 'refused', 'failed');--> statement-breakpoint
CREATE TYPE "public"."connected_app_end_reason" AS ENUM('disconnected', 'token_reused', 'code_reused');--> statement-breakpoint
CREATE TYPE "public"."connected_app_scope" AS ENUM('repost_details');--> statement-breakpoint
CREATE TYPE "public"."connected_app_token_kind" AS ENUM('access', 'refresh');--> statement-breakpoint
CREATE TABLE "connected_app_calls" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"grant_id" text NOT NULL,
	"tool" text NOT NULL,
	"outcome" "connected_app_call_outcome" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connected_app_codes" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"grant_id" text NOT NULL,
	"code_hash" text NOT NULL,
	"code_challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connected_app_grants" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"scopes" "connected_app_scope"[] NOT NULL,
	"session_signed_in_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_reason" "connected_app_end_reason",
	CONSTRAINT "connected_app_grants_scopes_chk" CHECK (cardinality("connected_app_grants"."scopes") > 0),
	CONSTRAINT "connected_app_grants_ended_chk" CHECK (("connected_app_grants"."ended_at" IS NULL) = ("connected_app_grants"."ended_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "connected_app_tokens" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"grant_id" text NOT NULL,
	"kind" "connected_app_token_kind" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"leeway_used_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connected_app_tokens_refresh_only_chk" CHECK ("connected_app_tokens"."kind" = 'refresh' OR ("connected_app_tokens"."consumed_at" IS NULL AND "connected_app_tokens"."leeway_used_at" IS NULL AND "connected_app_tokens"."superseded_at" IS NULL)),
	CONSTRAINT "connected_app_tokens_leeway_chk" CHECK ("connected_app_tokens"."leeway_used_at" IS NULL OR "connected_app_tokens"."consumed_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "connected_app_calls" ADD CONSTRAINT "connected_app_calls_grant_id_connected_app_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."connected_app_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app_codes" ADD CONSTRAINT "connected_app_codes_grant_id_connected_app_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."connected_app_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app_grants" ADD CONSTRAINT "connected_app_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app_tokens" ADD CONSTRAINT "connected_app_tokens_grant_id_connected_app_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."connected_app_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connected_app_calls_grant_id_idx" ON "connected_app_calls" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "connected_app_calls_created_at_idx" ON "connected_app_calls" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connected_app_codes_code_hash_unique_idx" ON "connected_app_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "connected_app_codes_grant_id_idx" ON "connected_app_codes" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "connected_app_codes_expires_at_idx" ON "connected_app_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "connected_app_grants_user_id_idx" ON "connected_app_grants" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connected_app_tokens_token_hash_unique_idx" ON "connected_app_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "connected_app_tokens_grant_id_idx" ON "connected_app_tokens" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "connected_app_tokens_expires_at_idx" ON "connected_app_tokens" USING btree ("expires_at");