CREATE TABLE "registration_seen_marks" (
	"user_id" text NOT NULL,
	"registration_id" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_seen_marks_user_id_registration_id_pk" PRIMARY KEY("user_id","registration_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "registration_id" text;--> statement-breakpoint
ALTER TABLE "registration_seen_marks" ADD CONSTRAINT "registration_seen_marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration_seen_marks" ADD CONSTRAINT "registration_seen_marks_registration_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."competition_registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "registration_seen_marks_registration_id_idx" ON "registration_seen_marks" USING btree ("registration_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_registration_id_competition_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."competition_registrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_registration_id_idx" ON "notifications" USING btree ("registration_id");