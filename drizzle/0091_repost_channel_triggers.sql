-- A competition never changes channel, and a repost never owns a hosted-only child row.
--
-- The channel is written once, at insert. A claim moves a repost to another workspace and sets
-- claimed_at, and never touches the channel. An update that writes the channel it already holds
-- passes.
--
-- Naming a column in BEFORE UPDATE OF puts that column into the trigger definition, so Postgres
-- refuses ALTER COLUMN ... TYPE on it (SQLSTATE 0A000). A migration that reshapes
-- competitions.channel or a competition_id column listed below drops the trigger first and
-- creates it again afterwards.
CREATE OR REPLACE FUNCTION "competitions_channel_no_change"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."channel" IS DISTINCT FROM NEW."channel" THEN
    RAISE EXCEPTION
      'competitions.channel cannot change: % -> %',
      OLD."channel", NEW."channel"
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'competitions_channel_no_change';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competitions_channel_no_change"
  BEFORE UPDATE OF "channel" ON "competitions"
  FOR EACH ROW
  EXECUTE FUNCTION "competitions_channel_no_change"();
--> statement-breakpoint
-- The app refuses these writes first with a clean message. This function is the floor under it.
-- A row without a competition_id and a competition_id that matches no competition pass here: the
-- foreign key owns the second case.
CREATE OR REPLACE FUNCTION "competition_child_rejects_repost"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."competition_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "competitions"
    WHERE "id" = NEW."competition_id" AND "channel" <> 'hosted'
  ) THEN
    RAISE EXCEPTION 'repost_not_hosted'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_reviews_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_reviews"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_registrations_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_registrations"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_required_documents_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_required_documents"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "teams_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "teams"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_participant_removals_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_participant_removals"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_results_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_results"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "recruiter_verification_submissions_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "recruiter_verification_submissions"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "finance_manual_payment_proofs_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "finance_manual_payment_proofs"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "finance_manual_payment_proof_attempts_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "finance_manual_payment_proof_attempts"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "finance_fee_disclosure_acknowledgements_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "finance_fee_disclosure_acknowledgements"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
