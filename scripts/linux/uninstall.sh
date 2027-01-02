#!/bin/sh
# Removes the per-user Lilt install. Settings, statistics and backups are kept.
set -eu

DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
DEST="$DATA_HOME/lilt"

rm -f "$HOME/.local/bin/lilt"
rm -f "$DATA_HOME/applications/lilt.desktop"
rm -f "$DATA_HOME/icons/hicolor/scalable/apps/lilt.svg"
rm -f "$CONFIG_HOME/autostart/lilt.desktop"
rm -rf "$DEST"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DATA_HOME/applications" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t "$DATA_HOME/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Removed Lilt from $DEST."
echo "Your settings and listening data were kept in $CONFIG_HOME/lilt and $CONFIG_HOME/lilt-backups."
