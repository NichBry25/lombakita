-- The mirror trigger copies a contact the previous deployment writes and is dropped by a later migration.
DROP TRIGGER IF EXISTS "competition_images_requires_repost" ON "competition_images";
--> statement-breakpoint
DROP TRIGGER IF EXISTS "competition_contacts_requires_repost" ON "competition_contacts";
--> statement-breakpoint
INSERT INTO "competition_contacts" ("id", "competition_id", "name", "phone", "role_label", "sort_order")
SELECT 'organizer-contact-' || "competitions"."id", "competitions"."id", left("institutions"."display_name", 100), "competitions"."organizer_contact_value", 'Panitia', 0
FROM "competitions"
INNER JOIN "institutions" ON "institutions"."id" = "competitions"."institution_id"
WHERE "competitions"."channel" = 'hosted'
  AND "competitions"."organizer_contact_kind" IN ('whatsapp', 'phone')
  AND "competitions"."deleted_at" IS NULL
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "hosted_organizer_contact_mirror"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."channel" <> 'hosted' THEN
    RETURN NEW;
  END IF;
  IF NEW."organizer_contact_kind" IN ('whatsapp', 'phone') THEN
    INSERT INTO "competition_contacts" ("id", "competition_id", "name", "phone", "role_label", "sort_order")
    SELECT 'organizer-contact-' || NEW."id", NEW."id", left("institutions"."display_name", 100), NEW."organizer_contact_value", 'Panitia', 0
    FROM "institutions"
    WHERE "institutions"."id" = NEW."institution_id"
    ON CONFLICT ("id") DO UPDATE SET "phone" = EXCLUDED."phone";
  ELSE
    DELETE FROM "competition_contacts" WHERE "id" = 'organizer-contact-' || NEW."id";
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competitions_hosted_organizer_contact_mirror"
  AFTER UPDATE OF "organizer_contact_kind", "organizer_contact_value" ON "competitions"
  FOR EACH ROW
  EXECUTE FUNCTION "hosted_organizer_contact_mirror"();
