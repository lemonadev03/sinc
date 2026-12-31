ALTER TABLE "playlist_links" ADD COLUMN "read_revision" text;--> statement-breakpoint
ALTER TABLE "playlist_links" ADD COLUMN "read_at" timestamp with time zone;