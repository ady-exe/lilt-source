# Lilt — source

**Lilt** shows the Spotify lyric you are hearing right now on your Discord status:
the song and artist (`Blinding Lights — The Weeknd`) plus the current synced lyric
line. The lyric and the song each keep their own card line, so the two never swap
places. Lyrics are sent whole up to Discord's 128-character field limit — Lilt
never pre-clips them to an assumed card width; Discord decides how much fits on
screen — and fast lyrics can appear as a compact group of lines within the same
limit. Every activity also carries a **View in GitHub** button that opens the
public Lilt page, and instrumental text always stays on its own line rather than
joining a lyric.

Version **2.1.0** is a visual polish pass over the desktop app, with no logic
changes. The window now asks Windows DWM for a dark title bar tinted to match
the dashboard instead of the default white one. The tab bar has icons and a
gradient pill that slides smoothly between tabs, and stays pinned to the top
with a glass background while a page scrolls. Customize gains a **Good to
know** card under Connections and keeps that left column in view beside the
long Preferences form. Panels, cards, inputs and buttons were tightened;
the seven-day chart uses slim rounded gradient bars; the scrollbars and text
selection are dark-themed; the sticky tab bar, hover states and tab transitions
are smoother.

Version **2.0.0** turns Lilt into a native Windows desktop app. The download is
still one `Lilt.exe`, but double-clicking it now opens a **Lilt window and tray
icon** instead of a command prompt: the dashboard, Connections, Preferences,
Statistics and Logs live in an embedded Microsoft Edge WebView2 window with
Lilt's own icon and taskbar entry. Closing the window hides Lilt to the system
tray. The tray menu can reopen it, pause/resume Discord presence, reconnect
Discord, open the dashboard in a browser, toggle Start with Windows, or quit.
Quit stops the hidden Node background service cleanly through `/api/app/quit`
(finishing statistics, Discord cleanup and the log); the helper never just
kills it unless it refuses to stop. Lilt requests **no administrator rights**:
the manifest is `asInvoker`, Start with Windows is a per-user `Run` entry and
the host runs as the signed-in user. The host, the Node backend and the
WebView2 SDK files are all embedded in the single exe; on first launch the
runtime files are extracted to `%LOCALAPPDATA%\Lilt\app\<version>` and reused.
WebView2 uses the Edge WebView2 Runtime already present on Windows 10/11; if it
is missing, Lilt falls back to opening the dashboard in the default browser
from the tray. The browser dashboard (`npm start`, `--browser` and the tray's
**Open in browser**) is kept as well.

Version **1.6.0** reorganises the dashboard into four tabs — **Now playing**,
**Customize**, **Statistics** and **Logs** — so nothing is crammed onto one
page. Customize puts Connections and Preferences side by side; Statistics
gives the local listening counts the full width; Logs pairs the live
Diagnostics checks and recent log lines with a separate Local data card for
paths and reset controls. Tabs switch with a click or the arrow/Home/End keys,
are kept in the URL hash (for example `#statistics`) so a reload stays put,
and fall back to Now playing.

Version **1.5.0** adds optional local **Listening statistics** and a live
**Diagnostics** card to the dashboard, plus **Clear statistics**, **Clear logs**
and **Reset everything** controls. Statistics live in `statistics.db` (SQLite
through Node's built-in `node:sqlite`, so there are still no runtime
dependencies) inside the user's data folder, so they survive restarts and
replacing `Lilt.exe`. Diagnostics show live checks for Spotify, lyrics,
Discord, the last status update and statistics, plus the newest log lines.
Nothing is uploaded, no account is needed, and recording can be switched off.

It keeps 1.4.4's separation of the two things the old status-text presets tied
together: **Activity card layout** (**Lyric first** or **Song first**) picks
which line sits on top of the Discord card, while **Member-list status text**
(**Song**, **Lyric** or **App name**) independently picks what Discord shows
after “Listening to…” in server and DM member lists (existing choices upgrade
to the same card they had before). Every combination is possible — for example
a song-first card with the lyric in member lists — and the dashboard preview
updates as soon as either choice changes.

It keeps 1.4.3's clickable buttons in the dashboard preview (opening the song's
Spotify page and the public Lilt page) along with the note that Discord only
shows activity buttons to **other people** viewing your profile, not on your
own. It keeps 1.4.2's standalone instrumental text and always-present **View in
GitHub** button, plus 1.4.1's full lyrics up to Discord's 128-character field
limit, no album hover text, and busy dashboard port handling: a second Lilt
opens the running dashboard, while another program on the port is reported with
`LILT_PORT` guidance. It keeps 1.4.0's live **Discord status** preview, links on
both card lines, fixed card lines, four-second update spacing, actual **Spotify
track pages** from the button and links, and artwork deferral. It still works
with a **free Spotify account**: no Spotify Premium, no Spotify Developer
application, no Client ID and no Spotify login. It reads the Spotify **desktop
app's** Windows media session on the same PC.

This is the private source repository. The public release repository
([`ady-exe/lilt`](https://github.com/ady-exe/lilt)) holds only the README, guide,
licence, screenshots and release downloads.

The end-user walkthrough lives in [`guide.md`](guide.md) (a copy is published in
the public repository as its setup guide).

![The Lilt dashboard](docs/dashboard.png)

## Quick start

Requirements: **Windows 10 or 11 (64-bit)** (playback uses the Windows media
session; the desktop host uses the .NET Framework 4.6.2+ runtime and WebView2
Runtime that come with Windows 10/11), **Node.js 24 or newer** for source
development (it runs directly as TypeScript using Node's built-in type
stripping) and npm. Packaging additionally needs the .NET Framework C# compiler
(`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), PowerShell, an
installed Chromium-based browser to rasterise the app icon, and internet access
the first time to fetch the pinned `Microsoft.Web.WebView2` SDK from NuGet
(cached in `build/webview2`).

```powershell
npm install        # dev tooling only; Lilt itself has zero runtime dependencies
npm start          # build once, then run the background service in browser/dev mode
npm run dev        # build once and run; re-run after changing src/ to pick up edits
npm run package    # builds the desktop app: dist/Lilt.exe
```

`npm start` runs the Node background service directly and opens the dashboard
in your default browser at <http://127.0.0.1:43820> (unless `--no-open` or
`LILT_NO_OPEN=1` is set). `npm run package` builds the real desktop experience:
one `dist/Lilt.exe` with the Lilt window, tray icon, embedded backend and no
console. Enter a **Discord Application ID** in the dashboard, keep the
**Discord desktop app** running, and play a song in the **Spotify desktop app**
on the same PC with any Spotify account (free is fine).

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `LILT_PORT` | `43820` | Dashboard port. The desktop launcher falls back to the next free port when 43820 is taken, unless `LILT_PORT` is set explicitly. |
| `LILT_DATA_DIR` | `%APPDATA%\Lilt` | Where `config.json`, `statistics.db`, `lilt.log`, `host.log` and `data-version.json` live. |
| `LILT_NO_OPEN` | unset | Set to `1` to stop dev mode opening a browser; the desktop launcher starts hidden in the tray instead. |
| `CHROME_PATH` | auto-detected | Browser used by `scripts/icon.mjs`. |

Desktop launcher flags for `Lilt.exe`: `--tray` (or `--no-open`) starts hidden in
the tray, `--browser` starts in the tray and opens the dashboard in your default
browser instead of the embedded window, and `--quit` asks a running Lilt to quit
cleanly. A second normal launch just brings the existing Lilt window to the
front (single instance).

## Checks

```powershell
npm run typecheck  # tsc --noEmit (strict, erasableSyntaxOnly, verbatimModuleSyntax)
npm test           # 177 tests in 18 files, no network or real Discord/Spotify needed
npm run check      # both
npm run package    # builds dist/Lilt.exe (+ SHA256SUMS.txt, LICENSE.txt, THIRD-PARTY-NOTICES.txt)
```

Tests use Node's built-in runner, fake or mocked timers, fake `fetch` functions,
fake playback sources and child processes, temporary data folders and local named
pipes that imitate Discord's IPC. Nothing touches a real Spotify account, a real
Windows media session or a running Discord client. The only live smoke test is
manual: run the built app while the Spotify desktop app plays and watch
`/api/state`.

## Releasing

1. Bump `version` in `package.json` (the bundle injects it as `__APP_VERSION__`).
2. `npm run check`, then `npm run package`. `scripts/package.mjs`:
   bundles and minifies with esbuild, builds `build/icon.ico` from
   `assets/icon.svg` (or reuses the existing one), fetches/verifies the pinned
   WebView2 SDK (`scripts/webview2.mjs`), builds `build/LiltBackend.exe` as a
   Node single-executable application (stamped with version info/icon, blob
   injected with `postject`), then compiles `src/desktop/*.cs` with the .NET
   Framework C# compiler into a `winexe` host with the backend and WebView2 DLLs
   embedded as resources, stamps the host with `rcedit`, and writes
   `dist/Lilt.exe`, `dist/SHA256SUMS.txt`, `dist/LICENSE.txt` and
   `dist/THIRD-PARTY-NOTICES.txt`. Use `--skip-icon` to skip the browser/icon
   step; both `--skip-icon` and a failed browser render reuse an existing
   `build/icon.ico` when there is one.
3. Update `README.md`, `guide.md` and `docs/` screenshots, then commit and tag the
   source repo, e.g. `git tag v2.1.0`.
4. Copy the public files to the release repository working copy
   (`..\lilt-public`), commit and push it, then create the GitHub
   release `v2.1.0` there and upload `dist/Lilt.exe`, `dist/SHA256SUMS.txt`,
   `dist/LICENSE.txt` and `dist/THIRD-PARTY-NOTICES.txt`.

The packaged `dist/Lilt.exe` is a small C# desktop host with an embedded Node 24
backend (single-executable SEA, about 87 MB) and the WebView2 SDK loader, about
88 MB in total. It needs no install, no Node and no administrator rights on the
target machine; it uses the .NET Framework and Edge WebView2 Runtime included
with Windows 10/11 and extracts its runtime files to
`%LOCALAPPDATA%\Lilt\app\<version>` on first launch.

To hand over a source archive, use `git archive --format=zip -o ..\lilt-source.zip HEAD`
or otherwise include only tracked files. Don't zip the working folder directly:
`node_modules/` (dev tooling) and `.git/` are not source and add hundreds of
megabytes.

## How it works

```
                     ┌─ one-shot PowerShell seek helper ◀─ POST /api/playback/seek
                     │        (TryChangePlaybackPositionAsync)
                     v
 Spotify desktop app ── Windows media session (SMTC)
        │
        v
 PowerShell polling helper (embedded script, 250 ms poll) ──JSON lines──▶ SmtcProcess
                                                                              │
                                                                              v
                     ┌────────────────────────────────────────────────▶ LocalPlayer
                     │                                                         │ SmtcSample
                     │                                                         v
               LRCLIB  ◀── LyricsService ◀────────────────────────── LiltApp ──▶ ArtworkService ──▶ Deezer / iTunes Search API
                                                                       │     └─▶ SpotifyLinkService ──▶ Deezer / BiniLink
                                                                       │
                                                                       v
                                                                 LyricGrouper ──▶ PresencePublisher
                                                       (group fast lines, dedupe, 4 s spacing, 5-per-20.1s, latest-wins)
                                                                       │
                                                                       v
                                                                  DiscordIpc ──▶ Discord desktop app

                                                               DashboardServer
                                                            127.0.0.1:43820 (HTML/JS/CSS + JSON API)
```

**Desktop shell (`src/desktop/`).** The shipped `Lilt.exe` is a native Windows
host (C# 5 / .NET Framework WinForms compiled with the built-in `csc.exe` as a
`winexe`, so there is no console subsystem).
- `Program.cs` takes a per-user single-instance mutex (`Local\LiltDesktopApp`).
  A second launch signals the running instance's show event (`--quit` signals
  its quit event) and exits. It extracts the embedded files on first run to
  `%LOCALAPPDATA%\Lilt\app\<version>` (`LiltBackend.exe`,
  `Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.WinForms.dll`,
  `WebView2Loader.dll`), skips files whose size already matches, removes older
  version folders, then hooks `AssemblyResolve` and
  `CoreWebView2Environment.SetLoaderDllFolderPath` so the WebView2 assemblies
  load from there. The manifest declares `asInvoker` (no UAC prompt) and
  per-monitor DPI awareness.
- `LiltApplication.cs` owns the tray icon and lifetime. `PortChooser` uses
  `LILT_PORT` when set, otherwise 43820 or the next free port
  (`PortChooser.DefaultPort`..+40). `BackendService` starts
  `LiltBackend.exe --no-open` with `CreateNoWindow`, redirected pipes (drained
  and kept as a short tail for error dialogs) and `LILT_PORT`,
  `LILT_NO_OPEN=1`, `LILT_PARENT_PID`, then polls `/api/health` for up to 20 s.
  The tray menu has **Open Lilt**, **Pause/Resume Discord presence**
  (`POST /api/presence/pause`), **Reconnect Discord**
  (`POST /api/discord/reconnect`), **Open in browser**, **Start with Windows**
  (per-user `HKCU\...\Run` value `"<exe>" --tray`, no admin), and **Quit Lilt**.
  `--tray`/`--minimized`/`--no-open`/`LILT_NO_OPEN=1` start hidden (the
  WebView2 window is created lazily on first Open), `--browser` opens the
  default browser and stays in the tray. Quit posts `/api/app/quit`, waits up
  to 6 s for the backend to exit, and only then kills it. The host also
  watches the backend's `Exited` event (balloon + restart on next Open),
  handles Windows shutdown/logoff (`SessionEnding`, `CloseReason.WindowsShutDown`)
  by stopping the backend first, and appends small diagnostics to `host.log`.
- `BrowserWindow.cs` is the actual window: WebView2 docked in a dark form with
  the Lilt icon and title, sized to 1180x860 (clamped to the work area), using
  `%LOCALAPPDATA%\Lilt\WebView2` as the WebView2 user-data folder. On handle
  creation it calls `DwmSetWindowAttribute` for immersive dark mode (20, falling
  back to 19) and, on Windows 11, dark caption/text/border colours (35/36/34)
  matched to the dashboard, so the native title bar blends in. Closing the
  window (`CloseReason.UserClosing`) cancels, hides and shows a one-time tray
  balloon; only an explicit quit or Windows shutdown closes it. Links that ask
  for a new window or leave the local origin are cancelled and opened in the
  default browser. If the WebView2 Runtime is missing or initialization fails,
  `LiltApplication` falls back to opening the dashboard in the default browser
  (the tray keeps working) and explains how to install the runtime. For local
  testing only, `LILT_INSTANCE_SUFFIX` adds a suffix to the single-instance
  mutex/events and uses a separate `WebView2-<suffix>` profile, so a test build
  can run beside an installed Lilt.
- `HostSupport.cs` holds the tiny HTTP client, port chooser, registry startup
  helper, `host.log` writer and `BackendService`.

1. **Local playback** (`src/local/smtc.ts`, `src/local/player.ts`)
   - `smtc.ts` holds the embedded PowerShell scripts and turns their JSON lines
     into typed events. `parseSmtcLine` handles the polling helper (`ready`,
     `error`, `sample`); `updateFromSample` maps a sample to a `PlayerUpdate`.
   - `SmtcProcess` spawns `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy
     Bypass -EncodedCommand <base64 UTF-16LE>` — the script is passed on the command
     line, so no temporary file is written. It reads Windows'
     `GlobalSystemMediaTransportControlsSessionManager`, picks the session whose
     `SourceAppUserModelId` contains `spotify`, and prints one compact JSON line per
     sample. Lines are buffered and split across stdout chunks; stderr is ignored
     (it only carries CLIXML noise). If the helper exits unexpectedly it is
     reported and restarted after 1.5 s; generations stop old stdout and old exit
     events from leaking into a fresh helper.
   - Windows only refreshes the SMTC timeline now and then, so the helper adds the
     age of `TimelineProperties.LastUpdatedTime` to `Position` while the state is
     `Playing`, subtracts `StartTime`, and clamps to `[0, EndTime − StartTime]`.
     `positionMs` is therefore the real position **when the sample was taken**.
   - Status handling: `Stopped`/`Closed` and missing title/artist produce
     `found: false`; titles or artists matching `advertisement|ad|advert|ad break`
     produce a sample with `state: 'ad'`; other states become `paused`. A fresh
     `RequestAsync()` is used if the session is stale so a Spotify restart is found.
   - The polling helper watches its parent Node process (`GetProcessById` +
     `HasExited`) and exits on its own if Lilt dies, so it cannot be left behind.
     `LocalPlayer` stamps each sample: it records the local epoch clock, subtracts
     the transport delay (`nowEpoch − sampledAt`, clamped to 0–5000 ms) from the
     monotonic receive time to get `measuredAt`, maps ads to `{ kind: 'ad' }`, and
     maps not-found/stopped to `{ kind: 'nothing' }`. It also keeps
     `{ detected, error }` for the dashboard.
   - **Seeking** is separate and one-shot: `SmtcProcess.seek(positionMs)` spawns
     `powershell.exe` with the embedded `SEEK_SCRIPT` (same encoded-command
     approach), hidden, with a 10 s timeout and its own child process tracking.
     The script checks `Controls.IsPlaybackPositionEnabled`, computes
     `StartTime.Ticks + positionMs * 10000` (SMTC wants 100 ns ticks from the
     timeline start), calls `TryChangePlaybackPositionAsync`, and prints
     `{ok, sought}`. `parseSmtcSeekLine` turns that into success or a friendly
     error; `stop()` cancels in-flight seeks. `LocalPlayer.seek` simply delegates.
   - `Track.id` is `smtc:<artist>|<title>` (SMTC exposes no track ID), `kind` is
     `track`, `url` starts as a Spotify **search** URL (`open.spotify.com/search/<artist title>`)
     until the Spotify page lookup resolves the track's actual page, and
     `artworkUrl` starts empty for the artwork lookup.
2. **Lyrics** (`src/lyrics/`) — `lrclib.ts` asks LRCLIB's exact `/get` endpoint
   first, then `/search` with cleaned title and primary artist, then one broad
   free-text search. Candidates must be within 10 s of the track's length;
   artist and title matches break ties. `lrc.ts` parses LRC timestamps (including
   multiple stamps per line, `[offset]`, and strips enhanced word tags); empty
   lines are breaks. `service.ts` caches by track key (LRU, 100 tracks), shares
   in-flight lookups and does not cache errors, so the app can retry after 20 s.
3. **Cover art** (`src/artwork.ts`) — a best-effort lookup with two keyless
   search APIs: Deezer first (`api.deezer.com/search`, `limit=25`), then Apple's
   iTunes Search API (`itunes.apple.com/search`, `media=music&entity=song&limit=25`)
   as a fallback, using the cleaned title and primary artist with a `Lilt/...`
   User-Agent and a 5 s timeout per provider. Matching is strict (`pickDeezerArtwork`
   / `pickArtwork`): both the title and artist must match confidently, with
   Unicode-aware normalisation (accents, apostrophes and punctuation folded,
   non-Latin scripts kept, censored `*` titles matched as bounded wildcards).
   An exact title wins; then a version-stripped fallback ignores trailing
   remix, sped-up, slowed, acoustic, instrumental and "from …" tags without
   touching ordinary words like "With". Only `https` artwork is accepted; iTunes
   `artworkUrl100`/`60`/`30` URLs are upgraded to `600x600bb` and Deezer uses its
   largest cover. `ArtworkService` caches hits *and* misses (LRU, 100 tracks) and
   shares in-flight requests. A lookup only resolves to a cached miss when every
   provider answered cleanly with no match; if any provider failed and no art was
   found it rejects, so the miss is not remembered. `LiltApp` looks art up
   alongside lyrics, logs the found/miss/failure result, retries a failed lookup
   twice with backoff (3 s, 6 s), attaches art to the displayed track
   (`currentArtwork` + `artworkSequence`) and ticks when it arrives; a clean miss
   or exhausted retries simply means no art.
4. **Spotify track page** (`src/spotifyLink.ts`) — a keyless, best-effort lookup
   of the song's actual Spotify page for the **Listen on Spotify** button and
   clickable card lines. It matches the song on Deezer first (the same
   `api.deezer.com/search` query, `limit=25`, User-Agent and 5 s timeout as cover
   art; the query is rebuilt with `deezerSearchUrl`), and `pickDeezerTrack`
   applies the same strict title and artist rules as `pickDeezerArtwork`, with
   an exact title beating a version-stripped one and the closest length breaking
   ties. Only results with an ISRC or Deezer ID count. BiniLink
   (`link.binimum.org/api/v1`), a third-party link resolver with no key, is then
   asked for the Spotify track ID behind that ISRC
   (`/isrc/<ISRC>`); if that has no Spotify ID, `/resolve/deezer/<id>` is tried
   as a fallback. Only a 22-character Spotify ID is accepted and turned into
   `https://open.spotify.com/track/<id>`. A clean miss (no confident Deezer
   match, or a 404 / no Spotify ID from BiniLink) resolves to `''`, leaving the
   search URL in place; network, HTTP, API and parse failures reject so they are
   not remembered. `SpotifyLinkService` caches hits and misses (LRU, 100 tracks)
   and shares in-flight lookups. `LiltApp` starts it alongside the lyric and
   artwork lookups, attaches the page to the displayed track as
   `currentSpotifyLink` (guarded by `spotifyLinkSequence`) and ticks when it
   arrives; a failure is logged as a warning and leaves the search link.
5. **Choosing and grouping lines** (`src/nowPlaying.ts`, `src/presence/planner.ts`)
   — `findActiveLine` picks the last line at or before `position − lyricDelayMs`
   for the dashboard. Positive delay shows lyrics later, negative earlier (±5 s
   in the UI). Before the first line, on breaks and after the last line the
   "instrumental text" (default `♪ ♪`) is shown. `positionAt` extrapolates
   playback position from `measuredAt` using the monotonic clock. While lyrics
   for a brand-new track are loading, the previous activity is held for up to
   1.5 s; after that a placeholder appears. For the Discord state, `planner.ts`
   turns the lines into consecutive display units covering the whole track:
   intros, blank lines and lines that only repeat the instrumental text become
   instrumental units, identical neighbours are merged, duplicate timestamps
   keep the last line, and lines past the end are skipped. `joinLyricText` joins
   lines with a space after `. ! ? … ; : ,` and `, ` otherwise. Instrumental
   units are always standalone: `planLyricBlock` never joins one to a lyric
   before or after it, even in a dense passage. `planLyricBlock` looks over the
   next ~25 s (up to 64 units) and uses a beam search to pick a block partition
   — max 16 units, 128 code points (`MAX_TEXT`, Discord's field limit) and four
   seconds between the first lines of a block (`maxSpanMs`) — whose boundaries
   all land on free slots in Discord's budget of five updates per 20.1 s and at
   least four seconds apart (`earliestAllowedSendAt`, shared with the
   publisher), minimising how early later lines are revealed. Slow lyrics
   therefore stay line by line and only fast passages are packed. While no slot
   is free yet the plan starts from
   where playback will be when it opens; when even that cannot cover a dense
   stretch within the field limit, the fallback keeps the block covering the
   most upcoming lines and the next plan skips to the line playing at the next
   slot. `LyricGrouper` caches the active block and its units (keyed by the lyric
   lines, duration and instrumental text) and keeps the same state until the
   block has played out, with a re-plan on a seek outside it, a lyric/settings
   change or a track change.
6. **Discord** (`src/presence/`) — `discord.ts` is a small client for Discord's
   local IPC pipe (`\\.\pipe\discord-ipc-N`, frames are
   `<op:u32le><len:u32le><json>`): handshake, READY, `SET_ACTIVITY`, ping/pong and
   automatic reconnection. `activity.ts` builds the activity payload with
   application `type: 2`. Two independent preferences shape it:
   - `cardLayout` picks the physical order of the two card lines. `lyric`
     (default) puts the current lyric (or planned grouped text) in `details`
     and `Title — Artist` in `state`; `song` puts `Title — Artist` in `details`
     and the lyric in `state`. Each is capped at 128 code points (ending in
     `…` if cut).
   - `statusDisplay` picks Discord's `status_display_type` for server and DM
     member lists: `lyric` (default), `song` or `app` (type 0, the Discord app
     name). `statusDisplayType(cardLayout, statusDisplay)` maps the pair to
     type 2 when the chosen content sits in `details`, type 1 when it sits in
     `state`, and type 0 for `app`.
   Either layout's two slots are fixed for the whole song: the lyric and
   `Title — Artist` never swap places while playing, and a long lyric stays on
   its own line rather than moving to the other line. Changing `statusDisplay`
   never reorders the card, and changing `cardLayout` never changes the
   member-list text. Discord only applies `status_display_type` to the text
   after "Listening to…" in server and DM member lists; profile popouts and the
   full activity card always show both fields. Configs from before 1.4.4 have
   no `cardLayout`; they keep the card they had (`song` → `song`, otherwise
   `lyric`). The dashboard's `discordPreviews` is nested as
   `[cardLayout][statusDisplay]` so the preview can switch live between all six
   combinations. Both fields are padded to Discord's 2-character minimum and
   capped at the same 128-code-point API limit (`MAX_TEXT`). Lilt sends the full
   text up to that limit and lets Discord clip it to fit the interface. Artwork
   is `assets.large_image` with no hover text (`large_text` is not sent), both
   card lines link through `details_url`/`state_url` and the cover through
   `large_url` when links are on, the optional `Listen on Spotify` button is
   added alongside the always-present `View in GitHub` button
   (`PUBLIC_PAGE_URL` = `https://github.com/ady-exe/lilt`), and `timestamps`
   only while playing with a known length. Discord allows at most two activity
   buttons, so the GitHub button fits without changing the text fields or card
   layout. The link is the track's resolved `open.spotify.com/track/<id>` page
   when `SpotifyLinkService` finds one, otherwise the
   `open.spotify.com/search/…` fallback. Discord never displays RPC buttons to
   the account that owns the activity, only to other people viewing the
   profile. `previewActivity` turns the same `ActivityResult` into the dashboard
   preview (card lines, member-list line, artwork, progress, buttons with labels
   and URLs), and the dashboard renders those preview buttons as real links so
   the owner can open and check them.
   `isArtworkOnlyChange`/`shouldDeferArtworkChange` detect cosmetic artwork-only
   changes; `LiltApp` holds one while at least two updates are already in
   Discord's window (`ARTWORK_DEFER_MIN_SENDS = 2`) and retries each tick, so it
   rides along with the next essential update (lyric, seek, settings, test,
   reconnect) instead of taking a slot that would push the next lyric back by
   seconds.
   `publisher.ts` is the safety net for both Discord limits: **5 updates per
   rolling 20.1 s** and **at least 4 s between sends** (`DEFAULT_MIN_INTERVAL_MS`;
   `earliestAllowedSendAt` combines them). When the newest desired activity
   cannot go out yet it schedules one wake-up and sends whatever state is desired
   *then* — passed ideas are skipped, never queued. Updates are deduped by a
   signature; a start-time drift of more than 1 s (a seek) is resent.
   `getStatus()` reports `minIntervalMs`, `sentInWindow`, `lastSentAt` and
   `nextAllowedAt`; `getRecentSends()` feeds the real send history to the
   planner; `clearImmediately()` bypasses any wait once on shutdown so Discord's
   activity is cleared without tearing down an extra queued update.
7. **Local statistics and diagnostics** (`src/stats.ts`, `src/diagnostics.ts`, `src/log.ts`)
   — `StatisticsService` keeps an open SQLite connection to `statistics.db`
   and manages its schema with `PRAGMA user_version` (schema 1 creates the
   `plays` table and indexes). A file from a newer schema is reported and left
   untouched; a corrupt file can be replaced by "Clear statistics". The same
   schema number is mirrored in `data-version.json`. Every play is one row
   (`track_key`, `artist_key`, title, artist, album, duration, started/ended
   times, listened ms, completed); artist and track totals aggregate over it.
   A play starts on the first sample for a track while statistics are on,
   accumulates at most the observed sample interval (`maxObservationGapMs` =
   3 s, so a stalled helper or sleeping PC cannot add minutes), counts only
   when the previous sample was playing (paused time and the paused→playing
   gap add nothing) and treats a jump from the last 20% back to the start as
   the same song restarting. The row is written at the 5 s minimum, then every
   10 s, and on pause/skip/stop/track change/shutdown; a play under 5 s is
   deleted. On launch, rows left open by a crash are closed at their last
   checkpoint (or dropped if under 5 s).
   `ListeningStats` is a cached snapshot of totals (time, plays, unique
   artists/tracks, first/last played), top 5 artists and tracks, a local-day
   7-day series (rolls over at local midnight) and the 8 newest plays; it
   refreshes only when a write bumps the revision. The `statistics` config
   flag (default `true`, so existing configs keep working) toggles recording
   immediately without losing saved plays.
   `buildDiagnostics` turns live state into five checks: Spotify desktop
   (playing/paused, idle, ad break, helper error), Lyrics (loading, synced
   line count, instrumental, unavailable reason, lookup failure), Discord
   (not set up, connecting, connected, open Discord, connection problem),
   Discord status (live/paused, queued behind a rate-limit slot with seconds
   and window usage, test status, rejected update, waiting for Discord, idle)
   and Statistics (off/unavailable/count). The report also carries the newest
   12 `LogEntry` items from `Logger`'s in-memory ring (seeded from the tail of
   `lilt.log` on launch) and the data/log paths. `Logger` keeps a 200-entry
   ring, seeds it from an existing log, rotates to `lilt.log.old` past 512 KB
   on startup, and `clear()` empties both the file and the ring.
   `POST /api/data/reset` takes `{ "scope": "statistics" | "logs" | "everything" }`:
   `statistics` clears plays (keeping settings and logs; rebuilding a corrupt
   database), `logs` empties `lilt.log` (keeping settings and statistics) and
   `everything` also restores `DEFAULT_CONFIG`, rebinds Discord with the
   cleared ID, clears logs, writes the confirmation line and re-enables
   recording. `Store.ensureDataVersion` writes `data-version.json`.
8. **Local server** (`src/server/server.ts`) — serves the dashboard and a JSON API
   on `127.0.0.1` only. Requests with a foreign `Host` header are rejected
   (DNS-rebinding guard), cross-origin `Origin` headers are refused, POST bodies are
   limited to 32 KB and must be JSON, and the page is served with a strict
   Content-Security-Policy. Unknown `/api/*` GETs return 404, known POST endpoints
   with the wrong method return 405. The dashboard polls `/api/state` every 400 ms
   and pauses while the tab is hidden. There are no Spotify login, callback or
   logout routes. `GET /api/health` returns `{ app: "lilt", version }` so a second
   launch can tell a running Lilt from another program on the same port:
   `probeRunningLilt` asks that route with a short timeout, and `main.ts` only
   opens the existing dashboard when the answer identifies Lilt. Otherwise it
   logs that another program owns the port, explains how to set `LILT_PORT` and
   exits with code 1.
   - **Seeking:** `POST /api/playback/seek` takes `{ "positionMs": number }`.
     `LiltApp.seekPlayback` validates the number and range against the current
     track's duration, awaits `LocalPlayer.seek`, maps errors to `UserError`
     (HTTP 400 with a friendly message), then **optimistically** sets the local
     playback snapshot to the target (`progressMs`, `measuredAt`) and ticks so
     the lyric and Discord progress bar jump immediately without waiting for the
     next SMTC sample.
   - **Local data:** `POST /api/data/reset` takes `{ "scope": "statistics" | "logs" | "everything" }`
     (validated by `LiltApp.resetLocalData`) and returns the fresh state. Clear
     logs also removes the desktop host's `host.log`/`host.log.old`.
   - **Desktop control:** `POST /api/presence/pause` takes `{ "paused": boolean }`
     and is the tray's runtime-only Pause/Resume Discord presence switch. It is
     never saved; it makes `computeDesired` clear the activity and appears as
     `presence.paused` in state and a `Paused` diagnostic. `POST /api/app/quit`
     calls `LiltApp.requestQuit`, which schedules `onQuitRequested` (wired in
     `main.ts` to the same clean shutdown as Ctrl+C) after replying `{ "ok": true }`.
     `main.ts` also polls `LILT_PARENT_PID` when it was launched by the desktop
     host and shuts down cleanly if that window disappears (even on a crash).

### Data folder

| File | Contents |
| --- | --- |
| `config.json` | Discord Application ID and preferences, including `cardLayout` (`lyric` \| `song`, default `lyric`), `statusDisplay` (`song` \| `lyric` \| `app`, default `lyric`; legacy `details`/`state`/`name` are migrated on load to `song`/`lyric`/`app`, and configs without a layout keep the pre-1.4.4 card for their status choice) and `statistics` (`true` by default; `false` stops recording new plays). Safe to edit or delete while Lilt is stopped. |
| `statistics.db` | Optional local listening statistics: SQLite schema 1 (`plays` rows with track/artist keys, title, artist, album, duration, start/end time, listened ms and a completed flag). Written continuously, so it survives crashes, restarts and replacing `Lilt.exe`. Off means no new rows; `statistics` in the config holds the switch. Never uploaded. Delete while Lilt is stopped (or use Clear statistics) to reset. |
| `data-version.json` | `{ "statisticsSchema": 1 }` — a small marker of the data format written for future upgrades. A newer `statistics.db` schema (from a newer Lilt) is reported in Diagnostics and left untouched instead of being overwritten. |
| `lilt.log` | Local plain-text diagnostic log; rotates to `lilt.log.old` past 512 KB. It records startup messages, the songs Lilt sees (`Now playing: artist — title`), play/pause, lookup results and settings changes, so it can amount to a local listening history. The dashboard's Diagnostics card shows the newest lines. It is never uploaded and can be deleted while Lilt is stopped (or emptied with Clear logs). |
| `host.log` | Small desktop-window log (`host.log.old` past 256 KB): launch flags, chosen port, background-service start/exit, WebView2 fallback and tray actions. Written by the C# host; removed by Clear logs and never uploaded. |
| `secrets.json` | **No longer used.** Lilt 1.0 stored Spotify tokens here; `Store` deletes any leftover file on launch. |

The desktop host also uses `%LOCALAPPDATA%\Lilt` as a disposable application
cache: `app\<version>\` holds the extracted backend and WebView2 DLLs (old
version folders are removed on the next launch) and `WebView2\` is the WebView2
browser profile. Deleting it while Lilt is stopped is safe; the next launch
extracts the files again. User data stays in `%APPDATA%\Lilt` (or
`LILT_DATA_DIR`).

### Dashboard API

| Route | Purpose |
| --- | --- |
| `GET /` | Dashboard page. |
| `GET /api/health` | Identity check: `{ "app": "lilt", "version": "..." }`. Used when the dashboard port is already taken. |
| `GET /api/state` | Full dashboard state (`version`, `dataDir`, `logPath`, `statisticsPath`, `config`, `spotify: { detected, error }`, `discord`, `presence` including `minIntervalMs`, `nextAllowedAt`, `artworkDeferred` and `paused`, `absence`, `nowPlaying` with the resolved track URL, `discordPreviews[cardLayout][statusDisplay]` for all six combinations, `statistics` from `statistics.db` and `diagnostics` checks plus the newest log lines). Never includes secrets. |
| `POST /api/config` | Validate and apply a partial settings patch; reconnect Discord when its ID changes and toggle statistics recording when `statistics` changes. |
| `POST /api/playback/seek` | Jump to `positionMs` in the current track; returns the updated state. |
| `POST /api/data/reset` | `{ "scope": "statistics" \| "logs" \| "everything" }`: clear saved plays, empty the log, or both plus default settings; returns the updated state. |
| `POST /api/presence/test` | Show a "listening to Lilt" test activity for 8 s. |
| `POST /api/presence/pause` | `{ "paused": boolean }`: runtime-only tray switch that clears/restores Discord presence without stopping Lilt or touching settings. Returns the updated state. |
| `POST /api/discord/reconnect` | Drop and re-open the Discord pipe (tray item and dashboard button). |
| `POST /api/app/quit` | Ask the background service to shut down cleanly (statistics flushed, Discord activity cleared, server stopped, log closed). Used by the desktop tray's Quit Lilt; replies `{ "ok": true }` first. |

## Source map

| Path | What it does |
| --- | --- |
| `src/main.ts` | Background service entry point: data folder, logger, bundles the UI files as text, starts `LiltApp` (with `onQuitRequested` wired to a clean shutdown), opens the browser in dev mode, probes a busy port to tell a running Lilt from another program, watches `LILT_PARENT_PID` when launched by the desktop host, and handles Ctrl+C/SIGTERM. |
| `src/app.ts` | `LiltApp`: wires everything together, owns dashboard state, the 100 ms presence tick, lyric, artwork and Spotify page loading/hold/retry rules, computes the six dashboard previews (live or example, with the resolved track page), feeds playback samples to statistics, builds diagnostics, defers artwork-only updates, validates seeks/optimistic updates, resets local data, toggles the runtime presence pause, and exposes the backend methods (including `requestQuit`). |
| `src/parent.ts` | `isProcessAlive(pid)`: process-existence check used by the background service to notice its desktop window is gone (`process.kill(pid, 0)`). |
| `src/local/smtc.ts` | Embedded PowerShell SMTC polling and one-shot seek scripts, JSON line parsers (`parseSmtcLine`, `parseSmtcSeekLine`), sample → `PlayerUpdate` mapping (`updateFromSample`), initial Spotify search URL builder. |
| `src/local/player.ts` | `SmtcProcess` (polling helper spawn/restart, active-seek cancellation, one-shot seek), `LocalPlayer` (transport-delay stamping, status, seek delegation), `PlaybackSource` interface for tests. |
| `src/artwork.ts` | Deezer + iTunes Search API lookup, strict `pickDeezerArtwork`/`pickArtwork` matchers (their `titleMatchTier`/`artistMatches` helpers are shared with the Spotify page lookup), `ArtworkService` LRU cache. |
| `src/spotifyLink.ts` | Keyless Spotify track page lookup: strict `pickDeezerTrack` match on Deezer, BiniLink ISRC / Deezer ID resolution (`pickSpotifyTrackId`, `lookupSpotifyTrackUrl`), `SpotifyLinkService` LRU cache. |
| `src/types.ts` | Shared types: `Track`, `PlaybackSnapshot`, `PlayerUpdate`, `SpotifyStatus`, `DiscordStatus`, lyrics results. |
| `src/config.ts` | Defaults, `normalizeConfig` (with legacy `details`/`state`/`name` status-display migration), `validateConfigPatch`, `STATUS_DISPLAY_VALUES`/`StatusDisplay`, `CARD_LAYOUT_VALUES`/`CardLayout`, the `statistics` flag, display strings. Ignores legacy `spotifyClientId`. |
| `src/store.ts` | Atomic JSON reads/writes for config and `data-version.json`, paths for the log and SQLite statistics, platform data folders, `ensureDataVersion`; deletes legacy `secrets.json`. |
| `src/log.ts` | Console + rotating file logger with a 200-entry in-memory ring (`recent`, `clear`; `silentLog` for tests). The file is local only and holds track titles/lookup results, so it doubles as a listening history. |
| `src/stats.ts` | `StatisticsService`: SQLite (`node:sqlite`) schema/migration and `user_version` checks, play session tracking (5 s minimum, 10 s checkpoints, gap cap, pause handling, restart detection), crash recovery, clear/repair, cached `ListeningStats` snapshot (totals, top 5 artists/tracks, local 7-day series, 8 recent plays). |
| `src/diagnostics.ts` | Pure `buildDiagnostics` builder turning live state into the five checks (`spotify`, `lyrics`, `discord`, `presence`, `statistics`) and the recent-log report; `formatListeningTime`. |
| `src/nowPlaying.ts` | `clampPosition`, `positionAt`, and converting `CurrentLyrics` into what the user sees. |
| `src/track.ts` | Stable track key (`kind:id:durationMs`). |
| `src/lyrics/lrc.ts` | LRC parser and `findActiveLine` binary search. |
| `src/lyrics/lrclib.ts` | LRCLIB client, title/artist cleaning, candidate scoring, friendly errors, one retry on 5xx. |
| `src/lyrics/service.ts` | LRU lyric cache, in-flight dedupe, result classification. |
| `src/presence/activity.ts` | Builds Discord activity payloads for the three fixed single-line layouts (`song`/`lyric`/`app`), dashboard preview descriptions, test activity, and artwork-only change/deferral checks. |
| `src/presence/planner.ts` | Lyric units, line joining, look-ahead block planning (beam search over Discord's update window and four-second gap, one-line text limit) and `LyricGrouper` cache. |
| `src/presence/publisher.ts` | Rate-limited (five per 20.1 s, four-second minimum spacing via `earliestAllowedSendAt`), deduping, latest-wins activity publisher (safety net for the planner) and recent-send history. |
| `src/presence/discord.ts` | Discord IPC client: framing, pipe discovery, handshake, reconnect. |
| `src/server/server.ts` | HTTP server, routing (including `/api/data/reset`, `/api/presence/pause` and `/api/app/quit`), validation, security headers, `DashboardServer`, `/api/health` identity and `probeRunningLilt` for busy-port checks. |
| `src/desktop/Program.cs` | Desktop entry point (`winexe`): `--quit`, single-instance mutex and show/quit events, extraction of embedded backend/WebView2 files to `%LOCALAPPDATA%\Lilt\app\<version>`, old-version cleanup, `AssemblyResolve` and `SetLoaderDllFolderPath` setup. |
| `src/desktop/LiltApplication.cs` | Tray icon and application lifetime: port choice, backend launch/health wait/restart, tray menu (Open Lilt, Pause/Resume Discord presence, Reconnect Discord, Open in browser, Start with Windows, Quit Lilt), `--tray`/`--browser`, close-to-tray balloon, WebView2 fallback to the browser, session-ending cleanup. |
| `src/desktop/BrowserWindow.cs` | WebView2 window: dark WinForms form with the Lilt icon/title, lazy WebView2 environment in `%LOCALAPPDATA%\Lilt\WebView2`, external links opened in the default browser, and close (UserClosing) hiding to the tray instead of quitting. |
| `src/desktop/HostSupport.cs` | Desktop helpers: `HostLog` (`host.log`), localhost `Http` client, `PortChooser`, per-user `StartupRegistry`, `BackendService` (hidden child, output tail, health polling, clean `/api/app/quit` stop with kill only as fallback). |
| `src/desktop/app.manifest` | `asInvoker` (no admin/UAC), Windows 10/11 compatibility and per-monitor DPI awareness. |
| `THIRD-PARTY-NOTICES.txt` | Microsoft WebView2 SDK licence/notice (also rebuilt into `dist/` by the packager). |
| `src/open.ts` | Best-effort browser opener. |
| `src/errors.ts` | `UserError` for messages safe to show in the dashboard. |
| `src/version.ts` | `APP_VERSION` (`__APP_VERSION__` at bundle time, `dev` in tests). |
| `src/ui/dashboard.*` | Dashboard HTML/CSS/JS: sticky glass tab bar (Now playing, Customize, Statistics, Logs) with icons, a JS-positioned sliding gradient pill, hash + keyboard navigation; Now playing card with seek slider; Customize tab with a sticky Connections + Good to know column beside Preferences (separate activity card layout and member-list status text pickers with a live preview of all six combinations); Statistics tab (recording switch, tiles, top artists/songs, 7-day bars, recent history); Logs tab with the Diagnostics card (checks, recent log) and a separate Local data card (paths, reset buttons); themed scrollbars, hover states and reduced-motion support. |
| `assets/icon.svg` | App icon / logo source. |
| `scripts/build.mjs` | esbuild bundle with HTML/CSS/JS/SVG loaded as text. |
| `scripts/icon.mjs` | Renders the SVG to PNG with headless Chromium, downscales with `System.Drawing`, writes `build/icon.ico`. |
| `scripts/webview2.mjs` | Build-time helper: downloads the pinned `Microsoft.Web.WebView2` NuGet package, verifies its SHA-256 and extracts the managed DLLs, x64 loader and licence/notice texts into `build/webview2` (cached; never a runtime download). |
| `scripts/package.mjs` | Produces the desktop app: bundles, builds the stamped backend SEA, fetches WebView2, compiles and stamps the C# host, embeds backend + WebView2 resources, and writes `dist/Lilt.exe`, checksums, licence and third-party notices. |
| `test/*.test.ts` | Unit + integration tests (`desktop.test.ts` guards the `asInvoker` manifest, windowless host build, embedded resources, tray menu, close-to-tray/clean-quit lifecycle and parent watch; `dashboard.test.ts` checks the tab markup, every `byId` target exists once, and the tab/hash/keyboard wiring stays in place; `app.test.ts` drives the full flow through HTTP with a fake playback source, including seek validation/failure/optimistic jump, previews, statusDisplay persistence, Spotify page resolution, statistics recording/toggling, diagnostics and the three reset scopes; `stats.test.ts` covers play counting, checkpoints, pause/restart rules, crash recovery, day rollover, clear/repair and newer-schema protection; `diagnostics.test.ts` covers every check tone and wording; `log.test.ts` covers the ring, seeding, rotation and clear; `playback.test.ts` covers SMTC parsing, `LocalPlayer` and `SmtcProcess`, including the one-shot seek helper; `planner.test.ts` simulates slow and fast lyrics against the update window and four-second gap; `publisher.test.ts` covers both limits and timer behaviour; `spotifyLink.test.ts` covers the Deezer match, BiniLink fallbacks and service caching; `rateLimit.test.ts` simulates mid-song artwork arrivals through the real grouper, publisher and activity builder to prove deferral causes no lyric wait, spacing or window overflow). |
| `docs/` | Screenshots used by the public README and guide. |

## Design notes

- **TypeScript that runs directly.** No build step is needed for development:
  Node 24 strips types natively, so the code sticks to erasable syntax (no enums,
  no parameter properties, explicit `.ts` imports, `import type` for types).
- **Desktop app, not Electron.** `dist/Lilt.exe` is a small native C# WinForms
  host around the existing Node background service, showing the same dashboard
  in the Microsoft Edge WebView2 Runtime that Windows 10/11 already provide.
  Nothing Chromium-sized is bundled: the exe is about 88 MB, mostly the Node
  runtime. It has its own window, taskbar icon and tray icon, no console and no
  administrator rights; WebView2 is used only for the local dashboard, and if
  the runtime is missing Lilt falls back to the default browser. The browser
  dashboard is still supported for development (`npm start`) and through the
  tray's **Open in browser** / `--browser`.
- **Zero runtime dependencies.** Everything (HTTP server, SMTC helper launcher,
  LRC parsing, Discord IPC, logging, local SQLite statistics through
  `node:sqlite`) uses Node built-ins and Windows PowerShell. The only embedded
  third-party pieces are Microsoft's WebView2 SDK loader DLLs (see
  `THIRD-PARTY-NOTICES.txt`). Dev dependencies are only the bundler, packager,
  type definitions and `typescript`.
- **Assets as text.** `src/main.ts` imports the HTML, CSS, dashboard script and
  logo as strings (esbuild `text` loader). `server.ts` just serves the
  `DashboardAssets` it is given, which keeps it testable under plain Node and
  lets everything live inside the single executable.
- **Rate limits are a feature, not an error path.** Discord only accepts five
  activity updates per 20 seconds, and Lilt spaces every send at least four
  seconds after the previous one so updates never go out in bursts that Discord's
  client might throttle or drop. `planner.ts` looks ahead over the next ~25 s
  and, only where a fast passage needs it, groups upcoming lines into one status
  (joined with `, ` or a space after sentence punctuation, at most 128 code
  points — Discord's field limit — and only lines that start within four
  seconds of each other) so every block boundary gets a free slot — slow lyrics
  stay line by line. Instrumental units always stand alone and are never grouped
  with a lyric; they show in their own update slot when the rate limit allows.
  The activity also always includes a View in GitHub button opening the public
  Lilt page, next to the optional Listen on Spotify button. Discord shows these
  buttons only to other users, not to the owner; the dashboard preview renders
  them as clickable links so the owner can check where they go. When a dense stretch
  cannot fit the field limit, the planner
  keeps the block covering the most upcoming lines and the next update shows the
  line playing at the next free slot. `publisher.ts` enforces both limits as a
  safety net and always sends whatever is current when a slot opens, never a
  stale backlog. Artwork-only changes wait while two or more sends sit in that
  window and ride along with the next essential update, so a cover lookup
  finishing mid-song never steals a lyric's slot.
- **Seeking is local and explicit.** The dashboard's slider only posts a target
  position to the local server; the backend validates it against the current
  track and asks Spotify's own Windows media session to move. A refused or
  failed seek returns a `UserError` and leaves the local playback snapshot
  unchanged. A successful seek jumps the snapshot and lyric immediately.
- **No secrets in the browser.** The dashboard receives status booleans and
  errors, never credentials. State-changing routes are same-origin POSTs only.
- **Local data belongs to the user.** Everything Lilt saves sits in one folder
  (`LILT_DATA_DIR` or `%APPDATA%\Lilt`); replacing `Lilt.exe` never touches it.
  Statistics are plain SQLite with a `user_version` schema and a
  `data-version.json` marker, written as playback happens so a crash loses at
  most a few seconds of the current song. Recording can be switched off, and
  reset is scoped so statistics or logs can be cleared without losing settings,
  or everything can be reset for a fresh start. There is no account, cloud sync
  or analytics.
- **Local playback has no account surface.** There is no Spotify token, OAuth
  flow, Client ID or login page to leak, expire or revoke. The helper only reads
  the media session Windows exposes to the current user.

## Configuration needed from the user

1. **Discord** — <https://discord.com/developers/applications> → New Application
   → copy the **Application ID**. No bot, no token. The application's name is
   what appears as "Listening to …". The Discord **desktop** app must be running.
2. **Spotify** — install the **Spotify desktop app** on the same PC and sign in
   with any account (free or Premium). Nothing is registered or pasted into Lilt.
   Playback must happen in that desktop app on this PC; other devices and the web
   player are not visible through the Windows media session.

## Network calls

Lilt contacts four external services, with plain song metadata and no account
identifiers:

- LRCLIB (`lrclib.net`) — title, artist, album and duration to look up synced lyrics.
- Deezer (`api.deezer.com`) — cleaned title and artist to look up cover art and
  to match the song (getting its ISRC and Deezer track ID) for the Spotify page
  lookup; the chosen cover image is then loaded from Deezer's image CDN by
  Discord (and by the dashboard).
- Apple iTunes Search API (`itunes.apple.com`) — fallback cover-art lookup with
  cleaned title and artist; the chosen image is then loaded from Apple's image CDN
  by Discord (and by the dashboard).
- BiniLink (`link.binimum.org`) — the matched song's ISRC or Deezer track ID to
  look up its Spotify track ID for the Listen on Spotify button and clickable
  card lines. BiniLink is a third-party link resolver, not a Spotify service.

Lilt never contacts `spotify.com`, `accounts.spotify.com` or any Lilt server;
Spotify page URLs are only opened in the browser (or followed by Discord) when
you click a link or button. The desktop window's WebView2 runtime loads the
dashboard from `127.0.0.1` only; the WebView2 SDK is downloaded from NuGet at
build time, not by the app. External links clicked in the dashboard open in
the default browser.

## Third-party notices

Lilt embeds the Microsoft WebView2 SDK managed assemblies and `WebView2Loader.dll`
(version 1.0.4443.33) to host its window. Their licence and notice are in
[`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt) and `dist/THIRD-PARTY-NOTICES.txt`.

## About

Lilt was inspired by the idea behind
[Statusify](https://github.com/KurepaBoss/Statusify), but it is an independent
project: its own design, code and feature set.

## License

Proprietary freeware. Copyright (c) 2026 ady. All rights reserved. See
[`LICENSE`](LICENSE). Third-party components bundled with the desktop window
are covered by [`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt). The public
repository contains no source code.
