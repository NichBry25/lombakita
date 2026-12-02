-- A repost-only child row never sits on a hosted competition, and the house workspace never
-- gains members or invitations and never loses or gains its flag after the row is inserted.
--
-- Naming a column in BEFORE UPDATE OF puts that column into the trigger definition, so Postgres
-- refuses ALTER COLUMN ... TYPE on it (SQLSTATE 0A000). A migration that reshapes a column listed
-- below drops the trigger first and creates it again afterwards.
--
-- A row without a competition_id and a competition_id that matches no competition pass the first
-- function: the foreign key owns the second case. saved_listing_reminders carries no trigger
-- because a hosted competition can be saved.
CREATE OR REPLACE FUNCTION "competition_child_requires_repost"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."competition_id" IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "competitions"
    WHERE "id" = NEW."competition_id" AND "channel" = 'hosted'
  ) THEN
    RAISE EXCEPTION 'hosted_not_repost'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "repost_claims_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "repost_claims"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "repost_contacts_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "repost_contacts"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "repost_takedown_requests_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "repost_takedown_requests"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_address_redirects_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_address_redirects"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "institution_child_rejects_house_workspace"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "institutions"
    WHERE "id" = NEW."institution_id" AND "is_house_workspace" = true
  ) THEN
    RAISE EXCEPTION 'house_workspace_locked'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "institution_memberships_house_workspace_locked"
  BEFORE INSERT OR UPDATE OF "institution_id" ON "institution_memberships"
  FOR EACH ROW
  EXECUTE FUNCTION "institution_child_rejects_house_workspace"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "institution_invitations_house_workspace_locked"
  BEFORE INSERT OR UPDATE OF "institution_id" ON "institution_invitations"
  FOR EACH ROW
  EXECUTE FUNCTION "institution_child_rejects_house_workspace"();
--> statement-breakpoint
-- The flag is set only by the insert that creates the house row.
CREATE OR REPLACE FUNCTION "institutions_house_workspace_flag_locked"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."is_house_workspace" IS DISTINCT FROM NEW."is_house_workspace" THEN
    RAISE EXCEPTION 'house_workspace_locked'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "institutions_house_workspace_flag_locked"
  BEFORE UPDATE OF "is_house_workspace" ON "institutions"
  FOR EACH ROW
  EXECUTE FUNCTION "institutions_house_workspace_flag_locked"();
