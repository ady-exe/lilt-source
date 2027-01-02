Lilt for Linux (x86_64)
=======================

Lilt shows the Spotify song and the lyric you're hearing right now on your
Discord Rich Presence. This Linux package runs Lilt's local service and opens
the dashboard in your default browser. It reads the Spotify desktop app through
MPRIS (D-Bus) and talks to the Discord desktop app through its local IPC socket.

Install (per user, no root):
  ./install.sh
  lilt

The installer copies the app to ~/.local/share/lilt, links ~/.local/bin/lilt,
and adds a Lilt entry to your applications menu. You can also run ./lilt
straight from the unpacked folder without installing.

Requirements:
  - x86_64 Linux with glibc 2.35 or newer (Ubuntu 22.04+, Debian 12+,
    Fedora 36+ and similar). The Linux helper is built on an Ubuntu 22.04
    baseline and CI checks that no bundled binary needs a newer GLIBC.
  - A running D-Bus session bus and glib2.0/gio runtime (libglib2.0-0 / glib
    on virtually every desktop distribution)
  - The Spotify desktop app for Linux (its MPRIS interface)
  - The Discord desktop app for Linux (native, Flatpak or Snap; the launcher
    checks native $XDG_RUNTIME_DIR/discord-ipc-*, Flatpak
    $XDG_RUNTIME_DIR/app/com.discordapp.Discord*/discord-ipc-*, Snap paths and
    /tmp). Other Discord-based clients need to expose a socket in one of those
    locations.
  - A default browser and xdg-open

Usage:
  lilt              Start Lilt (or just open the dashboard if already running)
  lilt --no-open    Start in the background without opening the browser
  lilt --stop       Stop a running Lilt
  lilt --doctor     Check the missing pieces (helper, D-Bus/MPRIS, Discord, browser)
  lilt --version    Print the version
  lilt --help       Show the options

To start Lilt automatically when you sign in, open Settings -> Desktop app and
turn on "Start with Linux"; this writes ~/.config/autostart/lilt.desktop.
You can also launch the installed desktop file.

What works on Linux:
  - Spotify playback detection and lyric sync through MPRIS
  - Play/pause, next, previous and seeking from the dashboard
  - Discord Rich Presence through the Unix-socket Discord IPC
  - Lyrics, artwork, statistics, backups, appearance settings and the dashboard
  - Start with Linux (XDG autostart)
  - Manual update checks with a link to the GitHub release

Not included in the Linux build yet:
  - The native desktop window, tray icon, mini-player, track-change
    notifications, global shortcuts and in-app self-updating are Windows-only.
  - In-app update checks on Linux show the new version and open the release
    page; replace the app folder (or re-run install.sh) to update.

Data folders:
  ~/.config/lilt            settings, statistics, logs
  ~/.config/lilt-backups    safety copies of settings and statistics

Uninstall:
  ./uninstall.sh
  This removes the app and its launcher but keeps your settings, statistics and
  backups. Delete the two data folders above to remove those too.

Troubleshooting:
  - Run `lilt --doctor` first: it reports whether the helper, D-Bus/MPRIS,
    Discord IPC sockets, xdg-open and autostart are available.
  - "Linux media helper not found": run Lilt using the bundled ./lilt launcher
    (not lilt-bin directly), or reinstall the package so lilt-media sits beside
    lilt-bin.
  - Spotify not detected: make sure the Spotify desktop app is playing and its
    MPRIS interface is reachable (try `playerctl -l` if you have playerctl;
    `busctl --user list | grep org.mpris.MediaPlayer2.spotify` otherwise).
    Flatpak Spotify is expected to expose the same MPRIS interface on the
    session bus; this has not yet been tested on a physical Linux desktop.
  - Discord not detected: make sure the Discord desktop app is running; Lilt
    looks for native, Flatpak and Snap Discord sockets under $XDG_RUNTIME_DIR
    and /tmp. If using another Discord client, expose its socket in one of
    those locations.
  - Logs: ~/.config/lilt/lilt.log
