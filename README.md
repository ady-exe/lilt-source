# Lilt — source

**Lilt** shows the Spotify lyric you are hearing right now on your Discord status:
the song and artist (`Blinding Lights — The Weeknd`) plus the current synced lyric
line (`I've been on my own for long enough`).

This is the private source repository. The public release repository
([`ady-exe/lilt`](https://github.com/ady-exe/lilt)) holds only the README, licence,
screenshots and release downloads.

The end-user walkthrough lives in [`guide.md`](guide.md) (a copy is published in
the public repository as its setup guide).

![The Lilt dashboard](docs/dashboard.png)

## Quick start

Requirements: **Node.js 24 or newer** (the source runs directly as TypeScript using
Node's built-in type stripping) and npm. For packaging you also need Windows,
PowerShell and an installed Chromium-based browser to rasterise the app icon.

```powershell
npm install        # dev tooling only; Lilt itself has zero runtime dependencies
npm start          # build once, then run build/lilt.cjs
npm run dev        # build once and run; re-run after changing src/ to pick up edits
```

Then open <http://127.0.0.1:43820> (opened automatically unless `--no-open` or
`LILT_NO_OPEN=1` is set). Enter a Discord Application ID and a Spotify Client ID
in the dashboard, press **Connect Spotify**, and play a song.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `LILT_PORT` | `43820` | Dashboard port. The Spotify redirect URI follows it: `http://127.0.0.1:<port>/callback`. |
| `LILT_DATA_DIR` | `%APPDATA%\Lilt` | Where `config.json`, `secrets.json` and `lilt.log` live. |
| `LILT_NO_OPEN` | unset | Set to `1` to stop Lilt opening the browser on launch. |
| `CHROME_PATH` | auto-detected | Browser used by `scripts/icon.mjs`. |

`Lilt.exe --no-open` does the same as `LILT_NO_OPEN=1`.

## Checks

```powershell
npm run typecheck  # tsc --noEmit (strict, erasableSyntaxOnly, verbatimModuleSyntax)
npm test           # 84 tests in 10 files, no network or real Discord needed
npm run check      # both
npm run package    # builds dist/Lilt.exe (+ SHA256SUMS.txt, LICENSE.txt)
```

Tests use Node's built-in runner and real timers, fake `fetch` functions, temporary
data folders and local named pipes that imitate Discord's IPC. Nothing touches a
real Spotify account or a running Discord client.

## Releasing

1. Bump `version` in `package.json` (the logo/README version come from it; the
   bundle injects it as `__APP_VERSION__`).
2. `npm run check`, then `npm run package`. `scripts/package.mjs`:
   bundles and minifies with esbuild, builds `build/icon.ico` from
   `assets/icon.svg`, creates a Node single-executable blob, copies `node.exe`
   and stamps version info/icon with `rcedit`, injects the blob with `postject`,
   then writes `dist/SHA256SUMS.txt` and `dist/LICENSE.txt`.
   Use `--skip-icon` to skip the browser/icon step.
3. Commit and tag the source repo, e.g. `git tag v1.0.0`.
4. Update the public repository's README if needed, then create the GitHub
   release `v1.0.0` there and upload `dist/Lilt.exe`, `dist/SHA256SUMS.txt` and
   `dist/LICENSE.txt`.

The packaged `dist/Lilt.exe` is a full Node 24 runtime plus the minified bundle
(~90 MB, mostly Node). It needs no install and no Node on the target machine.

## How it works

```
 Spotify Web API        LRCLIB                 Discord desktop app
 (OAuth PKCE +          (lyrics search,        (local named pipe,
  currently-playing)     synced LRC)            Rich Presence IPC)
        |                     |                        ^
        v                     v                        |
   SpotifyPlayer  --->  LyricsService  --->  LiltApp  ---> PresencePublisher ---> DiscordIpc
   (poll + position     (cache, retries)   (state,        (dedupe, 5-per-20s      (handshake,
    extrapolation)                          tick, API)     latest-wins queue)      frames, reconnect)
                                               ^
                                               |
                                        DashboardServer
                                    127.0.0.1:43820 (HTML/JS/CSS + JSON API)
```

1. **Spotify auth** (`src/spotify/auth.ts`) — OAuth 2.0 Authorization Code with
   PKCE (S256), so no client secret is stored. Scopes:
   `user-read-currently-playing user-read-playback-state`. The refresh token lives
   in `secrets.json`; access tokens refresh themselves shortly before expiry, and
   concurrent refreshes share one request. A rejected refresh signs the user out
   with a clear "session expired" message.
2. **Playback** (`src/spotify/player.ts`) — polls
   `/v1/me/player/currently-playing?additional_types=track,episode` every 2 s.
   It refreshes the token once on a 401, waits 3 s on other errors, and honours
   `Retry-After` on a 429. Each sample is a snapshot
   `{ track, isPlaying, progressMs, measuredAt }`; the live position between
   polls is extrapolated with `performance.now()`. Ads, private sessions and
   silence come back as `{ kind: 'ad' | 'nothing' }` and clear the activity.
3. **Lyrics** (`src/lyrics/`) — `lrclib.ts` asks LRCLIB's exact `/get` endpoint
   first, then `/search` with cleaned title and primary artist, then one broad
   free-text search. Candidates must be within 10 s of Spotify's track length;
   artist and title matches break ties. `lrc.ts` parses LRC timestamps
   (including multiple stamps per line, `[offset]`, and strips enhanced word
   tags); empty lines are breaks. `service.ts` caches by track key (LRU, 100
   tracks), shares in-flight lookups and does not cache errors, so the app can
   retry after 20 s.
4. **Choosing the line** (`src/nowPlaying.ts`) — `findActiveLine` picks the last
   line at or before `position − lyricDelayMs`. Positive delay shows lyrics
   later, negative earlier (±5 s in the UI). Before the first line, on breaks,
   and after the last line the "instrumental text" (default `♪ ♪`) is shown.
   While lyrics for a brand-new track are loading, the previous activity is
   held for up to 1.5 s; after that a placeholder appears.
5. **Discord** (`src/presence/`) — `discord.ts` is a small client for Discord's
   local IPC pipe (`\\.\pipe\discord-ipc-N`, frames are
   `<op:u32le><len:u32le><json>`): handshake, READY, `SET_ACTIVITY`, ping/pong,
   and automatic reconnection. `activity.ts` builds the activity payload:
   application `type: 2`, `status_display_type: 2`, `details` =
   `Title — Artist`, `state` = the lyric line (padded to Discord's 2-character
   minimum, truncated to 128 code points), artwork as `assets.large_image` +
   hover text, optional `details_url`/`large_url`, optional
   `Listen on Spotify` button, and `timestamps` only while playing with a known
   length. `publisher.ts` enforces Discord's limit of **5 updates per 20.1 s**:
   when the window is full it schedules one wake-up and sends whatever line is
   current *then* — passed lines are skipped, never queued. Updates are deduped
   by a signature; a start-time drift of more than 1 s (a seek) is resent.
6. **Local server** (`src/server/server.ts`) — serves the dashboard and a JSON
   API on `127.0.0.1` only. Requests with a foreign `Host` header are rejected
   (DNS-rebinding guard), cross-origin `Origin` headers are refused, POST bodies
   are limited to 32 KB and must be JSON, and the page is served with a strict
   Content-Security-Policy. The dashboard polls `/api/state` every 400 ms and
   pauses while the tab is hidden.

### Data folder

| File | Contents |
| --- | --- |
| `config.json` | Client IDs and preferences. Safe to edit or delete while Lilt is stopped. |
| `secrets.json` | Spotify access/refresh tokens (written with user-only permissions where the OS supports it). |
| `lilt.log` | Rotates to `lilt.log.old` past 512 KB. |

### Dashboard API

| Route | Purpose |
| --- | --- |
| `GET /` | Dashboard page. |
| `GET /api/state` | Full dashboard state (never includes tokens). |
| `POST /api/config` | Validate and apply a partial settings patch; reconnect Spotify/Discord when their IDs change. |
| `GET /api/spotify/login` | Begin PKCE login (redirects to Spotify; single-use, 10-minute state). |
| `GET /callback` | OAuth redirect target; exchanges the code and starts polling. |
| `POST /api/spotify/logout` | Forget tokens and stop polling. |
| `POST /api/presence/test` | Show a "listening to Lilt" test activity for 8 s. |
| `POST /api/discord/reconnect` | Drop and re-open the Discord pipe. |

## Source map

| Path | What it does |
| --- | --- |
| `src/main.ts` | Entry point: data folder, logger, bundles the UI files as text, starts `LiltApp`, opens the browser, handles "already running" and shutdown. |
| `src/app.ts` | `LiltApp`: wires everything together, owns dashboard state, the 100 ms presence tick, lyric loading/hold/retry rules, and the backend methods. |
| `src/types.ts` | Shared types: `Track`, `PlaybackSnapshot`, `PlayerUpdate`, `SpotifyStatus`, `DiscordStatus`. |
| `src/config.ts` | Defaults, `normalizeConfig`, `validateConfigPatch`, display strings. |
| `src/store.ts` | Atomic JSON reads/writes for config, tokens and the log path; platform data folders. |
| `src/log.ts` | Console + rotating file logger (`silentLog` for tests). |
| `src/nowPlaying.ts` | Position clamping and converting `CurrentLyrics` into what the user sees. |
| `src/track.ts` | Stable track key (`kind:id:durationMs` or `local:…`). |
| `src/spotify/auth.ts` | PKCE helpers, token exchange/refresh, `SpotifyAuth` session and pending-login handling. |
| `src/spotify/player.ts` | `SpotifyPlayer` poller, `parseCurrentlyPlaying`, 401 retry/backoff. |
| `src/lyrics/lrc.ts` | LRC parser and `findActiveLine` binary search. |
| `src/lyrics/lrclib.ts` | LRCLIB client, title/artist cleaning, candidate scoring, friendly errors, one retry on 5xx. |
| `src/lyrics/service.ts` | LRU lyric cache, in-flight dedupe, result classification. |
| `src/presence/activity.ts` | Builds Discord activity payloads and signatures. |
| `src/presence/publisher.ts` | Rate-limited, deduping, latest-wins activity publisher. |
| `src/presence/discord.ts` | Discord IPC client: framing, pipe discovery, handshake, reconnect. |
| `src/server/server.ts` | HTTP server, routing, validation, security headers, `DashboardServer`. |
| `src/open.ts` | Best-effort browser opener. |
| `src/errors.ts` | `UserError` for messages safe to show in the dashboard. |
| `src/version.ts` | `APP_VERSION` (`__APP_VERSION__` at bundle time, `dev` in tests). |
| `src/ui/dashboard.*` | Dashboard HTML/CSS/JS; `assets.d.ts` declares the text imports. |
| `assets/icon.svg` | App icon / logo source. |
| `scripts/build.mjs` | esbuild bundle with HTML/CSS/JS/SVG loaded as text. |
| `scripts/icon.mjs` | Renders the SVG to PNG with headless Chromium, downscales with `System.Drawing`, writes `build/icon.ico`. |
| `scripts/package.mjs` | Produces `dist/Lilt.exe` and checksums. |
| `test/*.test.ts` | Unit + integration tests (`app.test.ts` drives the full flow through HTTP). |
| `docs/` | Screenshots used by the public README. |

## Design notes

- **TypeScript that runs directly.** No build step is needed for development:
  Node 24 strips types natively, so the code sticks to erasable syntax (no enums,
  no parameter properties, explicit `.ts` imports, `import type` for types).
- **Zero runtime dependencies.** Everything (HTTP server, OAuth, LRC parsing,
  Discord IPC, logging) uses Node built-ins. Dev dependencies are only the
  bundler, packager, type definitions and `typescript`.
- **Assets as text.** `src/main.ts` imports the HTML, CSS, dashboard script and
  logo as strings (esbuild `text` loader). `server.ts` just serves the
  `DashboardAssets` it is given, which keeps it testable under plain Node and
  lets everything live inside the single executable.
- **Rate limits are a feature, not an error path.** Discord only accepts five
  activity updates per 20 seconds. The publisher bounds itself to that window
  and always sends the line that is current when a slot opens.
- **No secrets in the browser.** The dashboard receives status booleans and
  errors, never tokens or client secrets. State-changing routes are same-origin
  POSTs only.

## Configuration needed from the user

1. **Discord** — <https://discord.com/developers/applications> → New Application
   → copy the **Application ID**. No bot, no token. The application's name is
   what appears as "Listening to …". The Discord **desktop** app must be running.
2. **Spotify** — <https://developer.spotify.com/dashboard> → Create app → add
   the redirect URI exactly as shown in Lilt
   (`http://127.0.0.1:43820/callback` unless `LILT_PORT` is changed) → copy the
   **Client ID**. Then **Connect Spotify** in the dashboard. A free Spotify
   account works with the Web API.

## About

Lilt was inspired by the idea behind
[Statusify](https://github.com/KurepaBoss/Statusify), but it is an independent
project: its own design, code and feature set.

## License

Proprietary freeware. Copyright (c) 2026 ady. All rights reserved. See
[`LICENSE`](LICENSE). The public repository contains no source code.
