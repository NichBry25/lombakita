CREATE TYPE "public"."competition_part" AS ENUM('main_fields', 'eligibility', 'payment_window', 'cabang', 'contacts', 'prizes', 'stages', 'required_documents');--> statement-breakpoint
CREATE TABLE "competition_part_edits" (
	"competition_id" text NOT NULL,
	"part" "competition_part" NOT NULL,
	"scope_id" text NOT NULL,
	"editor_user_id" text,
	"edited_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "competition_part_edits_competition_id_part_scope_id_pk" PRIMARY KEY("competition_id","part","scope_id")
);
--> statement-breakpoint
ALTER TABLE "competition_part_edits" ADD CONSTRAINT "competition_part_edits_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_part_edits" ADD CONSTRAINT "competition_part_edits_editor_user_id_users_id_fk" FOREIGN KEY ("editor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;