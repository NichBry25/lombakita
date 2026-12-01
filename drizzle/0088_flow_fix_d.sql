ALTER TABLE "profile_certifications" ALTER COLUMN "issuer" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_experiences" ALTER COLUMN "organization_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_document_request_files" ADD COLUMN "uploaded_by_user_id" text;--> statement-breakpoint
ALTER TABLE "competition_document_requests" ADD COLUMN "scope" "competition_document_scope" DEFAULT 'each_member' NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_document_request_files" ADD CONSTRAINT "competition_document_request_files_uploaded_by_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_document_request_files_uploaded_by_idx" ON "competition_document_request_files" USING btree ("uploaded_by_user_id");--> statement-breakpoint
UPDATE "competition_document_requests" AS r SET "scope" = 'once_per_team' FROM "competition_required_documents" AS d, "competition_registrations" AS g WHERE d."id" = r."required_document_id" AND d."scope" = 'once_per_team' AND g."id" = r."registration_id" AND g."team_id" IS NOT NULL AND r."scope" = 'each_member';