# AGENTS.md

Project-specific guidance for AI coding agents.

## How sinc runs

README.md has the sync rules, the three Railway services and how to restart them. Before changing anything:

- The repo is public: no secrets, personal data or playlist contents in commits, PRs or issues.
- Sync only adds songs. Never make it delete or reorder songs.
- `ENCRYPTION_KEY` must not change: saved Spotify and Apple Music sign-ins can't be read without it.
- `main` deploys to the website and `sinc-cron` automatically. Run `pnpm typecheck`, `pnpm test` and
  `pnpm build` first, one after the other (a build rewrites the types that typecheck reads).
- Before merging a migration, take a fresh `pg_dump` and run the migration on a restored copy.
- The website sleeps when idle. A timer, open database connection or telemetry call that keeps it awake costs
  money. `railway ssh` into it only works after opening a page.
- Copies of the database and one-off scripts go in the gitignored `.drive/`.

## The design's shared parts

Use these before anything else; Astryx components fill the gaps. Props are documented in each file.

- `theme/sinc.ts`: colors, type sizes and component looks. After a change run
  `npx astryx theme build theme/sinc.ts` and commit the generated files.
- `components/sinc/Frames.tsx`: `AppFrame` (signed in; every page in `app/(app)` gets it from the layout),
  `SignedOutFrame`, `ConnectFrame`. Desktop starts at `lg`.
- `PageHeader`, `Tabs`, `SectionHeading`, `Rows` with `Row` and `TwoLines`: the parts of a page, top to bottom.
- `Button`: `phone-full` in headers, messages and dialogs. `SubmitButton` in forms. `TextLink` and `TextButton`
  for underlined actions.
- `Message`: `attention` needs an action, `error` is a failure, `info` is good to know.
- `EmptyState` fills an empty page, `EmptySection` an empty tab or list.
- `Dialog`, `Menu` (the More button) and `Field` (a labeled field with its error).
- `SyncRing` shows a playlist's picture inside its status line, `Cover` the picture alone. Both take `picture` and
  `cover`: the glass artwork stands in without a picture, numbered by `coverNumber`.
- `Placeholder` in the content's shape on loading screens, with one `LoadingLabel`.
- `PinnedBar`: a button above the phone tab bar. `Fade`: content ending behind any other pinned bar.
- `playlist/`: the parts of the playlist page. `SongRows` also lists the songs of a shared playlist.
- `RefreshWhileSyncing`: render it while a playlist on the page has the status `syncing`.
- `Unavailable`: a page that isn't there. `UnavailableMessage` is the same inside `AppFrame`.
- `lib/playlists/`: `data.ts` loads playlists and the feed, `status.ts` gives the status, `failure.ts` turns
  `error_summary` into sentences. Never show `error_summary` itself. `detail.ts` loads one playlist's songs and
  syncs, `message.ts` writes the message on its page.
- `ConnectButton` signs in to a service and comes back to the screen it's on. That screen shows
  `connectFailure(searchParams.error)` from `lib/connect.ts` when it didn't work.
- `lib/time.ts` with `getTimeZone()`: every time and date, in the visitor's time zone.

## Open items

- Anyone can sign up. Limiting it to invited people is a product decision.
- Scheduled database backups need Railway's Pro plan.
- Spotify sign-ins expire and need reconnecting in Settings; `GET /api/health` reports it once it happens.
- A playlist owned by someone else can't receive songs until its owner makes it collaborative. Then reconnect
  Spotify and refresh the playlists.
- Spotify's request allowance isn't published. If it pauses sinc again although unchanged playlists are skipped, the
  next step is a longer schedule (30 minutes instead of 10).
- The owner of the playlist cleaned up on 2026-12-31 still has its old Apple Music copy to delete, and 5 songs in the new
  copy are on compilations. Only that owner's Music app can remove them.
- Correcting songs in an Apple Music playlist: Apple's API only adds, but the Music app on the owner's Mac also removes.
  Pause sync for the playlist, add the right versions, check them, then remove the old entries there. The scripts are in
  `.drive/originals-2027-01-01/` (`swap.tpl.mts`, `remove.py`). Music doesn't answer scripts until macOS allows it.
- When the original on Apple Music differs in length by more than 2.5 seconds, sinc still adds the compilation's version.
  Accepting a larger difference could add repeats.
- The Apple Music version chosen for a song is saved and reused. The 5 songs on compilations in the playlist cleaned up
  on 2026-12-31 are the only ones left from before PRs 13 and 14, and would go into other playlists that way.
- A song sent without a reply is listed as not added when it isn't in the playlist an hour later. If Apple Music returns
  it under another ID and another title, it's listed although it arrived.
- The album a song was added from isn't saved. If the lookup fails and the next scheduled run skips the unchanged
  playlist, sinc no longer knows that album and picks the artist's earliest release.
- An edition with its own subtitle, such as "Album (Deluxe) - Subtitle", isn't recognized as an edition of "Album". It
  ranks as another release by the artist.
- `sync-check` failed as expected on 2026-12-31 (19:55 UTC), but no email about it is in Lesmon's work inbox. Check
  which address GitHub notifies.
- `sync_runs` is never trimmed. It was 24 MB at the end of 2026.
- A playlist that lost its copy can't be linked to an existing one: after a create that the service never
  confirmed, or after disconnecting and reconnecting a service. The first stays without a copy, and the second
  offers Create copy, which makes a second playlist. It needs a way to select the existing playlist; never match
  by name.
- A playlist's page loads every tab again on each refresh while it syncs (about 0.1 s for 1,250 songs). Refreshing
  the list of playlists and importing a shared playlist write row by row. Fine at today's sizes.
- A playlist's picture comes from Spotify and is refreshed on each sync. A paused playlist keeps the last address; if
  Spotify withdraws it, sinc's art shows until the playlist is resumed or the list is refreshed.
- At 360 wide with text at 200%, the labels in the phone tab bar run together and off the screen.
- A page that crashes shows the framework's own error text. `app/` has no error page yet.
- postgres 4 and Astryx 0.7 are major upgrades, not started.

<!-- ASTRYX:START -->
Astryx v0.5.2 · 163 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP — `app/layout.tsx` loads `app/globals.css`, which imports the Astryx base styles:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — discover, don't guess. Before writing UI:
1. `astryx build "<idea>"` — START HERE: returns a kit (closest [page] + [block]s + [component]s). No args = full playbook.
2. `astryx template <name> [--skeleton]` — scaffold the [page]/[block]s it named, or study their layout. Templates are reference code.
3. `astryx component <Name>` — props + examples for every component you use.

RULES:
- No <div> — components do all layout/spacing, page frame included.
- Frame first: read `astryx docs layout` before writing any page or screen — page frame, region widths, breakpoint behavior.
- Dense data = rows (Table, List/Item), never Card-wrapped list items; Card is for standalone widgets. Status = StatusDot/Token; Badge = counts only.
- Custom styling: component props first; else Tailwind utilities backed by tokens (bg-surface, text-primary, rounded-lg) via tailwind-theme.css. No raw hex/px.
- Tokens for every value (`astryx docs tokens`). Brand/accent belongs in the theme (`astryx theme list` / `theme add <slug>`, or `astryx theme template` for a custom one) — never override --color-* in :root.
- SELF-CHECK before you finish: re-read the file and replace any style={{…}}, raw <div>/<span> layout, imported .css/@apply, or hardcoded/arbitrary value (e.g. bg-[#fff], p-[13px]) with the component or a token-backed utility. If unsure a component/prop exists, run `astryx component <Name>` / `astryx search "<thing>"`; don't hand-roll CSS.

MORE CLI:
  search "<query>"   find any component / hook / doc / template / block
  component --list   163 components by category
  template --list    page + block recipes
  docs <topic>       browser-support, cli-integrations, color, elevation, getting-started, icons, illustrations, internationalization, layout, migration, motion, principles, shape, spacing, styling-libraries, styling, theme, tokens, typography, working-with-ai
  swizzle <Name>     eject component source for deep customization
  upgrade --apply    run after any @astryxdesign/core bump
<!-- ASTRYX:END -->
