#!/bin/sh
# Per-user installer for the Lilt Linux tarball. No root required.
set -eu

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
BIN_DIR="$HOME/.local/bin"
DEST="$DATA_HOME/lilt"
APPS="$DATA_HOME/applications"
ICONS="$DATA_HOME/icons/hicolor/scalable/apps"

mkdir -p "$DEST" "$BIN_DIR" "$APPS" "$ICONS"
install -m 755 "$DIR/lilt-bin" "$DEST/lilt-bin"
install -m 755 "$DIR/lilt-media" "$DEST/lilt-media"
install -m 755 "$DIR/lilt" "$DEST/lilt"
install -m 644 "$DIR/lilt.svg" "$ICONS/lilt.svg"
install -m 644 "$DIR/LICENSE" "$DEST/LICENSE"
install -m 644 "$DIR/THIRD-PARTY-NOTICES.txt" "$DEST/THIRD-PARTY-NOTICES.txt"
if [ -f "$DIR/NODE-LICENSE.txt" ]; then
  install -m 644 "$DIR/NODE-LICENSE.txt" "$DEST/NODE-LICENSE.txt"
fi

BIN="$BIN_DIR/lilt"
ESCAPED=$(printf '%s' "$BIN" | sed 's/[\\"`$]/\\&/g; s/%/%%/g')
sed "s|^Exec=.*|Exec=\"$ESCAPED\"|" "$DIR/lilt.desktop" > "$APPS/lilt.desktop"
chmod 644 "$APPS/lilt.desktop"
ln -sfn "$DEST/lilt" "$BIN"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t "$DATA_HOME/icons/hicolor" >/dev/null 2>&1 || true
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Note: add $BIN_DIR to your PATH to run 'lilt' from a terminal." ;;
esac
echo "Installed Lilt to $DEST."
echo "Run 'lilt' or open Lilt from your applications menu."
echo "Lilt runs its dashboard in your default browser on Linux."
