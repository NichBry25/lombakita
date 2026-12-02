-- The house workspace owns every repost that nobody has claimed.
--
-- It carries the default status and verification of every new workspace, so no screen shows it
-- as verified, and it has no member rows. Running this file again writes nothing. A workspace
-- slug and a username share one namespace, so a workspace that already holds the slug without
-- being the house workspace, or a user that already holds the matching username, stops the
-- migration with a message and writes nothing.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "institutions"
    WHERE "slug" = 'info-lomba' AND "is_house_workspace" = true
  ) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM "institutions"
    WHERE "slug" = 'info-lomba' AND "is_house_workspace" = false
  ) THEN
    RAISE EXCEPTION
      'house workspace not created: institution slug info-lomba is already held by another workspace';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "users"
    WHERE "username" = 'info_lomba'
  ) THEN
    RAISE EXCEPTION
      'house workspace not created: username info_lomba is already held by a user';
  END IF;

  INSERT INTO "institutions" ("display_name", "slug", "is_house_workspace", "institution_type")
  VALUES ('Info Lomba', 'info-lomba', true, 'company');
END;
$$;
