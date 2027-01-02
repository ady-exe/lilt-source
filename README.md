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

**License:** Lilt is free and open source under the [MIT License](LICENSE). You
can use, modify, share and redistribute it, including commercially, as long as
the copyright and permission notice are kept. The source code lives at
[`ady-exe/lilt-source`](https://github.com/ady-exe/lilt-source).

Version **2.5.1** is a Linux compatibility hardening follow-up to the 2.5.0 review:

- **Flatpak and Snap Discord sockets.** `defaultPipePrefixes()` now scans native
  `$XDG_RUNTIME_DIR/discord-ipc-*`, Flatpak Discord/Canary/PTB app sockets
  (`$XDG_RUNTIME_DIR/app/com.discordapp.Discord*/discord-ipc-*`), Snap Discord
  directories, `$TMPDIR` and `/tmp`. `DiscordIpc` tries every candidate before
  reporting Discord missing. Unit tests cover the candidate list, and Ubuntu CI
  connects through a real Unix socket at the Flatpak Discord path.
- **Explicit older-distro baseline.** The Linux package is now built on an
  Ubuntu 22.04 runner (glibc 2.35) instead of `ubuntu-latest`, and CI inspects
  both `lilt-media` and `lilt-bin` with `objdump -T`, failing if any required
  `GLIBC_*` symbol is newer than **2.35** (the 2.5.1 build measured highest
  `GLIBC_2.34` for `lilt-media` and `GLIBC_2.28` for `lilt-bin`). The documented
  minimum is Ubuntu 22.04+, Debian 12+, Fedora 36+ and equivalent x86_64
  distributions.
- **Installer/uninstaller test in CI.** `test/linux/install-test.mjs` runs
  `install.sh` under a temporary `HOME`, checks the installed files, launcher
  symlink, desktop entry, icon and `Exec=` path, starts the installed `lilt`,
  toggles **Start with Linux** through the API, checks the XDG autostart file,
  stops it with `lilt --stop`, runs `uninstall.sh`, and verifies the app/launcher
  are gone while `~/.config/lilt` data is preserved.
- **`lilt --doctor`.** A new diagnostic command reports the platform, Linux
  media helper path, D-Bus session, a live MPRIS probe, Discord IPC candidates,
  browser opener and autostart availability with `[ok]`/`[warn]`/`[error]`
  lines. It is checked by the packaged-binary smoke test.
- **Tests.** 213 tests in 25 files (the real Flatpak-socket connection test is
  Linux-only). Windows behavior is unchanged from 2.5.0 and targets still hold:
  on 2.5.1, fresh hidden **44.0 MB private WS** / 0.439% of one core; window
  open **104.1 MB** / 2.800%; after closing **45.9 MB** / 0.614%; 3-minute soak
  **52.2 MB** / **0.811%** (1.469 CPU-seconds over 181.2 s). `LiltMedia.exe`
  stayed at 29.8–31.6 MB working set (15.1–17.3 MB private bytes) and the Node
  backend at 61.5–67.7 MB working set. All Windows targets are met.

Version **2.5.0** adds **Linux support (x86_64)** alongside the Windows desktop app:

- **Linux playback through MPRIS.** A new native C/GIO helper
  (`src/media/linux/LiltMedia.c`) reads Spotify from
  `org.mpris.MediaPlayer2.Player` over D-Bus, finds Spotify's bus name (including
  instance suffixes), survives Spotify restarts, and prints the same JSON sample
  protocol as `LiltMedia.exe` every 200 ms. Play/pause, next, previous and
  `SetPosition` seeking arrive over stdin. `defaultPlaybackSource` uses it on
  Linux (`LILT_MEDIA_HELPER` or the packaged `lilt-media` beside the binary), so
  `LocalPlayer`, seek guarding, lyric sync, artwork, Discord IPC and statistics
  all work unchanged.
- **Linux package and installer.** `npm run package:linux` builds a single-file
  `lilt-bin` (Node SEA), the `lilt-media` helper, a `lilt` launcher, a desktop
  entry and icon, per-user `install.sh`/`uninstall.sh`, README, Node/GIO notices
  and licences into `dist/Lilt-linux-x64.tar.gz`. The installer needs no root:
  it copies to `~/.local/share/lilt`, links `~/.local/bin/lilt`, and adds the
  application-menu entry. Lilt runs its existing dashboard in the default
  browser on Linux.
- **Linux autostart and CLI.** Settings → Desktop app shows **Start with Linux**;
  enabling it writes `~/.config/autostart/lilt.desktop`, which starts
  `lilt --no-open` in the background at login. `lilt` starts the app or opens
  the dashboard if it is already running; `lilt --stop` (or `--quit`) stops it
  cleanly, and `--version`/`--help` are available. Windows-only desktop controls
  (open-on-play, mini-player, track notifications, global shortcuts) are hidden
  on Linux and a short note explains why.
- **Manual updates on Linux.** Update checks still report newer releases and link
  to the GitHub release page, but the in-app Download/Restart buttons are
  Windows-only (`manualOnly` in the update state); Linux users download and
  install the new package manually.
- **Linux CI validation.** `.github/workflows/check.yml` now runs both Windows
  and Ubuntu jobs. Ubuntu installs `build-essential`, `pkg-config`,
  `libglib2.0-dev`, D-Bus and `python3-gi`, runs the unit suite under
  `dbus-run-session`, compiles `lilt-media`, runs a real D-Bus MPRIS integration
  test against a mock Spotify service, builds the Linux package, and smoke-tests
  the packaged binary (`--version`, `--help`, `/api/health`, `/api/state` and
  `--stop`). The suite is 210 tests in 24 files (the C# policy tests run on
  Windows; Linux runs the MPRIS helper test separately).
- **Linux limitations, stated plainly.** The native desktop window, tray icon,
  mini-player, track-change notifications, global shortcuts and in-app
  self-updating remain Windows-only. The Linux build is a browser-dashboard app;
  it needs a D-Bus session, the system GIO/GLib runtime, the Spotify desktop app
  and the Discord desktop app. It is verified by Linux CI and a mock MPRIS
  service, not yet on a physical Linux desktop with real Spotify/Discord.
  2.5.1 adds Flatpak/Snap Discord socket paths, the Ubuntu 22.04/glibc 2.35
  baseline, installer CI and `lilt --doctor`.
- **Windows unchanged, targets met.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB).
  Measured on 2.5.0: fresh hidden **43.8 MB private WS** and 0.771% of one core;
  window open **103.1 MB** and 3.006% of one core; after closing **46.1 MB** and
  0.230%; after the 3-minute soak **48.3 MB** and **0.483%** of one core (0.875
  CPU-seconds over 181.1 s). `LiltMedia.exe` stayed at 30.1–30.9 MB working set
  (15.2–16.4 MB private bytes) and the Node backend at 61.6–64.8 MB working set.
  All Windows targets are met. The Linux package/tarball has not been
  memory-benchmarked on physical hardware; Linux CI checks function and startup.

Version **2.4.5** closes the 2.4.4 review's remaining artwork, testing and distribution-trust items:

- **Check image dimensions before decoding.** `ArtworkPolicy.TryReadDimensions`
  reads PNG, GIF, BMP and JPEG headers before `Image.FromStream`, so oversized
  images are rejected before GDI+ decodes them; the post-decode check stays as a
  fallback for other formats. The limits are still 4096 px per side and 16
  million pixels.
- **Failure expiry and a true LRU cache.** Failed artwork URLs are now kept for
  5 minutes (at most 64) so a temporary network error no longer hides a cover for
  the whole session. The 8-entry bitmap cache is a true LRU (cache hits refresh
  recency) and still disposes evicted entries. Redirects remain manual and
  HTTPS-only (maximum 3 hops).
- **Per-monitor DPI refresh.** The mini-player and notification handle
  `WM_DPICHANGED`, rescale their logical layout, fonts and rounded region for the
  monitor they move to, and clamp/reposition inside the working area.
- **Real C# tests in `npm test` and CI.** `ArtworkPolicy.cs` is now a separate,
  testable policy file; `test/artworkPolicy.test.ts` compiles and runs
  `test/artworkPolicyTests.cs` against it on Windows CI, covering URL/redirect
  rules, PNG/GIF/BMP/JPEG header parsing, dimension limits, malformed headers and
  failure-cache expiry/cap. The suite is 206 tests in 23 files.
- **Independently signed in-app updates.** Each release now includes
  `SHA256SUMS.txt.sig`: an Ed25519 signature over the exact bytes of
  `SHA256SUMS.txt`. The public key and key id (`462b9d69151dd697`) are embedded
  in `src/updateSigningKey.ts`; the private key stays outside the repository
  (`~/.lilt/release-signing-key.pem` by default, or `LILT_RELEASE_KEY`). From
  2.4.5 on, the updater verifies this signature before trusting the checksum and
  rejects missing, tampered or wrong-key manifests. `npm run sign-release` signs
  `dist/SHA256SUMS.txt`; `npm run release-keygen` creates a key for rotation.
  `Lilt.exe` itself is still not Authenticode-signed, so SmartScreen may warn on
  a fresh download; the signed manifest protects the in-app update path.
- **Unattended widget soak.** `scripts/widget-benchmark.mjs` adds
  `--isolated-desktop`, which runs the mini-player and notifications on a
  separate Windows desktop so a long soak does not pop windows onto the active
  desktop. It reports one-time startup growth separately from steady-state
  GDI/handle/private-memory deltas after the widgets are warmed up. A 2.4.5 run
  with `--cycles 20 --soak-seconds 1800 --track-changes 110` completed with 21
  opens, 21 hides and all 110 notifications: steady host growth was **+6 GDI
  objects, +13 handles and +9.1 MB private WS** (no external closes, no
  dashboard opens). Total process-tree private WS went from 45.7 MB after the
  mini-player opened to 60.8 MB after 30 minutes and 70.4 MB after the 110
  track changes; the Node backend accounted for most of that (25.8 → 40.9 MB,
  inside its 80 MB old-space cap), while host GDI objects (66 → 74) and handles
  (731 → 744) stayed bounded. All widget-benchmark checks passed.
- **Defaults and targets.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB). Measured on
  2.4.5: fresh hidden **42.7 MB private WS** and 0.692% of one core; window open
  **109.3 MB** and 3.976% of one core; after closing **49.1 MB** and 0.795%;
  after the 3-minute soak **50.9 MB** and **0.611%** of one core (1.109
  CPU-seconds over 181.4 s). `LiltMedia.exe` stayed at 28.8–30.6 MB working set
  (14.5–16.2 MB private bytes) and the Node backend at 56.1–62.9 MB working set.
  All targets are met.

Version **2.4.4** hardens the native widget artwork pipeline and adds a repeatable widget stress benchmark:

- **Owned artwork bitmaps.** `ArtworkLoader` now hands each widget its own copy
  of a cached cover (`TakeCachedCopy`). Evicted cache entries are disposed as
  soon as they leave the cache, and the mini-player and notification dispose the
  image they replace, any image left over from a stale download callback, and
  their image on close. Neither widget paints from a bitmap the cache can evict
  underneath it. A failed scale also disposes its half-built target bitmap.
- **Bounded failure memory.** Failed artwork URLs are remembered in a bounded
  FIFO set (64 entries) instead of an unbounded `HashSet`, so a long session
  with changing broken links cannot grow without limit.
- **Hardened cover downloads.** Redirects are followed manually (up to three
  hops) with automatic redirects off; every destination must resolve to HTTPS.
  Images are rejected when they exceed 4096 px on either side or 16 million
  pixels before scaling, alongside the existing 6 MB download cap, 5 s timeouts
  and TLS 1.2. Missing redirect destinations and oversized responses fail
  cleanly and are cached as bounded failures.
- **Widget benchmark.** `npm run widget-benchmark`
  (`scripts/widget-benchmark.mjs`) copies `dist/Lilt.exe` to an isolated temp
  folder and port, runs mini-player close/reopen cycles across accent colours, a
  visible mini-player soak and real track changes when Spotify is playing, and
  samples process-tree memory, CPU, handles and GDI/USER objects. It writes
  `build/widget-benchmark.json` and accepts `--cycles N`, `--soak-seconds N` and
  `--track-changes N` (defaults 10 / 30 / 4); for the longer soak use
  `--soak-seconds 1800 --track-changes 100`. It notices if the window was closed
  or a dashboard opened by hand during the run and marks that run as interfered.
- **Same size and targets.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB). Measured on
  2.4.4: fresh hidden **44.0 MB private WS** and 0.797% of one core; window open
  **104.7 MB** and 3.337% of one core; after closing **48.0 MB** and 0.771%;
  after the 3-minute soak **49.0 MB** and **0.552%** of one core (0.999
  CPU-seconds over 181.1 s). `LiltMedia.exe` stayed at 31.1–32.3 MB working set
  (16.6–17.9 MB private bytes) and the Node backend at 55.3–59.2 MB working set.
  All targets are met.

Version **2.4.3** polishes the mini-player and track notification and cleans up the source tree:

- **Mini-player layout.** The card is 384×140 logical pixels. The transport
  controls are centred in the text column — a 34 px play/pause circle between
  26 px previous/next buttons — below the artist line with a clear gap. The
  progress bar now spans the text column between the elapsed and total time
  labels (or the full column width while idle), fills the exact played fraction
  and reaches the end at the end of a song. It sits at y=109–113 with 13 px of
  clear space below the bar (7 px below the time text) before the bottom edge.
  The 96×96 cover is at (16, 16), with title at y=26 and artist at y=50.
- **Cleaner edges.** Removed the 1 px outline stroke around the mini-player and
  notification. Windows 11 now rounds the window itself through DWM, falling
  back to a rounded region only where DWM ignores the corner preference, so no
  light outline is left around the corners.
- **Track-change notification redesign.** 368×96 with a 72×72 cover and soft
  shadow, accent-dot "NOW PLAYING" eyebrow, 16.5 px title, 12.25 px artist, the
  same accent wash as the mini-player, a rounded accent gradient line along the
  bottom and no outline.
- **Source cleanup.** Removed unused imports/types/fields (`UpdateInstallPlan`,
  `dirname`, `isLocal`), moved the test-only Discord pipe helper into `test/`,
  merged the two one-shot PowerShell runners into `runOneShot`, shared
  `LookupCache` between the artwork and Spotify-page lookups, removed the
  unused non-Windows icon-browser candidates, cleaned benchmark temp paths and
  added error handling for a failed spawn, fixed the backend restart loop to
  stop after five failed attempts, enabled `noUnusedLocals` and
  `noUnusedParameters`, added `.editorconfig` and a Windows GitHub Actions
  check workflow, and made the package step fail if `LICENSE` is missing.
- **Same size and targets.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB). Measured on
  2.4.3: fresh hidden **42.3 MB private WS** and 0.488% of one core; window open
  **105.4 MB** and 3.027% of one core; after closing **44.7 MB** and 0.537%;
  after the 3-minute soak **46.7 MB** and **0.836%** of one core (1.515
  CPU-seconds over 181.1 s). `LiltMedia.exe` stayed at 29.3–30.7 MB working set
  (14.6–16.5 MB private) and the Node backend at 55.6–59.0 MB working set. All
  targets are met.

Version **2.4.2** is a mini-player spacing fix:

- **Smaller play/pause button with breathing room.** The play/pause circle is
  now **34 px** (was 40 px), sits at y=70 (top edge 4 px below the artist text
  box instead of overlapping it), has a 42×42 hit area, and the centred
  previous/next buttons are 26 px with 33×36 hit areas. Title and artist sit at
  y=26 and y=50, the transport row shares its centre line with the time label,
  and the progress line stays at y=110. No other layout or behaviour changed.
- **Same size and targets.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB), and the
  measured tray/dashboard/helper targets are met: fresh hidden **42.5 MB
  private WS** and 0.331% of one core; window open **107.1 MB** and 3.366% of
  one core; after closing **48.0 MB** and 0.537%; after the 3-minute soak
  **50.9 MB** and **0.716%** of one core (1.297 CPU-seconds over 181.1 s).
  `LiltMedia.exe` stayed at 29.7–33.2 MB working set (15.2–18.7 MB private) and
  the Node backend at 55.2–59.2 MB working set.

Version **2.4.1** is a mini-player polish release:

- **The mini-player and track-change notification now follow the accent chosen
  in Customize → Appearance.** `GET /api/host` carries `accent` (`coral`,
  `violet`, `mint`, `amber` or `sky`); `AccentPalette` in `HostWidgets.cs` maps
  the same colours as the dashboard's CSS variables. The card background wash,
  eyebrow dot/text, play button gradient, progress line and the notification's
  accent line all recolour with the theme — changing the accent in Customize
  updates an open mini-player on the next host poll with no restart.
- **Redesigned mini-player layout.** The card is now 376×120 logical pixels
  (DPI-scaled): a 96×96 cover with soft shadow, a clear hierarchy (accent-dot
  eyebrow, 17 px bold title, 12.5 px artist), a larger 40 px play/pause circle
  and 28 px previous/next buttons with redrawn centred icons, elapsed / total
  time moved beside the controls at 11.5 px, a proper 24×22 close hover target,
  and the progress line aligned under the text column with a three-stop accent
  gradient. The window handle is created before placement so the card always
  opens fully inside the working area.
- **Same size and targets.** `dist/Lilt.exe` is 92.7 MB (88.4 MiB) and the
  measured tray/dashboard/helper targets are unchanged: fresh hidden **45.5 MB
  private WS** and 0.566% of one core; window open **107.0 MB** and 3.107% of
  one core; after closing **47.0 MB** and 0.515%; after the 3-minute soak
  **54.9 MB** and **0.699%** of one core (1.266 CPU-seconds over 181.1 s).
  `LiltMedia.exe` stayed at 30.0–34.5 MB working set (15.4–20.0 MB private) and
  the Node backend at 55.3–62.0 MB working set. Dashboard, tray-after-soak and
  tray-CPU targets are met; fresh tray is unchanged (45.9 → 45.5 MB), and the
  helper stayed within 0.5 MB of its 34 MB upper bound in the soak sample
  (working-set variance).

Version **2.4.0** is a quality-of-life release for the things you reach for while Lilt sits in the tray:

- **Compact mini-player.** An optional small always-on-top player (328×104 at
  100% scaling in 2.4.0; redesigned to 376×120 in 2.4.1) with cover art, title,
  artist, elapsed/total time, a progress
  line and previous / play-pause / next buttons. It is a native custom-painted
  WinForms window inside the existing host process (no extra WebView2 or browser
  process). Turn it on or off in **Settings → Desktop app → Compact mini-player**
  or from the tray menu; drag it anywhere, click the song to open the full
  dashboard, or close it with its **×** (which turns the setting back off).
- **Direct tray controls.** The tray menu now leads with the current song (click
  it to open Lilt) and direct **Play/Pause**, **Next track** and **Previous
  track** items instead of a submenu. **Pause/Resume Discord presence**,
  **Compact mini-player**, **Track-change notifications**, **Reconnect
  Discord**, **Open in browser**, **Start with Windows**, **Check for updates...**
  and **Quit Lilt** stay together in the same menu. A left click on the tray icon
  opens Lilt; a right click opens the menu.
- **Optional global shortcuts.** Play/pause, next, previous, show/hide Lilt and
  toggle Discord presence can each be assigned `Ctrl+Alt+<key>` (A–Z, 0–9,
  Space, arrows or F1–F12) in **Settings → Desktop app → Global shortcuts**.
  They are off by default. The host registers them with Windows only while Lilt
  runs and skips any combo another app already owns, showing a tray notice so
  the user can pick another key; games and other apps keep their own keys.
- **Recently played with artwork.** **Statistics → Recently played** rows now
  show a cover-art thumbnail (with a music-note fallback), title, artist, when
  it played and how long it was listened to. The artwork URL is stored per play
  in `statistics.db` (`plays.artwork_url`; older databases get the column added
  automatically on open, with no schema version bump) and backfilled onto the
  earlier plays of the same track whenever it is found again. Thumbnails load
  lazily and a failed image falls back to the note without breaking the row.
- **Appearance customisation.** **Customize → Appearance** adds five accent
  colours (**Coral** default, **Violet**, **Mint**, **Amber**, **Sky**),
  **Comfortable/Compact** density, an **Animate artwork** switch for a gentle
  cover float while music plays, and a **Reduce motion** switch that disables
  animations and transitions. Defaults keep the familiar coral, comfortable
  look; the accent recolours the primary buttons, progress bars, switches,
  selected tabs and highlights through CSS variables, with no image assets.
- **Track-change notifications.** An optional native bottom-right notification
  with cover art, title and artist when a new song starts, even while Lilt is
  hidden in the tray. It never takes focus (`WS_EX_NOACTIVATE`), closes itself
  after about six seconds (or on click, which opens Lilt), and is lifted above
  the mini-player when both are on. Toggle it in **Settings → Desktop app** or
  the tray menu.
- **Size and RAM/CPU targets kept.** `dist/Lilt.exe` is **92.7 MB** (88.4 MiB),
  under 100 MB; the widgets are GDI+ drawing and one small hidden hotkey window
  in the existing host process, and both options are off by default. Measured
  on 2.5.1 with the official benchmark (new options off, Spotify playing):
  fresh hidden **44.0 MB private WS** and 0.439% of one core; window open
  **104.1 MB** and 2.800% of one core; after closing **45.9 MB** and 0.614%;
  after the 3-minute soak **52.2 MB** and **0.811%** of one core (1.469
  CPU-seconds over 181.2 s). `LiltMedia.exe` stayed at 29.8–31.6 MB working set
  (15.1–17.3 MB private bytes) and the Node backend at 61.5–67.7 MB working set.
  Every target is met: dashboard under 120 MB, tray under 55 MB after the soak,
  tray CPU under 1%, helper about 30–32 MB, and fresh tray at 44.0 MB. The Node
  backend runs with `NODE_OPTIONS=--max-old-space-size=80` so its heap stays flat
  in long tray sessions (about 3 MB lower in a 160 s comparison).

Version **2.3.0** is a small QOL and memory/CPU target release:

- **First-run tour.** A new six-step tour opens automatically on first launch
  with a spotlight around Now playing, the tab bar, Connections and Updates,
  plus a welcome and a tray/finish card. **Skip tour** (or **Esc**) closes it
  any time, Left/Right arrows and Back/Next move through it, focus stays inside
  the dialog, and the page's tab and scroll position are restored afterwards.
  It remembers being seen in `localStorage` (`lilt.tour.v1`) and can be replayed
  from **Settings → Troubleshooting → Replay tour**. On narrow screens it uses a
  compact bottom card without the spotlight.
- **Lighter dashboard renderer.** Removed all CSS `backdrop-filter` blur layers,
  the three blurred/animated background orbs and the album-art glow layer
  (replaced by a static CSS gradient backdrop), and replaced the 60 fps
  `requestAnimationFrame` progress loop with a 100 ms timer plus immediate
  redraw while dragging the seek slider. The dashboard looks nearly the same but
  stops multi-megabyte compositor layers and constant frame animation.
- **Visible-window memory target met.** WebView2 for Lilt's own local dashboard
  now runs as one browser process with software rendering
  (`--single-process --disable-gpu`), with SmartScreen and other security
  features still enabled. Measured while open: **105.0 MB private working set**
  (186.7 MB private, 489.7 MB working set, 7 processes including 2 WebView2)
  — below the 120 MB target, down from 146.3 MB in 2.2.1.
- **Tray CPU target met with margin.** The native media helper now polls every
  200 ms instead of 120 ms (lyrics still extrapolate between samples from the
  timeline anchor; controls answer within 200 ms). With the helper leak fix
  from 2.2.1 and the lighter renderer, measured tray CPU and memory: fresh
  hidden **45.9 MB private WS** (within ~2.7 MB of 2.2.1's 43.2 MB) and 0.462%
  of one core; after closing the window **48.7 MB** and 0.848%; after the
  3-minute soak **49.7 MB** and **0.569%** of one core (1.031 CPU-seconds over
  181.2 s). `LiltMedia.exe` stayed at 30–32 MB working set / 15.5–17.6 MB
  private. Tray after 3 minutes, tray CPU, visible window and helper targets are
  met; fresh tray is effectively maintained within working-set variance.
- **Tradeoff, stated plainly.** `--single-process` is outside Chromium/WebView2's
  normal multi-process architecture and is not a mode Microsoft supports for
  general browsing. Lilt only ever loads its own local dashboard in that
  process, sends external links to the default browser, and was exercised over
  five open/interact/close cycles without a crash. If a future WebView2 update
  makes that mode unstable, remove the flag (the open-window footprint returns
  to roughly 130 MB private working set with `--disable-gpu` alone).
- **2.2.1 fixes kept:** SmartScreen stays enabled, updater fallback is
  rollback-safe, helper GC keeps `LiltMedia.exe` flat at ~15–20 MB private, and
  browser-launched copies ignore inherited test variables.

Version **2.2.1** is a patch release from the 2.2.0 review and new
real-process measurements:

- **SmartScreen stays on in WebView2.** The browser arguments no longer pass
  `--disable-features=...msSmartScreenProtection` (the whole
  `--disable-features` switch was removed; only the non-security lean flags for
  background networking/component updates/sync/first-run remain).
- **Rollback-safe updater fallback.** If `File.Replace` fails, `SelfUpdater`
  moves the installed `Lilt.exe` aside to `Lilt.exe.old`, moves the new copy in
  and restores the old executable if that fails — it never deletes the installed
  exe before the new one is in place. If every attempt fails (locked or
  read-only folder), the old exe stays in place or is restored from `.old`, and
  the updater relaunches it with `UseShellExecute = false` so a
  permission-limited folder can still restart. Successful installs remove the
  `.old` backup.
- **Media helper memory leak fixed.** `LiltMedia.exe` creates WinRT
  session/media wrappers on every poll (every 120 ms in 2.2.0, 200 ms now) that are only released by finalizers. With
  its tiny managed heap, GC waited too long in 2.2.0: measuring the helper showed
  roughly 1 MB/s growth and over 100 MB private after about 45 minutes in a
  long-running tray instance. 2.2.1 added a `GC.Collect` +
  `WaitForPendingFinalizers` pass every 25 polls (about 5 s at the 200 ms poll
  used since 2.3.0); a 90-second helper test then held it at about 30 MB working
  set / 15–20 MB private with 0.25 s of CPU over 90 s.
- **Measured on 2.2.1** (fresh copy of the published exe, Spotify playing,
  12 logical CPUs, all Lilt processes summed; "private WS" is the Task
  Manager-style private working set):
  - Hidden in tray, fresh: 5 processes, 0 WebView2, **43.2 MB private WS**,
    110.2 MB private, 238.3 MB working set, 1.106% of one core (0.092% of all
    cores).
  - Dashboard open: 11 processes, 6 WebView2, **146.3 MB private WS**, 365.4 MB
    private, 627.1 MB working set, 8.595% of one core (0.716% of all cores).
  - Hidden after closing the window: 5 processes, 0 WebView2, **47.2 MB private
    WS**, 114.0 MB private, 252.1 MB working set, 0.258% of one core.
  - Hidden 3-minute soak: 5 processes, 0 WebView2, **53.3 MB private WS**,
    120.7 MB private, 259.3 MB working set, 1.75 CPU-seconds over 181.4 s
    (0.965% of one core / 0.080% of all cores).
  - `LiltMedia.exe` stayed at 29.2–33.6 MB working set (14.7–19.7 MB private)
    across all four states, and Node stayed at 58.3–61.6 MB working set. Hidden
    states have zero Edge processes; opening starts six and closing releases
    them all. **The 120 MB visible-window goal is still not met** (146.3 MB
    private WS, mostly Edge's six processes); the tray state is 43–53 MB private
    WS. `npm run benchmark` reproduces this table in `build/benchmark.json`.

Version **2.2.1** kept `v2.2.0`'s update checksum model: `SHA256SUMS.txt` came
from the same GitHub release, which detects corruption/mismatches but was not
an independent publisher signature. **2.4.5** adds the independently signed
update manifest; Authenticode code signing of `Lilt.exe` itself remains future
work.

Version **2.2.0** adds playback controls, a Settings tab, in-app updates and
extra protection for local data:

- **Playback controls on Now playing.** Previous, play/pause and next buttons
  work through Spotify's Windows media session, next to the seek bar. Seeking
  was rebuilt around a native `LiltMedia.exe` helper: every sample carries its
  timeline anchor, and the player ignores stale pre-seek samples until Spotify
  publishes the new position. Lyric sync no longer drifts or snaps back after
  scrubbing, and the helper uses far less memory than the old PowerShell loop.
- **Settings tab.** The tray's controls now live in the dashboard too: Start
  with Windows, pause/resume Discord presence, Reconnect Discord, Reconnect
  Spotify, Open in browser and Quit Lilt. The Discord Application ID moved here
  from Customize, first launch opens Settings with a short three-step setup,
  and a Troubleshooting panel explains what to fix. **Copy diagnostics** copies
  the live checks, paths and recent log lines. Customize is now just
  Preferences, with the explanatory clutter trimmed and the Good to know box
  removed.
- **In-app updates.** Lilt checks the latest GitHub release (`ady-exe/lilt`)
  on launch and every six hours, shows an update pill and tray notification,
  and downloads the new `Lilt.exe`. From 2.4.5 it first verifies the release's
  Ed25519-signed `SHA256SUMS.txt.sig` manifest, then checks the executable
  against `SHA256SUMS.txt`. **Restart & update** closes Lilt cleanly, swaps the
  executable through a small self-updater and reopens the new version. The
  updater never touches settings, statistics, logs or the backup folder.
- **Lighter when hidden.** Closing or minimizing Lilt hides it to the tray and
  disposes WebView2 completely, so the Edge browser/renderer processes exit.
  Reopening creates a fresh window. The tray tooltip shows the current song and
  the tray menu has Spotify playback controls and update notices.
- **Steadier recovery and data safety.** An unexpected backend exit is now
  restarted automatically (up to five attempts) without losing playback or
  data. Settings are mirrored to `Documents\Lilt Backups\config.json` (plus a
  previous local copy), and statistics are snapshotted there with SQLite
  `VACUUM INTO`. If `config.json` or `statistics.db` goes missing or gets
  damaged, the newest good copy is restored on startup. Clear statistics and
  Reset everything also clear the old safety copies so a deliberate reset stays
  reset. Launching a browser from Lilt now strips test/instance environment
  variables so a download opened from that browser can never inherit a
  temporary data folder or port.
- **Optional open-on-play.** A Settings switch can bring the Lilt window up
  by itself when a song starts.

Version **2.1.0** was a visual polish pass over the desktop app. The window
asks Windows DWM for a dark title bar tinted to match the dashboard instead of
the default white one. The tab bar has icons and a gradient pill that slides
smoothly between tabs, and stays pinned to the top with a glass background
while a page scrolls. Panels, cards, inputs and buttons were tightened; the
seven-day chart uses slim rounded gradient bars; the scrollbars and text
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

This is the open-source repository, public at
[`ady-exe/lilt-source`](https://github.com/ady-exe/lilt-source). The release
repository ([`ady-exe/lilt`](https://github.com/ady-exe/lilt)) holds the README,
guide, licence, screenshots and release downloads.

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

### Linux

Requirements: x86_64 Linux with **glibc 2.35+** (Ubuntu 22.04+, Debian 12+,
Fedora 36+ and equivalent), a running D-Bus session, the system GLib/GIO runtime
(`libglib2.0-0` on Debian/Ubuntu or `glib2` on Fedora/Arch), the **Spotify
desktop app** for Linux (MPRIS), the **Discord desktop app** for Linux (native,
Flatpak or Snap Unix-socket IPC), a default browser and `xdg-open`. For building
from source you also need Node.js 24+, `gcc`, `pkg-config` and
`libglib2.0-dev`; the MPRIS integration test additionally uses `dbus`,
`dbus-x11`/`dbus-run-session` and `python3-gi`.

```bash
npm install
npm run build:linux-media   # builds build/lilt-media (GCC + GIO)
npm start                   # browser dashboard; finds build/lilt-media automatically
npm run package:linux       # builds dist/Lilt-linux-x64.tar.gz (Linux only)
npm run test:linux-helper   # optional: mock MPRIS test; run under dbus-run-session
lilt --doctor               # after installing: check helper, D-Bus/MPRIS, Discord, browser
```

Unpack `dist/Lilt-linux-x64.tar.gz`, then run `./install.sh` and start `lilt`
(no root needed; it installs to `~/.local/share/lilt`, links
`~/.local/bin/lilt` and adds a desktop entry). You can also run `./lilt` from
the unpacked folder. On Linux Lilt opens the dashboard in your browser; the
Windows tray, mini-player, track notifications, global shortcuts and in-app
self-updater are not included. `lilt --stop` stops a background instance and
Settings → Desktop app → **Start with Linux** writes an XDG autostart entry.
See `scripts/linux/README-linux.txt` (included in the tarball) for the user
steps and troubleshooting.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `LILT_PORT` | `43820` | Dashboard port. The desktop launcher falls back to the next free port when 43820 is taken, unless `LILT_PORT` is set explicitly. |
| `LILT_DATA_DIR` | `%APPDATA%\Lilt` (Windows), `~/.config/lilt` (Linux) | Where `config.json`, `statistics.db`, `lilt.log`, `host.log` and `data-version.json` live. |
| `LILT_BACKUP_DIR` | `Documents\Lilt Backups` / `~/.config/lilt-backups` (beside the data folder for an explicit/custom `LILT_DATA_DIR`) | Safety copies of `config.json` and `statistics.db` (plus a previous config copy). |
| `LILT_UPDATE_DIR` | `%LOCALAPPDATA%\Lilt\updates` (Windows) | Downloaded, checksum-verified update executables waiting to be installed. |
| `LILT_EXE_PATH` | wrapper path (Linux) / host exe (Windows) | Executable invoked by the Linux XDG autostart entry; set by the packaged `lilt` launcher. |
| `LILT_MEDIA_HELPER` | `lilt-media` beside the binary (Linux) / extracted helper (Windows) | Override the native media helper path. |
| `LILT_NO_OPEN` | unset | Set to `1` to stop dev mode opening a browser; the desktop launcher starts hidden in the tray instead. |
| `LILT_UPDATE_CHECK` | unset | Set to `1` by the desktop host to enable automatic update checks. |
| `LILT_UPDATE_API_URL` | GitHub Releases API | Override for local updater testing (serves the same release JSON shape). |
| `LILT_INSTANCE_SUFFIX` | unset | Development/testing only: suffixes the single-instance mutex/events, WebView2 profile, update folder and (when hosted) data/backup folders so a test build runs beside an installed Lilt. |
| `CHROME_PATH` | auto-detected | Browser used by `scripts/icon.mjs`. |

Desktop launcher flags for `Lilt.exe`: `--tray` (or `--no-open`) starts hidden in
the tray, `--browser` starts in the tray and opens the dashboard in your default
browser instead of the embedded window, `--quit` asks a running Lilt to quit
cleanly, `--startup on|off` updates the per-user Start with Windows entry (used
by the Settings tab), and `--apply-update <oldPid> --update-target <path>` is
the internal self-updater entry used by the downloaded `Lilt.exe`. A second
normal launch just brings the existing Lilt window to the front (single
instance).

Linux launcher flags: `lilt` starts Lilt and opens the dashboard (or opens the
running dashboard), `--no-open` starts it in the background without a browser
(used by XDG autostart), `--stop`/`--quit` asks the running instance to stop
cleanly, `--doctor` checks the Linux helper, D-Bus/MPRIS, Discord IPC, browser
opener and autostart, and `--version`/`--help` print information. `--browser`
and `--tray` are Windows-host flags; the Linux package always runs the browser
dashboard.

## Checks

```powershell
npm run typecheck  # tsc --noEmit (strict, erasableSyntaxOnly, verbatimModuleSyntax)
npm test           # 213 tests in 25 files, no network or real Discord/Spotify needed
npm run check      # both
npm run package    # Windows: builds dist/Lilt.exe (+ SHA256SUMS.txt, LICENSE.txt, THIRD-PARTY-NOTICES.txt)
npm run package:linux  # Linux: builds build/lilt-media and dist/Lilt-linux-x64.tar.gz
npm run build:linux-media  # Linux helper only (gcc, pkg-config, libglib2.0-dev)
npm run sign-release  # signs dist/SHA256SUMS.txt with the Ed25519 release key
npm run benchmark  # optional Windows real-process RAM/CPU run (needs dist/Lilt.exe and the Spotify desktop app)
npm run widget-benchmark  # optional mini-player/notification leak and stress run (accepts --cycles, --soak-seconds, --track-changes, --isolated-desktop)
```

Tests use Node's built-in runner, fake or mocked timers, fake `fetch` functions,
fake playback sources and child processes, temporary data folders and local named
pipes/sockets that imitate Discord's IPC. `test/artworkPolicy.test.ts` also
compiles and runs the real C# `ArtworkPolicy` tests with the .NET Framework
compiler on Windows, so those checks run in CI too. On Linux,
`test/linux/mpris-helper-test.mjs` runs the compiled `lilt-media` helper against
a Python mock MPRIS service under `dbus-run-session`;
`test/linux/package-smoke.mjs` starts the packaged binary, checks its local API
and `--doctor`, and stops it; `test/linux/install-test.mjs` exercises
`install.sh`, `lilt --version`, autostart toggling, `--stop` and
`uninstall.sh`. Nothing touches a real Spotify account, a real media session or
a running Discord client. `.github/workflows/check.yml` runs both Windows and
Ubuntu jobs for pushes and pull requests (and uploads the Linux package artifact
on `main` and version tags). The Ubuntu job runs on **ubuntu-22.04**, installs
`build-essential`, `pkg-config`, `libglib2.0-dev`, `dbus`, `dbus-x11`,
`python3-gi` and `gir1.2-glib-2.0`, and verifies that `lilt-media` and
`lilt-bin` require no GLIBC symbol newer than 2.35. `.editorconfig` keeps line
endings/spacing consistent between editors. `CONTRIBUTING.md` and `SECURITY.md`
cover contributions and private reports.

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
3. Build and publish the Linux package. On Linux (or the Ubuntu 22.04 CI job,
   which uploads `Lilt-linux-x64` as an artifact and checks the GLIBC 2.35
   ceiling), run `npm run package:linux` to
   produce `dist/Lilt-linux-x64.tar.gz`. The Linux helper test and package smoke
   test run there too. Add the tarball's hash line (from
   `dist/Lilt-linux-x64.tar.gz.sha256`) to `dist/SHA256SUMS.txt` next to
   `Lilt.exe` before signing.
4. `npm run sign-release` to write `dist/SHA256SUMS.txt.sig` using the release
   key embedded in `src/updateSigningKey.ts`. The signed manifest covers both
   `Lilt.exe` and `Lilt-linux-x64.tar.gz`.
5. Update `README.md`, `guide.md` and `docs/` screenshots, then commit and tag the
   source repo, e.g. `git tag v2.5.1`.
6. Copy the public files to the release repository working copy
   (`..\lilt-public`), commit and push it, then create the GitHub release
   `v2.5.1` there and upload `dist/Lilt.exe`, `dist/Lilt-linux-x64.tar.gz`,
   `dist/SHA256SUMS.txt`, `dist/SHA256SUMS.txt.sig`, `dist/LICENSE.txt` and
   `dist/THIRD-PARTY-NOTICES.txt`.

### Release signing

`SHA256SUMS.txt.sig` is a small JSON manifest (`version: 1`,
`algorithm: "ed25519"`, `file: "SHA256SUMS.txt"`, `keyId`, `signature`) whose
signature covers the exact bytes of `SHA256SUMS.txt`. The app embeds the public
key and key id in `src/updateSigningKey.ts` and rejects unsigned, tampered or
wrong-key manifests before reading the checksum. The matching private key lives
at `~/.lilt/release-signing-key.pem` (or `LILT_RELEASE_KEY`), outside the repo;
back it up safely. `scripts/release-keygen.mjs` creates a new Ed25519 key pair
when rotating, and `scripts/sign-release.mjs` refuses to sign with a key that
does not match the embedded key id. Losing the private key means old installs
cannot verify updates signed with a new key — plan rotations before that
happens. `Lilt.exe` is still not Authenticode-signed; that requires a code-signing
certificate and is separate from the signed update manifest.

The packaged `dist/Lilt.exe` is a small C# desktop host with an embedded Node 24
backend (single-executable SEA, about 88 MB), the native `LiltMedia.exe` media
helper and the WebView2 SDK loader, about 88 MB in total. It needs no install, no Node and no administrator rights on the
target machine; it uses the .NET Framework and Edge WebView2 Runtime included
with Windows 10/11 and extracts its runtime files to
`%LOCALAPPDATA%\Lilt\app\<version>` on first launch.

To hand over a source archive, use `git archive --format=zip -o ..\lilt-source.zip HEAD`
or otherwise include only tracked files. Don't zip the working folder directly:
`node_modules/` (dev tooling) and `.git/` are not source and add hundreds of
megabytes.

## How it works

```
 Spotify desktop app ── Windows media session (SMTC)
        │
        v
 LiltMedia.exe (native C# helper) ◀── stdin commands ── NativeMediaProcess
   polls every 200 ms; samples include raw timeline anchors and controls;
   stdin: playPause / next / previous / seek <ms>
        │ JSON lines on stdout
        v
 NativeMediaProcess ──▶ LocalPlayer (seek guard + jump filter + clock)
                             │ SmtcSample
                             v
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
                         ▲                                   │
                         └──── host polls /api/host ─────────┘  (tray track/controls, mini-player, track toast,
                                                                global shortcuts, open-on-play, quit request,
                                                                update download/install plan)
```

**Desktop shell (`src/desktop/`).** The shipped `Lilt.exe` is a native Windows
host (C# 5 / .NET Framework WinForms compiled with the built-in `csc.exe` as a
`winexe`, so there is no console subsystem).
- `Program.cs` takes a per-user single-instance mutex (`Local\LiltDesktopApp`).
  A second launch signals the running instance's show event (`--quit` signals
  its quit event) and exits. Before the mutex it handles `--startup on|off`
  (writes the per-user `Run` entry) and `--apply-update <oldPid>
  --update-target <path>` (the downloaded exe runs `SelfUpdater.ApplyUpdate`,
  waits for the old process, swaps itself in and starts Lilt again; if
  `File.Replace` is unavailable it moves the old exe aside to `Lilt.exe.old`,
  moves the new copy in and restores the old exe if that fails, never deleting
  the only good copy, and it launches the exe with `UseShellExecute = false` so a
  read-only/locked install folder can still restart). It extracts
  the embedded files to `%LOCALAPPDATA%\Lilt\app\<version>` (`LiltBackend.exe`,
  `LiltMedia.exe`, the WebView2 DLLs), refreshes them when the host executable is
  newer than the extracted copy (so rebuilt same-version test builds update too),
  removes older version folders, then hooks `AssemblyResolve` and
  `CoreWebView2Environment.SetLoaderDllFolderPath`. If `Lilt.exe` was launched
  directly by a web browser (for example running a fresh download from the
  browser's downloads bubble), it first clears `LILT_*` and `WEBVIEW2_*`
  variables the browser may have inherited from a development/test parent, so
  the copy always opens the real data folder and port instead of a temporary
  test one. The manifest declares `asInvoker` (no UAC prompt) and per-monitor
  DPI awareness.
- `LiltApplication.cs` owns the tray icon and lifetime. `PortChooser` uses
  `LILT_PORT` when set, otherwise 43820 or the next free port
  (`PortChooser.DefaultPort`..+40). `BackendService` starts
  `LiltBackend.exe --no-open` with `CreateNoWindow`, redirected pipes and
  `LILT_PORT`, `LILT_NO_OPEN=1`, `LILT_PARENT_PID`, `LILT_HOSTED=1`,
  `LILT_DESKTOP_HOST=1`, `LILT_UPDATE_CHECK=1`, `LILT_EXE_PATH`,
  `LILT_UPDATE_DIR`, `LILT_MEDIA_HELPER`, `NODE_OPTIONS=--max-old-space-size=80`
  (and, for isolated instances, a local backup folder next to the test data),
  then polls `/api/health` for up to 20 s.
  The tray menu has **Open Lilt**, the current song as a clickable top item, and
  direct **Play/Pause**, **Next track** and **Previous track** items
  (`POST /api/playback/control`), then **Pause/Resume Discord presence**
  (`POST /api/presence/pause`), checkable **Compact mini-player** and
  **Track-change notifications** items (they save `miniPlayer` /
  `notifyTrackChange` through `POST /api/config`), **Reconnect Discord**,
  **Open in browser**, **Start with Windows** (per-user `HKCU\...\Run` value
  `"<exe>" --tray`, no admin), **Check for updates...** (opens Settings; changes
  to "Update available: Lilt X") and **Quit Lilt**. A left click on the tray
  icon opens Lilt and a right click opens this menu.
  `--tray`/`--minimized`/`--no-open`/`LILT_NO_OPEN=1` start hidden (the
  WebView2 window is created lazily on first Open), `--browser` opens the
  default browser and stays in the tray. Quit posts `/api/app/stop`, waits up
  to 6 s for the backend to exit, and only then kills it. A timer polls
  `/api/host` for the tray tooltip, track item and playback buttons, presence
  state, `openOnPlay`, the optional mini-player, track-change notifications and
  global shortcuts, dashboard quit requests (`quitRequested` ->
  ExitApplication), update balloons, and `update.installRequested` (fetch
  `/api/update/plan`, launch the downloaded exe with `--apply-update <pid>
  --update-target <currentExe>`, then exit). A shortcut that cannot be
  registered (already owned by another app) is skipped with a tray balloon and
  a `host.log` line; the remaining shortcuts still work.
  When the backend exits unexpectedly the host restarts it automatically up to
  five times (1.2 s then 2.5 s apart), reloads the window and shows a balloon;
  after five failures it asks the listener to open Lilt. It also handles
  Windows shutdown/logoff (`SessionEnding`, `CloseReason.WindowsShutDown`) by
  stopping the backend first, and appends diagnostics to `host.log`.
- `BrowserWindow.cs` is the actual window: WebView2 docked in a dark form with
  the Lilt icon and title, sized to 1180x860 (clamped to the work area), using
  `%LOCALAPPDATA%\Lilt\WebView2` (or `WebView2-<suffix>` for isolated test
  instances) as the WebView2 user-data folder. On handle creation it calls
  `DwmSetWindowAttribute` for immersive dark mode (20, falling back to 19) and,
  on Windows 11, dark caption/text/border colours (35/36/34) matched to the
  dashboard. Closing (X, Alt+F4, programmatic close) or minimizing hides the
  window and tells the host, which disposes the form and its WebView2 control
  120 ms later so Edge's processes exit; reopening creates a fresh window and
  reloads the dashboard. Only an explicit quit or Windows shutdown closes it
  for good. WebView2 gets lean startup flags (no background networking,
  component updates, sync or first-run) plus `--single-process --disable-gpu` so
  the local dashboard runs in one software-rendered browser process (2.3.0's
  visible-window memory target; see the tradeoff note above), while keeping
  SmartScreen enabled (the 2.2.0 `msSmartScreenProtection` feature override was
  removed in 2.2.1 and no Chromium feature is disabled), plus any extra
  arguments from `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` for diagnostics. Links that ask for a
  new window or leave the local origin are cancelled and opened in the default
  browser through `ShellOpen`. If the WebView2 Runtime is missing or
  initialization fails, `LiltApplication` falls back to opening the dashboard
  in the default browser (the tray keeps working) and explains how to install
  the runtime. For local testing only, `LILT_INSTANCE_SUFFIX` adds a suffix to
  the single-instance mutex/events, WebView2 profile and update folder, so a
  test build can run beside an installed Lilt.
- `HostSupport.cs` holds `HostLog`, the tiny HTTP client, `PortChooser`,
  `StartupRegistry`, `MiniJson` helpers (including `GetDouble` for playback
  positions), `ShellOpen` (opens URLs through
  `cmd /c start` with all `LILT_*`/`WEBVIEW2_*` variables stripped so a browser
  opened from a test instance can never pass a temporary data folder or port on
  to a downloaded Lilt), `SelfUpdater` (rollback-safe exe swap: `File.Replace`
  first, then move-old-aside/install/restore fallback; the previous exe is kept
  as `Lilt.exe.old` if a locked folder prevents every attempt) and
  `BackendService`.
- `HostWidgets.cs` holds the optional 2.4.x widgets, all native WinForms/GDI+
  in the host process:
  - `HostSnapshot` parses the extra `/api/host` fields (`artworkUrl`,
    `positionMs`, `durationMs`, `controls`, `miniPlayer`,
    `notifyTrackChange`, `accent`, and the five `shortcuts`).
  - `AccentPalette` mirrors the five Customize accent colours
    (`coral`/`violet`/`mint`/`amber`/`sky`, with the coral default) for the
    native widgets.
  - `ArtworkLoader` downloads cover art over HTTPS only (5 s timeouts, 6 MB cap,
    TLS 1.2, manual HTTPS-only redirects up to three hops), checks dimensions
    from PNG/GIF/BMP/JPEG headers before GDI+ decodes them (with a post-decode
    fallback), rejects images over 4096 px on either side or 16 million pixels,
    scales it once to a 192×192 square and keeps an 8-entry LRU cache. Evicted
    entries are disposed, callers get owned clones (`TakeCachedCopy`) that the
    widgets dispose when replaced or closed, and failed URLs live in a bounded
    64-entry set that expires after 5 minutes. Results are marshalled back to the
    UI thread through a hidden `Control`. The pure rules live in
    `ArtworkPolicy.cs` (`ArtworkPolicy` and `ArtworkFailureCache`) and are unit
    tested by C# tests in CI.
  - `MiniPlayerForm` is one borderless, always-on-top, custom-painted window
    (384×140 logical pixels, DPI-scaled) with a 250 ms repaint timer only while
    visible and playing. Windows 11 rounds it through DWM (no outline stroke);
    older systems that ignore the corner preference fall back to a rounded
    region. It draws a 96×96 cover (cover-cropped in a rounded clip with a soft
    shadow), an accent-dot eyebrow, 17 px title, 12.5 px artist, centred
    transport controls (a 34 px play/pause circle between 26 px previous/next
    buttons), and an elapsed / total time row around a progress bar that spans
    the text column and fills the exact played fraction. Everything is tinted
    with the `AccentPalette` from the host snapshot, so it matches
    Customize → Appearance. The handle is created before placement so the card
    always fits inside the working area. Dragging moves the window; clicking
    the track opens Lilt; **×** hides it and posts `{"miniPlayer":false}`. There
    are no child controls and no timers when hidden.
  - `TrackToast` is a second custom-painted window (368×96) for track-change
    notifications, also tinted with the chosen `AccentPalette`: 6 s auto-close
    timer, 72 px artwork, accent-dot eyebrow, title, artist and a rounded accent
    line, `WS_EX_NOACTIVATE`/`WS_EX_TOOLWINDOW`, `ShowWithoutActivation`,
    topmost, and lifted above the mini-player when that is visible. Clicking
    opens Lilt.
  - `HotkeyManager` is a message-only `NativeWindow` that registers the
    configured `Ctrl+Alt+<key>` combos with `RegisterHotKey` using
    `MOD_CONTROL | MOD_ALT | MOD_NOREPEAT`, maps `WM_HOTKEY` ids back to actions
    (play/pause, next, previous, show/hide window, toggle Discord presence)
    and unregisters everything on config change, backend shutdown and exit.

1. **Local playback** (`src/media/Program.cs`, `src/local/media.ts`, `src/local/smtc.ts`, `src/local/player.ts`)
   - `LiltMedia.exe` (`src/media/Program.cs`) is a tiny native C# helper (WinRT
     SMTC projection, no PowerShell). The backend starts it once with `--poll 200
     --parent <pid>` and talks to it over stdin/stdout. It reads
     `GlobalSystemMediaTransportControlsSessionManager`, picks the session whose
     `SourceAppUserModelId` contains `spotify`, and prints one compact JSON
     sample per poll: title/artist/album, state, current `positionMs`,
     `durationMs`, raw `rawPositionMs`, `timelineUpdatedAt`, `sampledAt` and
     which transport `controls` Spotify reports. It adds the age of
     `TimelineProperties.LastUpdatedTime` to `Position` while playing (subtracting
     `StartTime` and clamping to the track), so `positionMs` is the real position
     at the sample. Status handling: `Stopped`/`Closed` and missing title/artist
     produce `found: false`; ad titles/artists become `ad`; other states become
     `paused`; a fresh session lookup finds Spotify after a restart. Commands on
     stdin (`playPause`, `next`, `previous`, `seek` with `positionMs`) are
     answered with `{ ok, id, done }`/`{ ok:false, id, error }`. Closing stdin
     ends the helper, and it also checks its parent PID, so it cannot be left
     behind if the backend dies. Because WinRT session/media objects are
     runtime-callable wrappers whose native buffers wait for finalizers and this
     process has a tiny managed heap, the helper runs `GC.Collect` +
     `WaitForPendingFinalizers` every 25 polls (about 5 s at the 200 ms poll); without that it grew
     roughly 1 MB/s (100 MB+ in 45 minutes), with it the helper stays around
     30 MB working set for a whole session.
   - `NativeMediaProcess` (`src/local/media.ts`) buffers stdout JSON, matches
     command replies by id (with a timeout), restarts the helper after a crash,
     and exposes `seek`/`control`. `LiltApp` picks it when `LILT_MEDIA_HELPER`
     exists; otherwise (source/dev runs or tests) `SmtcProcess` uses the old
     PowerShell polling/one-shot scripts in `src/local/smtc.ts` as a fallback.
     `parseSmtcLine` handles both shapes (`ready`, `error`, `sample`, plus
     optional timeline fields/controls); `updateFromSample` maps a sample to a
     `PlayerUpdate`. The PowerShell fallback still reads the same SMTC data at
     250 ms, restarts after 1.5 s, and has one-shot seek/control scripts.
   - `LocalPlayer` stamps each sample: transport delay (`nowEpoch − sampledAt`,
     clamped to 0–5000 ms) is subtracted from the monotonic arrival time to get
     `measuredAt`; ads become `{ kind: 'ad' }`, not-found/stopped become
     `{ kind: 'nothing' }`, and `{ detected, error }` is kept for the dashboard.
     It also owns the robust playback clock: every accepted sample records its
     timeline anchor (`title|artist|duration|rawPositionMs|timelineUpdatedAt`).
     A normal anchor refresh or a small difference from the predicted position
     is accepted; an unexplained jump only passes after two agreeing samples.
     After an in-app seek it emits the target position immediately and arms a
     2.5 s guard: samples that still carry the old anchor and sit far from the
     target are ignored until Spotify publishes the new position. Lyrics,
     progress and Discord timestamps therefore stay locked to the song even
     while scrubbing, and a paused timeline correction (Windows occasionally
     revises a frozen position) is adopted straight away.
   - Seeking uses the same helper as polling: `LocalPlayer.seek` sends a `seek`
     command, checks `Controls.IsPlaybackPositionEnabled`, computes
     `StartTime.Ticks + positionMs * 10000` and calls
     `TryChangePlaybackPositionAsync`. `control` sends `playPause`/`next`/
     `previous` (`TryTogglePlayPauseAsync`, `TrySkipNextAsync`,
     `TrySkipPreviousAsync`). Both resolve only when Spotify answers and reject
     with a friendly error otherwise; `LocalPlayer.restart` (Reconnect Spotify)
     stops and relaunches the helper.
   - `Track.id` is `smtc:<artist>|<title>` (SMTC exposes no track ID), `kind` is
     `track`, `url` starts as a Spotify **search** URL (`open.spotify.com/search/<artist title>`)
     until the Spotify page lookup resolves the track's actual page, and
     `artworkUrl` starts empty for the artwork lookup. Each snapshot also carries
     `controls` (`playPause`, `next`, `previous`, `seek`) for the dashboard's
     transport buttons.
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
   **Safety copies:** `Store` mirrors the newest settings to
   `<backupDir>\config.json`, keeps the previous mirror as `config.prev.json`
   and copies the previous main file to `config.json.bak`; `loadConfig` checks
   main, newest mirror, local `.bak` and previous mirror in that order and heals
   a missing or damaged main file. `StatisticsService` receives `backupDir`,
   snapshots with `VACUUM INTO` at startup, every 30 s while a song plays, and
   whenever a play ends (keeping `statistics.prev.db`), and restores the newest
   snapshot when `statistics.db` is missing or unreadable (the damaged file is
   kept as `statistics.db.damaged-<time>`). `clear()` refreshes the backup to
   the empty database and removes the previous generation; Reset everything
   calls `Store.clearConfigHistory()`, so intentional resets never come back,
   while an uninstall-like deletion of the data folder still restores the
   latest safety copies on the next launch.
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
     and is the runtime-only Pause/Resume Discord presence switch shared by the
     tray and Settings; it is never saved, makes `computeDesired` clear the
     activity and appears as `presence.paused` in state and a `Paused`
     diagnostic. `POST /api/playback/control` takes `{ "action": "playPause" |
     "next" | "previous" }` and calls `LiltApp.controlPlayback` ->
     `LocalPlayer.control` (HTTP 400 with Spotify's message on failure).
     `POST /api/spotify/reconnect` restarts the media helper. `POST /api/startup`
     takes `{ "enabled": boolean }` and writes the per-user `Run` entry via the
     host's `--startup` switch; `StartupSetting` reads the same registry value
     (cached briefly) so the tray and Settings agree. `POST /api/update/check`,
     `/api/update/download`, `/api/update/install` and `/api/update/cancel-install`
     drive `UpdateService`: `check` fetches
     `https://api.github.com/repos/ady-exe/lilt/releases/latest`, compares
     semantic versions and stores release notes/URL; `download` fetches the
     release's `SHA256SUMS.txt`, verifies its Ed25519 `SHA256SUMS.txt.sig`
     manifest with the embedded key, fetches `Lilt.exe` (streamed with a 10 min
     timeout, progress 0–100), checks the SHA-256 and a minimum size, and stores
     the verified file in `LILT_UPDATE_DIR` as `Lilt-<version>.exe`; `install`
     marks it `installing` and `GET /api/update/plan` returns
     `{ version, file, sha256 }` for the host; `cancel-install` puts the button
     back with an error. Automatic checks run on the desktop host when
     `LILT_UPDATE_CHECK=1` (3 s after start, then every 6 h, controlled by
     `autoUpdateCheck`). `GET /api/host` returns the small host snapshot
     (`version`, playing/isPlaying/title/artist, `artworkUrl`, `positionMs`,
     `durationMs`, transport `controls`, `presencePaused`, `openOnPlay`,
     `miniPlayer`, `notifyTrackChange`, the five `shortcuts`, `quitRequested`,
     update available/ready/installRequested). `POST /api/app/quit`
     sets `quitRequested` when hosted (`LILT_HOSTED=1`) so the tray host exits;
     standalone it schedules `onQuitRequested` (the same clean shutdown as
     Ctrl+C). `POST /api/app/stop` always schedules the service's own shutdown
     and is what the host's Quit path uses after asking the backend to stop.
     `main.ts` also polls `LILT_PARENT_PID` when it was launched by the desktop
     host and shuts down cleanly if that window disappears (even on a crash).

### Data folder

| File | Contents |
| --- | --- |
| `config.json` | Discord Application ID and preferences: `cardLayout` (`lyric` \| `song`, default `lyric`), `statusDisplay` (`song` \| `lyric` \| `app`, default `lyric`; legacy `details`/`state`/`name` are migrated on load), `statistics` (default `true`), `autoUpdateCheck` (default `true`), `openOnPlay` (default `false`), `accent` (`coral` default \| `violet` \| `mint` \| `amber` \| `sky`), `density` (`comfortable` default \| `compact`), `animateArtwork` (default `true`), `reducedMotion` (default `false`), `miniPlayer` (default `false`), `notifyTrackChange` (default `false`), `shortcuts` (`playPause`, `next`, `previous`, `toggleWindow`, `togglePresence`; each `""` off or `Ctrl+Alt+<key>`, no duplicates) and the display/lyric options. A missing or damaged file is healed from the newest safety copy. |
| `config.json.bak` | Previous main config, written on every save. |
| `statistics.db` | Optional local listening statistics: SQLite schema 1 (`plays` rows with track/artist keys, title, artist, album, `artwork_url`, duration, start/end time, listened ms and a completed flag). Older databases without `artwork_url` get the column added on open (`ALTER TABLE ... DEFAULT ''`), so schema 1 is unchanged. Written continuously, so it survives crashes, restarts and replacing `Lilt.exe`. Off means no new rows; `statistics` in the config holds the switch. Never uploaded. Delete while Lilt is stopped (or use Clear statistics) to reset. A missing or unreadable file is restored from the safety copy; damaged files are kept aside as `statistics.db.damaged-<time>`. |
| `data-version.json` | `{ "statisticsSchema": 1 }` — a small marker of the data format written for future upgrades. A newer `statistics.db` schema (from a newer Lilt) is reported in Diagnostics and left untouched instead of being overwritten. |
| `lilt.log` | Local plain-text diagnostic log; rotates to `lilt.log.old` past 512 KB. It records startup messages, the songs Lilt sees (`Now playing: artist — title`), play/pause, lookup results and settings changes, so it can amount to a local listening history. The dashboard's Diagnostics card shows the newest lines. It is never uploaded and can be deleted while Lilt is stopped (or emptied with Clear logs). |
| `host.log` | Small desktop-window log (`host.log.old` past 256 KB): launch flags, chosen port, background-service start/exit, WebView2 fallback, tray actions, mini-player open/close, track-change notifications and global-shortcut registration results. Written by the C# host; removed by Clear logs and never uploaded. |
| `secrets.json` | **No longer used.** Lilt 1.0 stored Spotify tokens here; `Store` deletes any leftover file on launch. |

The desktop host also uses `%LOCALAPPDATA%\Lilt` as a disposable application
cache: `app\<version>\` holds the extracted backend, `LiltMedia.exe` and
WebView2 DLLs (old version folders are removed on the next launch), `WebView2\`
is the WebView2 browser profile and `updates\` holds downloaded, verified
update executables. Deleting it while Lilt is stopped is safe; the next launch
extracts the files again. User data stays in `%APPDATA%\Lilt` (or
`LILT_DATA_DIR`), and its safety copies live in `Documents\Lilt Backups`
(`config.json`, `config.prev.json`, `statistics.db`, `statistics.prev.db`; or
`LILT_BACKUP_DIR`). Uninstalling Lilt or deleting its executable does not touch
either folder; **Reset everything** and **Clear statistics** update the
backups too. The running desktop instance holds the safety copies and the
update folder beside an isolated test data folder when `LILT_DATA_DIR` is set.

### Dashboard API

| Route | Purpose |
| --- | --- |
| `GET /` | Dashboard page. |
| `GET /api/health` | Identity check: `{ "app": "lilt", "version": "..." }`. Used when the dashboard port is already taken. |
| `GET /api/state` | Full dashboard state (`version`, `dataDir`, `logPath`, `statisticsPath`, `backupDir`, `config`, `spotify: { detected, error }`, `discord`, `presence` including `minIntervalMs`, `nextAllowedAt`, `artworkDeferred` and `paused`, `absence`, `nowPlaying` with resolved track URL and transport `controls`, `discordPreviews[cardLayout][statusDisplay]` for all six combinations, `statistics` from `statistics.db`, `diagnostics` checks plus the newest log lines, `startup: { available, enabled }` and `update` state). Never includes secrets. |
| `GET /api/host` | Small host snapshot polled by the desktop shell: version, current title/artist and playing flags, `artworkUrl`, `positionMs`, `durationMs`, transport `controls`, `presencePaused`, `openOnPlay`, `miniPlayer`, `notifyTrackChange`, `accent`, the five `shortcuts`, `quitRequested`, and update `{ available, version, ready, installRequested }`. |
| `GET /api/update/plan` | While an install is requested, returns `{ version, file, sha256 }` for the host's self-updater; 404 otherwise. |
| `POST /api/config` | Validate and apply a partial settings patch; reconnect Discord when its ID changes, toggle statistics recording, refresh the update-check schedule when `autoUpdateCheck` changes, and merge/validate appearance, mini-player, notification and `shortcuts` settings (rejecting malformed or duplicate shortcuts). |
| `POST /api/playback/seek` | Jump to `positionMs` in the current track; returns the updated state. |
| `POST /api/playback/control` | `{ "action": "playPause" \| "next" \| "previous" }`: control Spotify through the media helper; returns the updated state or 400 with Spotify's error. |
| `POST /api/spotify/reconnect` | Restart the media helper (Reconnect Spotify). |
| `POST /api/startup` | `{ "enabled": boolean }`: update the per-user Start with Windows entry via the host's `--startup` switch; returns the updated state. |
| `POST /api/update/check` | Check GitHub Releases now (manual "Check for updates"); returns the updated state. |
| `POST /api/update/download` | Download and SHA-256-verify the new `Lilt.exe`; returns the updated state (`ready` when done). |
| `POST /api/update/install` | Mark the verified update for installation; the host swaps the exe and restarts Lilt. |
| `POST /api/update/cancel-install` | Host tells the service the updater could not start; puts the update back to `ready` with the error shown. |
| `POST /api/data/reset` | `{ "scope": "statistics" \| "logs" \| "everything" }`: clear saved plays, empty the log, or both plus default settings; returns the updated state. Intentional clears also refresh/remove safety copies. |
| `POST /api/presence/test` | Show a "listening to Lilt" test activity for 8 s. |
| `POST /api/presence/pause` | `{ "paused": boolean }`: runtime-only switch shared by tray and Settings that clears/restores Discord presence without stopping Lilt or touching settings. Returns the updated state. |
| `POST /api/discord/reconnect` | Drop and re-open the Discord pipe (tray item and Settings button). |
| `POST /api/app/quit` | Dashboard Quit: when hosted, sets `quitRequested` so the tray host shuts Lilt down cleanly; standalone, stops the service cleanly (statistics flushed, Discord activity cleared, server stopped, log closed). Replies `{ "ok": true }`. |
| `POST /api/app/stop` | Internal host/script stop: immediately schedules the service's clean shutdown. |

## Source map

| Path | What it does |
| --- | --- |
| `src/main.ts` | Background service entry point: `--version`/`--help`/`--stop`/`--quit`/`--doctor` CLI, data folder, logger, bundles the UI files as text, starts `LiltApp` (with `onQuitRequested` wired to a clean shutdown), opens the browser in dev mode, probes a busy port to tell a running Lilt from another program, watches `LILT_PARENT_PID` when launched by the desktop host, and handles Ctrl+C/SIGTERM. |
| `src/doctor.ts` | `lilt --doctor`: checks the platform, Linux media helper, D-Bus session, live MPRIS helper probe, Discord IPC sockets (native, Flatpak, Snap, /tmp), browser opener and autostart; prints `[ok]`/`[warn]`/`[error]` lines. |
| `src/app.ts` | `LiltApp`: wires everything together, owns dashboard state and the host snapshot, the 100 ms presence tick, lyric/artwork/Spotify page loading and retry rules, the six dashboard previews, statistics and backup folder wiring, diagnostics, artwork deferral, seek + playback controls, Spotify reconnect, Start with Windows, update check/download/install/cancel, local data resets, runtime presence pause, and backend methods (`requestQuit`/`requestStop`). |
| `src/update.ts` | `UpdateService`: GitHub latest-release check (semver comparison, friendly rate-limit/network errors), Ed25519-signed `SHA256SUMS.txt.sig` manifest verification, streamed download with progress, `SHA256SUMS.txt` verification, ready install plan for the host, cancel-install, auto-check scheduling (startup + every 6 h). Never touches user data. |
| `src/updateSigningKey.ts` | Embedded Ed25519 public key and key id for update manifest verification; the private key lives outside the repo. |
| `src/startup.ts` | `StartupSetting`: Windows reads the per-user `Run` entry via `reg.exe` and changes it through the host's `--startup on\|off`; Linux reads/writes the XDG autostart file `~/.config/autostart/lilt.desktop` (with desktop-entry argument escaping). |
| `src/parent.ts` | `isProcessAlive(pid)`: process-existence check used by the background service to notice its desktop window is gone (`process.kill(pid, 0)`). |
| `src/media/Program.cs` | Native Windows `LiltMedia.exe`: low-memory C# WinRT helper for SMTC sampling (200 ms, timeline anchors + controls), stdin commands (`playPause`, `next`, `previous`, `seek`, `quit`), stdout JSON responses, parent check, and a brief GC/finalizer pass every 25 polls (about 5 s) so native WinRT wrappers do not accumulate. |
| `src/media/linux/LiltMedia.c` | Native Linux `lilt-media`: C/GIO MPRIS helper. Finds Spotify's `org.mpris.MediaPlayer2.*` bus name, polls `org.mpris.MediaPlayer2.Player` (200 ms) for status, metadata, position and capabilities, prints the same JSON sample protocol, and handles `playPause`/`next`/`previous`/`SetPosition`/`quit` commands over stdin. Exits with its parent. |
| `src/local/media.ts` | `NativeMediaProcess`: spawns/restarts `LiltMedia.exe` (Windows) or `lilt-media` (Linux), parses samples, matches command replies by id with timeouts, rejects pending commands on helper failure; platform name is configurable for status messages. |
| `src/local/smtc.ts` | Embedded PowerShell fallback scripts (poll, one-shot seek/control), JSON line parsers (`parseSmtcLine` with optional timeline/controls, `parseSmtcSeekLine`, `parseSmtcActionLine`), sample → `PlayerUpdate` mapping, initial Spotify search URL builder. |
| `src/local/player.ts` | `SmtcProcess` (Windows PowerShell fallback), `findLinuxMediaHelper`, `defaultPlaybackSource` (SMTC/MPRIS helper selection; clear unavailable message on unsupported platforms), `LocalPlayer` (transport-delay stamping, timeline-anchor clock, seek guard, two-sample jump filter, controls, restart), `PlaybackSource` interface for tests. |
| `src/artwork.ts` | Deezer + iTunes Search API lookup, strict `pickDeezerArtwork`/`pickArtwork` matchers (their `titleMatchTier`/`artistMatches` helpers are shared with the Spotify page lookup), `ArtworkService` LRU cache. |
| `src/spotifyLink.ts` | Keyless Spotify track page lookup: strict `pickDeezerTrack` match on Deezer, BiniLink ISRC / Deezer ID resolution (`pickSpotifyTrackId`, `lookupSpotifyTrackUrl`), `SpotifyLinkService` LRU cache. |
| `src/types.ts` | Shared types: `Track`, `PlaybackSnapshot`, `PlayerUpdate`, `SpotifyStatus`, `DiscordStatus`, lyrics results. |
| `src/config.ts` | Defaults, `normalizeConfig` (with legacy `details`/`state`/`name` status-display migration), `validateConfigPatch`, `STATUS_DISPLAY_VALUES`/`StatusDisplay`, `CARD_LAYOUT_VALUES`/`CardLayout`, `ACCENT_VALUES`/`AccentName`, `DENSITY_VALUES`/`DensityName`, `SHORTCUT_ACTIONS`/`SHORTCUT_KEYS`/`ShortcutConfig`/`isValidShortcut`, the `statistics` flag, display strings. Ignores legacy `spotifyClientId`. |
| `src/store.ts` | Atomic JSON reads/writes for config and `data-version.json`, paths for the log and SQLite statistics, platform data/backup folders, `ensureDataVersion`, config mirror + previous generations, `loadConfig` healing/restoration, `clearConfigHistory`; deletes legacy `secrets.json`. |
| `src/log.ts` | Console + rotating file logger with a 200-entry in-memory ring (`recent`, `clear`; `silentLog` for tests). The file is local only and holds track titles/lookup results, so it doubles as a listening history. |
| `src/stats.ts` | `StatisticsService`: SQLite (`node:sqlite`) schema/migration and `user_version` checks, play session tracking (5 s minimum, 10 s checkpoints, gap cap, pause handling, restart detection), `ensureArtworkColumn` migration for older databases, `setArtwork` backfill for all plays of a track, crash recovery, safety backups (`VACUUM INTO` + restore on missing/damaged database), clear/repair, cached `ListeningStats` snapshot including `artworkUrl` on history rows. |
| `src/diagnostics.ts` | Pure `buildDiagnostics` builder turning live state into the five checks (`spotify`, `lyrics`, `discord`, `presence`, `statistics`) and the recent-log report; `formatListeningTime`. |
| `src/nowPlaying.ts` | `clampPosition`, `positionAt`, and converting `CurrentLyrics` into what the user sees. |
| `src/track.ts` | Stable track key (`kind:id:durationMs`). |
| `src/lyrics/lrc.ts` | LRC parser and `findActiveLine` binary search. |
| `src/lyrics/lrclib.ts` | LRCLIB client, title/artist cleaning, candidate scoring, friendly errors, one retry on 5xx. |
| `src/lyrics/service.ts` | LRU lyric cache, in-flight dedupe, result classification. |
| `src/presence/activity.ts` | Builds Discord activity payloads for the three fixed single-line layouts (`song`/`lyric`/`app`), dashboard preview descriptions, test activity, and artwork-only change/deferral checks. |
| `src/presence/planner.ts` | Lyric units, line joining, look-ahead block planning (beam search over Discord's update window and four-second gap, one-line text limit) and `LyricGrouper` cache. |
| `src/presence/publisher.ts` | Rate-limited (five per 20.1 s, four-second minimum spacing via `earliestAllowedSendAt`), deduping, latest-wins activity publisher (safety net for the planner) and recent-send history. |
| `src/presence/discord.ts` | Discord IPC client: framing, candidate discovery (Windows named pipe; Unix native, Flatpak Discord/Canary/PTB, Snap and /tmp sockets), handshake, reconnect. |
| `src/server/server.ts` | HTTP server, routing (config, playback seek/control, Spotify/Discord reconnect, startup, updates + plan, data reset, presence pause/test, host snapshot, app quit/stop), validation, security headers, `DashboardServer`, `/api/health` identity and `probeRunningLilt`. |
| `src/desktop/Program.cs` | Desktop entry point (`winexe`): `--startup`, `--apply-update`, `--quit`, single-instance mutex and show/quit events, extraction of embedded backend/`LiltMedia.exe`/WebView2 files to `%LOCALAPPDATA%\Lilt\app\<version>` (refreshed when the host exe is newer), old-version cleanup, `AssemblyResolve` and `SetLoaderDllFolderPath` setup. |
| `src/desktop/LiltApplication.cs` | Tray icon and lifetime: port choice, backend launch/health wait/auto-restart (5 attempts), `/api/host` polling (track item and direct Play/Pause/Next/Previous, presence state, open-on-play, mini-player, track-change notifications, global shortcuts, dashboard quit), saving settings from the tray/mini-player via `POST /api/config`, update balloon/start-update flow, WebView2 disposal on hide/minimize, tray menu (Open Lilt, current song, Play/Pause, Next track, Previous track, Pause/Resume Discord presence, Compact mini-player, Track-change notifications, Reconnect Discord, Open in browser, Start with Windows, Check for updates, Quit Lilt), left-click-open tray icon, `--tray`/`--browser`, fallback to browser, cleanup of widgets/hotkeys/artwork on exit and session end. |
| `src/desktop/ArtworkPolicy.cs` | Pure artwork security policy: allowed-URL check, manual HTTPS-only redirect resolution, image-dimension limits, PNG/GIF/BMP/JPEG header dimension parsers and the bounded 5-minute failure cache. Unit tested by `test/artworkPolicyTests.cs` (compiled and run from `test/artworkPolicy.test.ts`). |
| `src/desktop/HostWidgets.cs` | Native optional widgets for the host: `HostSnapshot` (parses the `/api/host` snapshot including `accent`), `AccentPalette` (the five Customize accent colours), `ArtworkLoader` (HTTPS-only cover downloads with HTTPS-only redirects, header/decoded size limits, bound/expiring failed-URL set, owned clones and a 192px square LRU cache of 8), `MiniPlayerForm` (borderless always-on-top custom-painted 384×140 mini-player with a 96px cover, accent-dot eyebrow, title, artist, centred transport controls, elapsed/total time around a full-width accent-gradient progress bar, tinted with the chosen accent, DWM-rounded without an outline, rescales on `WM_DPICHANGED`), `TrackToast` (368×96 no-activate accent-tinted track-change notification with 72px artwork that closes after 6 s and rescales on DPI changes), `HotkeyManager` (message-only `NativeWindow` with `RegisterHotKey`/`MOD_NOREPEAT`), and shared GDI+ drawing helpers. |
| `src/lookupCache.ts` | `LookupCache`: small LRU plus in-flight deduplication shared by `ArtworkService` and `SpotifyLinkService` (caches hits and misses, never errors). |
| `src/desktop/BrowserWindow.cs` | WebView2 window: dark WinForms form + DWM title bar, lazy WebView2 environment in `%LOCALAPPDATA%\Lilt\WebView2` with lean startup flags plus `--single-process --disable-gpu` (SmartScreen stays enabled), external links via `ShellOpen`, close or minimize hides to tray and releases WebView2, recreated next time. |
| `src/desktop/HostSupport.cs` | Desktop helpers: `HostLog`, localhost `Http` client, `PortChooser`, per-user `StartupRegistry`, `MiniJson`, `ShellOpen` (clean-env browser launch), `SelfUpdater` (rollback-safe exe swap: ReplaceFile, move-old-aside/install/restore fallback, direct CreateProcess relaunch; keeps `Lilt.exe.old` on failure), `BackendService` (hidden child, env setup, output tail, health polling, clean `/api/app/stop` stop with kill only as fallback). |
| `src/desktop/app.manifest` | `asInvoker` (no admin/UAC), Windows 10/11 compatibility and per-monitor DPI awareness. |
| `THIRD-PARTY-NOTICES.txt` | Microsoft WebView2 SDK licence/notice (also rebuilt into `dist/` by the packager). |
| `src/open.ts` | Best-effort browser opener. |
| `src/errors.ts` | `UserError` for messages safe to show in the dashboard. |
| `src/version.ts` | `APP_VERSION` (`__APP_VERSION__` at bundle time, `dev` in tests). |
| `src/ui/dashboard.*` | Dashboard HTML/CSS/JS: sticky glass tab bar (Now playing, Customize, Statistics, Logs, Settings) with icons, sliding gradient pill, hash + keyboard navigation and a scrollable strip on narrow windows; Now playing card with previous/play/pause/next transport and seek slider; first-run spotlight tour (six steps, Skip/Esc, arrows, replay from Settings, stored in `localStorage` as `lilt.tour.v1`); Customize (Preferences: card layout + member-list status pickers and live preview of all six combinations, plus Appearance: five accent colours through `--accent*` CSS variables, comfortable/compact density, animate-artwork float and reduce-motion switches); Statistics (recording switch, tiles, top artists/songs, 7-day bars, Recently played rows with lazy-loaded artwork, title, artist, when and listened time); Logs (Diagnostics, copy, recent log, Local data paths/reset); Settings (first-launch setup, Connections, Desktop app controls including Compact mini-player, Track-change notifications and five `Ctrl+Alt+key` shortcut selects, Updates with progress/pill, Troubleshooting/About paths); update pill in the top bar, trimmed explanatory copy, no Good to know panel; themed scrollbars, hover states and reduced-motion support (system preference and the in-app switch). |
| `assets/icon.svg` | App icon / logo source. |
| `scripts/build.mjs` | esbuild bundle with HTML/CSS/JS/SVG loaded as text. |
| `scripts/icon.mjs` | Renders the SVG to PNG with headless Chromium, downscales with `System.Drawing`, writes `build/icon.ico`. |
| `scripts/webview2.mjs` | Build-time helper: downloads the pinned `Microsoft.Web.WebView2` NuGet package, verifies its SHA-256 and extracts the managed DLLs, x64 loader and licence/notice texts into `build/webview2` (cached; never a runtime download). |
| `scripts/package.mjs` | Produces the Windows desktop app: bundles, compiles the native C# `LiltMedia.exe` helper, builds the stamped backend SEA, fetches WebView2, compiles and stamps the C# host, embeds backend + media helper + WebView2 resources, and writes `dist/Lilt.exe`, checksums, licence and third-party notices. |
| `scripts/package-linux.mjs` | Produces the Linux x64 package (Linux only): bundles the backend, builds `lilt-media`, injects the SEA blob into a copy of the Linux Node 24 binary (`lilt-bin`), assembles the `lilt` launcher, desktop entry/icon, install/uninstall scripts, README and licences into `dist/lilt-linux-x64/`, and writes `dist/Lilt-linux-x64.tar.gz` plus `.sha256`. |
| `scripts/build-linux-media.mjs` | Builds `build/lilt-media` from `src/media/linux/LiltMedia.c` with GCC and `pkg-config gio-2.0`. |
| `scripts/linux/*` | Linux package files: `lilt` launcher (sets `LILT_EXE_PATH`/`LILT_MEDIA_HELPER`), `lilt.desktop`, per-user `install.sh`/`uninstall.sh`, and `README-linux.txt`. |
| `scripts/benchmark.mjs` | Optional real-process benchmark (`npm run benchmark`): copies `dist/Lilt.exe` to an isolated folder, measures hidden-fresh, open-window, hidden-after-close and hidden-soak states, sums every Lilt child process's working set, private bytes, private working set and CPU time, and writes `build/benchmark.json`. Accepts `--soak-seconds N`. |
| `scripts/widget-benchmark.mjs` | Optional native-widget stress benchmark (`npm run widget-benchmark`): runs isolated close/reopen cycles across accents, a mini-player soak and optional real Spotify track changes, samples host and process-tree private working set, CPU, handles and GDI/USER object counts, separates one-time warm-up from steady-state growth after the widgets open, warns about external clicks/dashboard opens, and writes `build/widget-benchmark.json`. Accepts `--cycles N`, `--soak-seconds N`, `--track-changes N` and `--isolated-desktop` (builds and runs `scripts/launch-on-desktop.cs` on a separate Windows desktop for unattended soaks). |
| `scripts/sign-release.mjs` / `scripts/release-keygen.mjs` | Ed25519 release signing: `npm run sign-release` signs `dist/SHA256SUMS.txt` into `dist/SHA256SUMS.txt.sig` and checks that the private key matches the key id embedded in `src/updateSigningKey.ts`; `npm run release-keygen` creates a key pair for rotation. Private keys stay outside the repo. |
| `test/*.test.ts` | Unit + integration tests, 213 in 25 files (`desktop.test.ts` guards the manifest, host build, embedded resources, media helper, updater, shell env cleanup, direct tray controls, mini-player/notification/hotkey widgets, playback/update/restart wiring and hide/dispose behaviour; `artworkPolicy.test.ts` compiles and runs the real C# `artworkPolicyTests.cs` on Windows; `startup.test.ts` covers Linux XDG autostart; `doctor.test.ts` covers the doctor report; `discord.test.ts` covers native/Flatpak/Snap candidates and socket discovery; `dashboard.test.ts` checks the five-tab markup, every `byId` target, appearance controls and CSS themes, rich recently played rows, mini-player/notification/shortcut settings, update/settings controls and tab wiring; `config.test.ts` covers appearance, mini-player, notification and shortcut validation/normalisation; `app.test.ts` drives the full flow through HTTP; `appFeatures.test.ts` covers startup, playback controls, host state, reconnect and the update check/download/install/cancel API; `update.test.ts` covers versions, signed-manifest verification, Linux manual-only updates, download/checksum/install plan/cancel and errors; `dataSafety.test.ts` covers config mirrors, statistics safety copies/restores and intentional clears; `playbackSync.test.ts` covers timeline anchors, seek guard, jump filter, controls and the native helper protocol; `stats.test.ts` covers play counting, checkpoints, crash recovery, artwork storage/backfill and migration, clear and newer-schema protection; `diagnostics.test.ts`, `log.test.ts`, `planner.test.ts`, `publisher.test.ts`, `spotifyLink.test.ts` and `rateLimit.test.ts` cover the rest). `test/linux/mpris-helper-test.mjs`, `package-smoke.mjs` and `install-test.mjs` are Linux-only helpers run in CI. |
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
  dashboard is still supported for development (`npm start`) and through
  Settings' **Open in browser** / tray menu / `--browser`. Closing or minimizing
  the window disposes WebView2 so its processes exit while Lilt sits in the
  tray; reopening builds a fresh window. Since 2.3.0 the visible window runs
  WebView2 as one software-rendered browser process (`--single-process
  --disable-gpu`), so Edge's normal six-process layout is gone. The optional
  2.4.x mini-player (384×140) and track-change toast are custom-painted GDI+
  windows in the existing host process, both tinted from the Customize accent
  via `AccentPalette`; the optional global shortcuts are a hidden
  `RegisterHotKey` window. All three and the artwork loader are created lazily,
  so they add nothing to the default tray footprint. The Node backend runs with
  `NODE_OPTIONS=--max-old-space-size=80` (its live heap is a few megabytes),
  which keeps its private working set from expanding during a long tray soak
  (about 3 MB lower in a 160 s comparison) without raising CPU. Measured on
  2.5.1 over all Lilt child processes with the new options off, each state after
  a 60 s settle: hidden fresh 245.9 MB working set / 111.1 MB private / **44.0
  MB private working set** (5 processes, 0 WebView2, 0.439% of one core);
  window open 491.5 / 184.7 / **104.1 MB private WS** (7 processes, 2 WebView2:
  browser + crashpad, 2.800% of one core); hidden after closing 256.3 / 113.0 /
  **45.9 MB private WS** (0 WebView2, 0.614% of one core); hidden 3-minute soak
  263.5 / 121.3 / **52.2 MB private WS** with 1.469 CPU-seconds over 181.2 s
  (0.811% of one core). `LiltMedia.exe` sat at 29.8–31.6 MB working set /
  15.1–17.3 MB private bytes and the Node backend at 61.5–67.7 MB working set. All
  targets are met: dashboard under 120 MB (104.1), tray under 55 MB after the
  soak (52.2), tray CPU under 1% (0.811%), helper about 30–32 MB, and fresh tray
  at 44.0 MB. With the mini-player visible the host process has stayed around
  34–37 MB private in testing. `scripts/benchmark.mjs` (`npm run benchmark`)
  reproduces the table in `build/benchmark.json`. The single-process mode is
  outside Edge's normal supported architecture; Lilt mitigates that by only
  showing its own local dashboard, opening external links in the default
  browser, and keeping a fallback to the browser if WebView2 fails.
- **Tray extras are native and optional.** The mini-player, track-change
  notifications and global shortcuts add no WebView2, browser process, runtime
  or UI framework: the first two are custom-painted WinForms windows in the
  host (`HostWidgets.cs`) and the third is a message-only `NativeWindow` using
  `RegisterHotKey` with `MOD_NOREPEAT`. They are created only when used and all
  are off by default, so a tray-only Lilt keeps the footprint above. The
  mini-player is 384×140 with a 96×96 cover, a 34 px play/pause circle between
  26 px previous/next buttons (centred below the artist line), elapsed and
  total time either side of a full-width progress bar, and no outline stroke
  (DWM rounds it on Windows 11); it is placed after its handle exists so it
  always opens inside the
  working area, and its 250 ms repaint timer runs only while it is visible and
  playing. The mini-player and toast take their colours from `AccentPalette`
  (the same five accent values as the dashboard CSS variables) and update live
  when Customize changes; the toast is `WS_EX_NOACTIVATE`/`WS_EX_TOOLWINDOW`,
  closes itself after 6 s and never takes focus. Cover art for both is
  downloaded over HTTPS only (5 s timeouts, 6 MB cap, TLS 1.2, manual HTTPS-only
  redirects up to three hops, header-checked at most 4096 px per side and 16
  million pixels before decoding), scaled once to 192×192 and kept in an 8-entry
  LRU cache. Evicted entries are disposed, failed URLs are kept in a bounded
  64-entry set that expires after 5 minutes, and each widget owns and disposes
  its displayed copy, so the cache can never dispose a bitmap while it is being
  painted. Both native windows rescale themselves when Windows sends
  `WM_DPICHANGED` (dragging between monitors with different scaling) and the
  mini-player clamps back inside the working area. `npm run widget-benchmark`
  (`scripts/widget-benchmark.mjs`) exercises repeated close/reopen cycles, a
  soak and real track changes, reporting host/process-tree memory, CPU, handles
  and GDI/USER counts; add `--isolated-desktop` to run the windows on a separate
  Windows desktop for unattended soaks (`--soak-seconds 1800 --track-changes 100`
  for the long run). The artwork float in the
  dashboard is a single transform-only CSS animation, and **Reduce motion** (or
  Windows' reduced motion setting) stops it; recently played thumbnails are
  lazy-loaded and fall back to a note if an image fails.
- **Zero runtime dependencies.** Everything (HTTP server, the native C# media
  helper, LRC parsing, Discord IPC, logging, local SQLite statistics through
  `node:sqlite`, updater) uses Node built-ins, the .NET Framework that ships
  with Windows, and Windows APIs. A PowerShell fallback for SMTC remains for
  source/dev runs. On Linux the only native piece is the small C/GIO MPRIS
  helper linked to the system GLib/GIO; there are still no npm runtime
  dependencies. The Windows package embeds Microsoft's WebView2 SDK loader DLLs
  (see `THIRD-PARTY-NOTICES.txt`); the Linux package embeds Node and includes
  its licence, with GLib/GIO supplied by the system.
- **Linux is a browser-dashboard port, not a second GUI stack.** It reuses the
  same Node backend, dashboard UI, Discord Unix-socket IPC, lyrics, artwork,
  statistics and backups. A small C/GIO helper (`lilt-media`) reads MPRIS from
  Spotify over D-Bus and is selected automatically on Linux; the Linux package
  is a Node SEA binary plus that helper and a shell launcher, with XDG autostart
  and a per-user `.desktop` entry. It deliberately does not ship Electron,
  WebKit/GTK bindings or a duplicate native widget host. The Windows window/tray,
  mini-player, notifications, global shortcuts and in-app self-update are not
  part of the Linux build; update checks link to the release page. Discord IPC
  discovery covers native, Flatpak (Discord/Canary/PTB) and Snap socket paths;
  `lilt --doctor` reports which pieces are found. The package is built on an
  Ubuntu 22.04 baseline (glibc 2.35), and Ubuntu CI runs the unit/integration
  tests, mock MPRIS helper test, installer/uninstaller test, package build,
  packaged-API smoke test and a GLIBC symbol-version ceiling check. Real Spotify
  and Discord apps, GNOME/KDE and physical Linux hardware are still untested;
  see the Linux verification notes in `guide.md` and `future.md`.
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
- **Seeking is local and explicit, and stays synced.** The dashboard's slider
  posts a target position to the local server; the backend validates it against
  the current track and asks Spotify's media session to move (SMTC on Windows,
  MPRIS `SetPosition` on Linux). A refused or failed seek returns a `UserError`
  and leaves the local playback snapshot unchanged. A successful seek jumps the
  snapshot and lyric immediately, and `LocalPlayer` ignores stale pre-seek
  samples until Spotify publishes the new timeline, so the clock cannot snap
  back after a scrub. The same helper handles play/pause, next and previous,
  reporting which buttons Spotify has enabled in the current session.
- **Updates are verified, not automatic downloads.** Lilt only checks the
  latest public GitHub release and shows a notification/pill. Downloading is
  explicit, streams to `%LOCALAPPDATA%\Lilt\updates`, verifies the release's
  signed `SHA256SUMS.txt.sig` manifest and `SHA256SUMS.txt` before marking the
  file ready, and installing hands the verified exe to the host's `SelfUpdater`,
  which swaps the executable after a
  clean shutdown and relaunches. Settings, statistics and backups are never
  modified by the updater. On Linux the update check still reports and links to
  newer releases, but downloading/installing is manual (`manualOnly`).
- **No secrets in the browser.** The dashboard receives status booleans and
  errors, never credentials. State-changing routes are same-origin POSTs only.
- **Local data belongs to the user.** Live files sit in one folder
  (`LILT_DATA_DIR`, `%APPDATA%\Lilt` on Windows or `~/.config/lilt` on Linux),
  with mirror safety copies in `Documents\Lilt Backups` or
  `~/.config/lilt-backups`; replacing or uninstalling the app or deleting the
  data folder does not lose the latest settings or plays. Statistics are
  plain SQLite with a `user_version` schema and a `data-version.json` marker,
  written as playback happens so a crash loses at most a few seconds of the
  current song. Recording can be switched off, and reset is scoped so statistics
  or logs can be cleared without losing settings, or everything can be reset
  for a fresh start (which also clears old safety copies). There is no account,
  cloud sync or analytics.
- **Local playback has no account surface.** There is no Spotify token, OAuth
  flow, Client ID or login page to leak, expire or revoke. The helper only reads
  the media session the OS exposes to the current user (Windows SMTC or Linux
  MPRIS over the session D-Bus).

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

Lilt's application code is human-written, with AI assistance used for review,
error correction, clarification, refactoring suggestions and tests. AI tools
were also used for documentation, visual assets and parts of the dashboard
styling; everything AI-assisted was reviewed and tested against the real app.

## License

[MIT License](LICENSE). Copyright (c) 2026 ady.

You are free to use, copy, modify, merge, publish, distribute, sublicense
and/or sell copies of Lilt, provided the copyright and permission notice are
kept. Third-party components bundled with the desktop window are covered by
[`THIRD-PARTY-NOTICES.txt`](THIRD-PARTY-NOTICES.txt).
