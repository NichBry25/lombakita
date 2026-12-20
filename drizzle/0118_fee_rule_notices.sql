CREATE TABLE "finance_fee_rule_notices" (
	"fee_rule_id" text NOT NULL,
	"institution_id" text NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_fee_rule_notices_fee_rule_id_institution_id_kind_pk" PRIMARY KEY("fee_rule_id","institution_id","kind"),
	CONSTRAINT "finance_fee_rule_notices_kind_chk" CHECK ("finance_fee_rule_notices"."kind" IN ('scheduled', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "finance_fee_rule_notices" ADD CONSTRAINT "finance_fee_rule_notices_fee_rule_id_finance_fee_rules_id_fk" FOREIGN KEY ("fee_rule_id") REFERENCES "public"."finance_fee_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_fee_rule_notices" ADD CONSTRAINT "finance_fee_rule_notices_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;