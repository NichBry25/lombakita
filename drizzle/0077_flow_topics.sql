CREATE TYPE "public"."competition_topic" AS ENUM('hackathon', 'scientific_writing', 'essay', 'debate', 'olympiad', 'business', 'engineering', 'finance', 'law', 'design', 'data_science', 'programming', 'marketing', 'digital_art', 'infographics', 'performing_arts', 'esports', 'quiz', 'product_management', 'entrepreneurship', 'research', 'photography', 'film', 'presentation', 'other');--> statement-breakpoint
CREATE TABLE "competition_topics" (
	"competition_id" text NOT NULL,
	"topic" "competition_topic" NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "competition_topics_competition_id_topic_pk" PRIMARY KEY("competition_id","topic"),
	CONSTRAINT "competition_topics_position_chk" CHECK ("competition_topics"."position" BETWEEN 0 AND 4)
);
--> statement-breakpoint
ALTER TABLE "competition_topics" ADD CONSTRAINT "competition_topics_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_topics_competition_id_position_idx" ON "competition_topics" USING btree ("competition_id","position");--> statement-breakpoint
CREATE INDEX "competition_topics_topic_idx" ON "competition_topics" USING btree ("topic");