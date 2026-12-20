CREATE TABLE "competition_category_group_links" (
	"category_id" text NOT NULL,
	"position" smallint NOT NULL,
	"url" text NOT NULL,
	"description" text,
	CONSTRAINT "competition_category_group_links_category_id_position_pk" PRIMARY KEY("category_id","position"),
	CONSTRAINT "competition_category_group_links_position_chk" CHECK ("competition_category_group_links"."position" BETWEEN 0 AND 4),
	CONSTRAINT "competition_category_group_links_url_scheme_chk" CHECK ("competition_category_group_links"."url" ~* '^https?://'),
	CONSTRAINT "competition_category_group_links_url_length_chk" CHECK (char_length("competition_category_group_links"."url") <= 2048),
	CONSTRAINT "competition_category_group_links_description_length_chk" CHECK ("competition_category_group_links"."description" IS NULL OR char_length("competition_category_group_links"."description") BETWEEN 1 AND 80)
);
--> statement-breakpoint
ALTER TABLE "competition_category_group_links" ADD CONSTRAINT "competition_category_group_links_category_id_competition_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."competition_categories"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Each cabang's existing group link becomes its first link with no description, copied exactly as
-- stored. A value the new table refuses fails the migration.
INSERT INTO "competition_category_group_links" ("category_id", "position", "url", "description")
SELECT "id", 0, "group_link", NULL
FROM "competition_categories"
WHERE "group_link" IS NOT NULL;