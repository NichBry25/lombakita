ALTER TABLE "competition_reviews" ADD COLUMN "rating_halves" integer;
--> statement-breakpoint
UPDATE "competition_reviews" SET "rating_halves" = "rating" * 2;
--> statement-breakpoint
ALTER TABLE "competition_reviews" ALTER COLUMN "rating_halves" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "competition_reviews" ADD CONSTRAINT "competition_reviews_rating_halves_range_chk" CHECK ("competition_reviews"."rating_halves" >= 1 AND "competition_reviews"."rating_halves" <= 10);
--> statement-breakpoint
ALTER TABLE "competition_reviews" ALTER COLUMN "rating" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "competition_reviews" DROP CONSTRAINT "competition_reviews_rating_range_chk";
--> statement-breakpoint
-- Code that writes only rating still stores a rating_halves of twice its value. Naming rating in
-- UPDATE OF makes Postgres refuse ALTER COLUMN TYPE on it while the trigger exists.
CREATE OR REPLACE FUNCTION "competition_reviews_rating_halves_from_rating"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."rating" IS NOT NULL THEN
    NEW."rating_halves" := NEW."rating" * 2;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_reviews_rating_halves_from_rating"
  BEFORE INSERT OR UPDATE OF "rating" ON "competition_reviews"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_reviews_rating_halves_from_rating"();
--> statement-breakpoint
CREATE TABLE "competition_review_upvotes" (
	"review_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_review_upvotes_review_id_user_id_pk" PRIMARY KEY("review_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "competition_review_upvotes" ADD CONSTRAINT "competition_review_upvotes_review_id_competition_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."competition_reviews"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "competition_review_upvotes" ADD CONSTRAINT "competition_review_upvotes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "competition_review_upvotes_user_id_idx" ON "competition_review_upvotes" USING btree ("user_id");
