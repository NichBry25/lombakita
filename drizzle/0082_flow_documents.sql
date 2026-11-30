CREATE TYPE "public"."competition_document_scope" AS ENUM('each_member', 'once_per_team');--> statement-breakpoint
CREATE TABLE "competition_required_documents" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"position" smallint NOT NULL,
	"title" text NOT NULL,
	"note" text,
	"scope" "competition_document_scope" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_required_documents_position_chk" CHECK (("competition_required_documents"."position" between 0 and 9) or ("competition_required_documents"."position" between 100 and 109))
);
--> statement-breakpoint
DROP INDEX "competition_document_requests_open_unique_idx";--> statement-breakpoint
ALTER TABLE "competition_document_requests" ADD COLUMN "required_document_id" text;--> statement-breakpoint
ALTER TABLE "competition_required_documents" ADD CONSTRAINT "competition_required_documents_competition_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_required_documents_competition_position_unique_idx" ON "competition_required_documents" USING btree ("competition_id","position");--> statement-breakpoint
ALTER TABLE "competition_document_requests" ADD CONSTRAINT "competition_document_requests_required_document_id_fk" FOREIGN KEY ("required_document_id") REFERENCES "public"."competition_required_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_document_requests_required_document_id_idx" ON "competition_document_requests" USING btree ("required_document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "competition_document_requests_open_title_unique_idx" ON "competition_document_requests" USING btree ("registration_id","title") WHERE "competition_document_requests"."status" in ('requested', 'submitted');