# sinc

Spotify ⇄ Apple Music playlist synchronization with an internal **canonical playlist** as the
source of truth. Built for [STA-2151](https://linear.app/bscale-labs/issue/STA-2151).

A user creates an account, connects both providers on Connect accounts (`/connect`), and picks which
playlists to sync on Add playlist (`/onboarding`; opt-in — indexing is not mirroring). Every sync group
maps to a `CanonicalPlaylist` in our DB that owns logical track
membership and insertion order; external Spotify/Apple playlists are mirrors linked through
`PlaylistLink` records. Sync is **additive-only two-way**: a track added on either service appears
on the other within the next 10-minute run. Deletes and reorders never propagate in v1.

## Stack

- Next.js 16 App Router + TypeScript, Tailwind CSS v4
- Postgres + Drizzle ORM (migrations auto-applied on boot, advisory-locked)
- Zero-dependency session auth (scrypt password hashing, hashed session tokens in httpOnly cookies)
- AES-256-GCM encryption for all provider tokens at rest
- Vitest for the sync engine + auth boundary tests (runs against a real Postgres; see `TEST_DATABASE_URL`)

## Getting started

Use Node.js 24.24.0 and pnpm 12.31.0.

```bash
pnpm install
cp .env.example .env   # point DATABASE_URL at any Postgres; fill provider creds as you get them
pnpm dev
```

Migrations apply automatically on first DB access (advisory-locked, safe for concurrent boots).
Without provider credentials the app still runs — Connect returns to the page it was
selected on, which says that the service isn't available at the moment.

Running tests: point `TEST_DATABASE_URL` at a scratch Postgres (tests create + migrate isolated
databases per case):

```bash
docker run -d --name sinc-test-pg --tmpfs /var/lib/postgresql -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=test -p 54331:5432 postgres:18-alpine
pnpm test
```

### Spotify setup

1. Create an app at <https://developer.spotify.com/dashboard>.
2. Add redirect URI `{APP_URL}/api/auth/spotify/callback`.
3. Set `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`.

Uses the Authorization Code flow with the minimal playlist scopes
(`playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public`), automatic token refresh,
and the **current** Web API playlist item routes (`GET /playlists/{id}/items`,
`POST /playlists/{id}/items` — the post-February-2026 routes).

### Apple Music setup

1. Create a MusicKit key at <https://developer.apple.com> (Apple Developer Program required).
2. Set `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (the `.p8` PEM contents).
3. Users connect via MusicKit on the Web, from Connect accounts (`/connect`) or Settings, Connections
   (`/settings/connections`): the client fetches a developer
   token from `/api/apple/developer-token`, runs `authorize()`, and POSTs the resulting **Music User
   Token** to `/api/apple/connect`, which validates it against `/v1/me/storefront` and stores it
   encrypted with the user's storefront. The MUT is long-lived, so background sync runs without the
   browser being open.

## How sync works

`lib/sync/engine.ts` — for each canonical playlist, guarded by an atomic claim (no overlapping
runs, stale takeover after 15 min):

1. Fetch current items for every linked provider playlist. A scheduled run first asks Spotify for the
   playlist's version (`snapshot_id`) and skips the full read when it is the one last read, for up to 6 hours.
   It still reads the playlist before sending a song to it. "Sync now" always reads. Apple Music has no version
   to ask for, so it is always read.
2. Ingest external tracks missing from the canonical playlist (dedupe by ISRC, else normalized
   title + primary artist; first-seen order preserved). Local Spotify files and non-catalog tracks
   are recorded as unmatched instead of guessed.
3. For each linked playlist, compute missing canonical tracks (membership checked both by mapped
   provider ID and by identity key, so provider-side ID differences don't duplicate tracks).
4. Resolve missing tracks using existing `TrackMapping` → ISRC → provider catalog ISRC lookup
   (Apple `filter[isrc]`) → normalized metadata + duration + explicitness scoring. One recording is often
   sold on dozens of albums, so sinc selects the album the song was added from (or another
   edition of it), then the artist's own releases before their best-ofs, then the earliest, and uses a
   "Various Artists" compilation only when nothing else has the song. Low-confidence matches become visible `UnmatchedTrack` rows with retry, in the playlist's Not found tab, never silent
   wrong adds.
5. Append in batches, never repeating a failed add in the same run (the provider may have applied it);
   record a `SyncRun` with counts and error summary. A provider failure marks
   the run `partial` and never aborts other playlists or users.

Safeguards against adding a song twice:

- `playlist_placements` records every song seen in, or sent to, each provider playlist. A song with a
  record is never sent again because a read left it out. So a song removed on one service stays
  removed there; it is not deleted from the other.
- Songs are reserved in that table before they are sent. If the service turned the request away, they are
  free to go in the next run. If the result is unknown (a timeout or server error), they stay reserved and
  are never sent again on their own; the next reads record the ones that arrived.
- Two people who sync the same collaborative playlist share one check, so only one of them adds a song.
- A read whose length differs from the total the provider reports is rejected.
- A song counts as present by provider ID, ISRC, or equal title, artist and length, so a read that
  leaves out catalog details doesn't make songs look new.

The every-10-minute job is `scripts/cron.mts` (`pnpm worker`): one sync of every enabled playlist, then
exit, with an 8-minute limit. `POST /api/cron/sync` with `Bearer ${CRON_SECRET}` runs the same sync by hand.

When Spotify or Apple Music asks sinc to slow down, `provider_limits` holds the time it may ask again, and
both the website and the scheduled job wait for it. A scheduled run that only had to wait finishes normally, so
a run marked Crashed in Railway means something else failed. Spotify also has a total request allowance (`QUOTA_EXCEEDED`)
that it doesn't publish. On 2026-12-31 it paused sinc for over 10 hours, when every run still read every playlist in full.

## Spotify AI-policy compliance

No Spotify content (playlist names, track metadata, artwork, API responses) is ever sent to an LLM,
embedding model, or training pipeline. Add playlist is deterministic UI rendered from our own
inventory tables; selections resolve in application code only.

## Security

- Provider tokens + Apple MUT encrypted at rest (`ENCRYPTION_KEY`), never logged (log payloads are
  identifiers only; error summaries redact bearer tokens).
- All queries user-scoped; ownership verified before writes (see `tests/ownership.test.ts`).
- Log-ins are limited per visitor address (10 tries per account and 50 in total every 15 minutes), kept in
  memory because the website runs as one process.
- OAuth `state` cookie validation, tied to the signed-in user; cron Bearer auth; httpOnly SameSite=Lax sessions.
- Disconnect (Settings, Connections) removes credentials and pauses affected syncs; Delete account
  (Settings, Account at `/settings/account`) cascades away everything (tokens, inventory, canonical data,
  history).

## Scripts

```bash
pnpm dev         # dev server
pnpm build       # production build
pnpm test        # vitest suite
pnpm typecheck   # tsc --noEmit
pnpm db:generate # regenerate migrations after schema changes
```

## Deployment notes

- **Railway** runs three services from this repo's `main`: the web app, `sinc-cron`, and Postgres.
  Settings live on the services, not in a config file.
  - Web: Serverless on, so it sleeps when nobody visits. `NEXT_TELEMETRY_DISABLED=1`, and idle database
    connections close after 20 seconds, because either one would keep it awake.
  - `sinc-cron`: start command `pnpm worker`, cron schedule `*/10 * * * *`, restart policy Never.
  - To restart after a stop: Postgres first, then the web app, then `sinc-cron`.
  - Postgres has no scheduled backups: Railway only offers them on the Pro plan. Take a `pg_dump` before a
    migration.
- `GET /api/health` answers 200 while syncing works, and 503 when no playlist has finished a sync in the last
  hour, a synced playlist needs its Spotify or Apple Music sign-in renewed, or a service has paused sinc for hours
  (`"sync":"paused"`, reported for 13 hours after the pause ends so the twice-a-day check can't miss it).
- Set `CRON_SECRET` in production; the cron endpoint refuses to run without it.
- Verify Apple Media User Token retention against current MusicKit behavior before launch — if
  Apple changes MUT reusability, surface it as a blocker rather than shipping silent failures.
