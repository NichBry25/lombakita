ALTER TABLE "finance_fee_disclosure_acknowledgements" ADD COLUMN "acknowledged_language" "app_language";--> statement-breakpoint
ALTER TABLE "finance_fee_rule_consents" ADD COLUMN "consented_language" "app_language";--> statement-breakpoint
ALTER TABLE "host_check_fee_consents" ADD COLUMN "consented_language" "app_language";