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
  - x86_64 Linux with a running D-Bus session bus and glib2.0/gio runtime
    (libglib2.0-0 / glib2 on virtually every desktop distribution)
  - The Spotify desktop app for Linux (its MPRIS interface)
  - The Discord desktop app for Linux (or a Discord client exposing
    discord-ipc in $XDG_RUNTIME_DIR or /tmp)
  - A default browser and xdg-open

Usage:
  lilt              Start Lilt (or just open the dashboard if already running)
  lilt --no-open    Start in the background without opening the browser
  lilt --stop       Stop a running Lilt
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
  - "Linux media helper not found": run Lilt using the bundled ./lilt launcher
    (not lilt-bin directly), or reinstall the package so lilt-media sits beside
    lilt-bin.
  - Spotify not detected: make sure the Spotify desktop app is playing and its
    MPRIS interface is reachable (try `playerctl -l` if you have playerctl;
    `busctl --user list | grep org.mpris.MediaPlayer2.spotify` otherwise).
  - Discord not detected: make sure the Discord desktop app is running; Lilt
    looks for $XDG_RUNTIME_DIR/discord-ipc-0..9 (or /tmp/discord-ipc-*).
  - Logs: ~/.config/lilt/lilt.log
