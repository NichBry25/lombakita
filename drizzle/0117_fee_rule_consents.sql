CREATE TABLE "finance_fee_rule_cancellations" (
	"fee_rule_id" text PRIMARY KEY NOT NULL,
	"cancelled_by_user_id" text NOT NULL,
	"cancelled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance_fee_rule_consents" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"institution_id" text NOT NULL,
	"fee_rule_id" text NOT NULL,
	"consented_by_user_id" text NOT NULL,
	"consented_by_role" "institution_membership_role" NOT NULL,
	"fee_basis_points" integer NOT NULL,
	"fee_flat_amount" bigint NOT NULL,
	"minimum_fee_amount" bigint,
	"maximum_fee_amount" bigint,
	"currency" text NOT NULL,
	"consented_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_fee_rule_consents_role_chk" CHECK ("finance_fee_rule_consents"."consented_by_role" IN ('institution_owner', 'institution_staff')),
	CONSTRAINT "finance_fee_rule_consents_currency_chk" CHECK ("finance_fee_rule_consents"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "finance_fee_rules" ADD COLUMN "asks_consent" boolean;
--> statement-breakpoint
UPDATE "finance_fee_rules" SET "asks_consent" = false;
--> statement-breakpoint
ALTER TABLE "finance_fee_rules" ALTER COLUMN "asks_consent" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "finance_fee_rule_cancellations" ADD CONSTRAINT "finance_fee_rule_cancellations_fee_rule_id_finance_fee_rules_id_fk" FOREIGN KEY ("fee_rule_id") REFERENCES "public"."finance_fee_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_fee_rule_cancellations" ADD CONSTRAINT "finance_fee_rule_cancellations_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_fee_rule_consents" ADD CONSTRAINT "finance_fee_rule_consents_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_fee_rule_consents" ADD CONSTRAINT "finance_fee_rule_consents_fee_rule_id_finance_fee_rules_id_fk" FOREIGN KEY ("fee_rule_id") REFERENCES "public"."finance_fee_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_fee_rule_consents" ADD CONSTRAINT "finance_fee_rule_consents_consented_by_user_id_users_id_fk" FOREIGN KEY ("consented_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "finance_fee_rule_consents_institution_rule_unique_idx" ON "finance_fee_rule_consents" USING btree ("institution_id","fee_rule_id");--> statement-breakpoint
CREATE INDEX "finance_fee_rule_consents_fee_rule_id_idx" ON "finance_fee_rule_consents" USING btree ("fee_rule_id");