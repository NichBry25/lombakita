-- The two views at the end serve the previous deployment until a later migration drops them.
ALTER TABLE "competition_repost_images" RENAME TO "competition_images";
--> statement-breakpoint
ALTER TABLE "competition_images" RENAME CONSTRAINT "competition_repost_images_pkey" TO "competition_images_pkey";
--> statement-breakpoint
ALTER TABLE "competition_images" RENAME CONSTRAINT "competition_repost_images_position_chk" TO "competition_images_position_chk";
--> statement-breakpoint
ALTER TABLE "competition_images" RENAME CONSTRAINT "competition_repost_images_r2_key_prefix_chk" TO "competition_images_r2_key_prefix_chk";
--> statement-breakpoint
ALTER TABLE "competition_images" RENAME CONSTRAINT "competition_repost_images_competition_id_competitions_id_fk" TO "competition_images_competition_id_competitions_id_fk";
--> statement-breakpoint
ALTER INDEX "competition_repost_images_r2_key_unique_idx" RENAME TO "competition_images_r2_key_unique_idx";
--> statement-breakpoint
ALTER INDEX "competition_repost_images_competition_id_position_idx" RENAME TO "competition_images_competition_id_position_idx";
--> statement-breakpoint
ALTER TRIGGER "competition_repost_images_requires_repost" ON "competition_images" RENAME TO "competition_images_requires_repost";
--> statement-breakpoint
ALTER TABLE "repost_contacts" RENAME TO "competition_contacts";
--> statement-breakpoint
ALTER TABLE "competition_contacts" RENAME CONSTRAINT "repost_contacts_pkey" TO "competition_contacts_pkey";
--> statement-breakpoint
ALTER TABLE "competition_contacts" RENAME CONSTRAINT "repost_contacts_competition_id_competitions_id_fk" TO "competition_contacts_competition_id_competitions_id_fk";
--> statement-breakpoint
ALTER INDEX "repost_contacts_competition_id_idx" RENAME TO "competition_contacts_competition_id_idx";
--> statement-breakpoint
ALTER TRIGGER "repost_contacts_requires_repost" ON "competition_contacts" RENAME TO "competition_contacts_requires_repost";
--> statement-breakpoint
ALTER TABLE "repost_takedown_requests" RENAME CONSTRAINT "repost_takedown_requests_contact_id_repost_contacts_id_fk" TO "repost_takedown_requests_contact_id_competition_contacts_id_fk";
--> statement-breakpoint
CREATE VIEW "competition_repost_images" AS SELECT * FROM "competition_images";
--> statement-breakpoint
CREATE VIEW "repost_contacts" AS SELECT * FROM "competition_contacts";
