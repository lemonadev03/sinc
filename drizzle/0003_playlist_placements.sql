CREATE TABLE "playlist_placements" (
	"provider_playlist_id" text NOT NULL,
	"canonical_track_id" text NOT NULL,
	"provider_track_id" text,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playlist_placements_provider_playlist_id_canonical_track_id_pk" PRIMARY KEY("provider_playlist_id","canonical_track_id")
);
--> statement-breakpoint
ALTER TABLE "playlist_placements" ADD CONSTRAINT "playlist_placements_provider_playlist_id_provider_playlists_id_fk" FOREIGN KEY ("provider_playlist_id") REFERENCES "public"."provider_playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playlist_placements" ADD CONSTRAINT "playlist_placements_canonical_track_id_canonical_tracks_id_fk" FOREIGN KEY ("canonical_track_id") REFERENCES "public"."canonical_tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "playlist_placements_track_idx" ON "playlist_placements" USING btree ("canonical_track_id");--> statement-breakpoint
CREATE UNIQUE INDEX "playlist_placements_provider_track_idx" ON "playlist_placements" USING btree ("provider_playlist_id","provider_track_id");--> statement-breakpoint
-- Playlists synced before this table existed: a mapping means the song was seen
-- in that playlist or sent to it, so it must not be sent again.
INSERT INTO "playlist_placements" ("provider_playlist_id", "canonical_track_id", "status")
SELECT DISTINCT l."provider_playlist_id", m."canonical_track_id", 'placed'
FROM "playlist_links" l
JOIN "provider_playlists" p ON p."id" = l."provider_playlist_id"
JOIN "canonical_playlist_tracks" m ON m."canonical_playlist_id" = l."canonical_playlist_id"
JOIN "track_mappings" t ON t."canonical_track_id" = m."canonical_track_id" AND t."provider" = p."provider"
ON CONFLICT DO NOTHING;
