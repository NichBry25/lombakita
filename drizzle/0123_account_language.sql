CREATE TYPE "public"."app_language" AS ENUM('id', 'en');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "language" "app_language";