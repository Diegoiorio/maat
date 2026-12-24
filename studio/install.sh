#!/bin/sh
# Maat Studio (beta): installs the VS Code extension, offering VS Code and Git if they are missing.
# Claude Code, the sign-in and Maat are handled by the extension's welcome page on first start.
#
#   curl -fsSL https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.sh | sh
#
# Optional environment variables:
#   MAAT_STUDIO_YES=1       answer "yes" to every question (unattended install); 0 answers "no" to all
#   MAAT_STUDIO_NO_OPEN=1   do not open VS Code at the end
#   MAAT_STUDIO_VSIX=...    install this .vsix (path or URL) instead of the latest release
set -eu

REPO=Diegoiorio/maat
MIN_GIT=2.38.0

say() { printf '  %s\n' "$*"; }
# Questions go to the terminal: with "curl | sh" standard input is the script itself.
ask() {
  [ "${MAAT_STUDIO_YES:-}" = 1 ] && return 0
  [ "${MAAT_STUDIO_YES:-}" = 0 ] && return 1
  ( exec </dev/tty ) 2>/dev/null || return 1
  printf '  %s [Y/n] ' "$1" >/dev/tty
  read -r a </dev/tty || return 1
  case "$a" in ''|y*|Y*|s*|S*) return 0 ;; *) return 1 ;; esac
}
have() { command -v "$1" >/dev/null 2>&1; }
fetch() { # url [file]
  if have curl; then
    if [ $# -gt 1 ]; then curl -fsSL -A maat-studio-installer -o "$2" "$1"; else curl -fsSL -A maat-studio-installer "$1"; fi
  elif have wget; then
    if [ $# -gt 1 ]; then wget -q -U maat-studio-installer -O "$2" "$1"; else wget -q -U maat-studio-installer -O - "$1"; fi
  else say 'curl or wget is needed.'; exit 1; fi
}
find_code() {
  if [ -n "${MAAT_STUDIO_CODE:-}" ]; then [ -x "$MAAT_STUDIO_CODE" ] || return 1; echo "$MAAT_STUDIO_CODE"; return 0; fi
  if have code; then command -v code; return 0; fi
  for p in "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
           "$HOME/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
           /usr/bin/code /usr/share/code/bin/code /snap/bin/code; do
    if [ -x "$p" ]; then echo "$p"; return 0; fi
  done
  return 1
}
# Prints the Git version as three numbers, or nothing.
git_version() { "${MAAT_STUDIO_GIT:-git}" --version 2>/dev/null | sed -n 's/[^0-9]*\([0-9][0-9]*\)\.\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2 \3/p' | head -n 1; }
ver_ge() { # "a b c" "x.y.z"
  echo "$1 $2" | awk '{ split($4, m, "."); a = $1 * 1000000 + $2 * 1000 + $3; b = m[1] * 1000000 + m[2] * 1000 + m[3]; exit !(a >= b) }'
}

echo
echo '  Maat Studio (beta) - installation'
echo
say 'This checks VS Code and Git (and offers to install them with Homebrew or apt-get if they are missing),'
say 'downloads the latest Maat Studio release and installs it into VS Code. Nothing else changes.'
echo
OS=$(uname -s)

# 1. VS Code
CODE=$(find_code || true)
if [ -z "$CODE" ]; then
  if [ "$OS" = Darwin ] && have brew && ask 'VS Code is not installed. Install it now with Homebrew?'; then
    brew install --cask visual-studio-code
    CODE=$(find_code || true)
  fi
  if [ -z "$CODE" ]; then say 'VS Code is needed: install it from https://code.visualstudio.com and run this command again.'; exit 1; fi
fi
say 'VS Code: ok'

# 2. Git (needed for worktrees and merge simulation)
GV=$(git_version)
if [ -z "$GV" ] || ! ver_ge "$GV" "$MIN_GIT"; then
  if [ -n "$GV" ]; then WHAT="Git $(echo "$GV" | tr ' ' .) is older than $MIN_GIT."; else WHAT='Git is not installed.'; fi
  if [ "$OS" = Darwin ] && have brew && ask "$WHAT Install the latest Git with Homebrew?"; then brew install git; GV=$(git_version)
  elif have apt-get && ask "$WHAT Install Git with apt-get (needs sudo)?"; then sudo apt-get install -y git; GV=$(git_version)
  fi
  if [ -z "$GV" ] || ! ver_ge "$GV" "$MIN_GIT"; then say "Warning: $WHAT Maat Studio needs Git $MIN_GIT or later (https://git-scm.com)."; fi
fi
if [ -n "$GV" ] && ver_ge "$GV" "$MIN_GIT"; then say "Git: $(echo "$GV" | tr ' ' .)"; fi

# 3. The extension package: the latest studio-v* release, or the one given
SRC=${MAAT_STUDIO_VSIX:-}
VER=''
if [ -z "$SRC" ]; then
  API=${MAAT_STUDIO_RELEASES_URL:-https://api.github.com/repos/$REPO/releases?per_page=30}
  SRC=$(fetch "$API" | grep -o '"browser_download_url": *"[^"]*/download/studio-v[0-9.]*/[^"]*\.vsix"' \
    | sed 's/.*"\([^"]*\)"$/\1/' \
    | awk -F'/download/studio-v' '{ split($2, p, "/"); split(p[1], v, "."); k = v[1] * 1000000 + v[2] * 1000 + v[3]; if (k > best) { best = k; url = $0 } } END { print url }')
  if [ -z "$SRC" ]; then say "No Maat Studio release found on https://github.com/$REPO/releases"; exit 1; fi
  VER=" $(echo "$SRC" | sed 's|.*/download/studio-v\([0-9.]*\)/.*|\1|')"
fi
TMP=$(mktemp -d 2>/dev/null || mktemp -d -t maat-studio)
trap 'rm -rf "$TMP"' EXIT
FILE="$TMP/maat-studio.vsix"
case "$SRC" in
  http://*|https://*|file:*) say "Downloading Maat Studio$VER..."; fetch "$SRC" "$FILE" ;;
  *) cp "$SRC" "$FILE" ;;
esac
if [ "$(head -c 2 "$FILE")" != PK ]; then say 'The downloaded file is not a .vsix package: try again later.'; exit 1; fi

# 4. Install it
if ! "$CODE" --install-extension "$FILE" --force; then say 'VS Code could not install the extension.'; exit 1; fi
say "Maat Studio$VER: installed"
echo
say 'Next, in VS Code (it opens now):'
say '  1. The Maat Studio Setup page opens by itself (if not: Ctrl+Shift+P > "Maat Studio: Open").'
say '  2. Press "Set up Claude Code automatically" ("Configura automaticamente" in Italian): it installs'
say '     Claude Code and Maat and only asks you to sign in to Claude in the browser.'
say '  3. Press "New spec" and write what you want. Stuck? Press F1 in the panel for the Help.'
echo
if [ -z "${MAAT_STUDIO_NO_OPEN:-}" ]; then "$CODE" >/dev/null 2>&1 || true; fi
