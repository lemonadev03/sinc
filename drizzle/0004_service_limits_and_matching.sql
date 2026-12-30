CREATE TABLE "provider_limits" (
	"provider" text PRIMARY KEY NOT NULL,
	"retry_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "canonical_tracks" ADD COLUMN "explicit" boolean;--> statement-breakpoint
CREATE UNIQUE INDEX "playlist_links_provider_idx" ON "playlist_links" USING btree ("provider_playlist_id");