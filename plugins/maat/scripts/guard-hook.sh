#!/usr/bin/env bash
# Finds a working Python 3 and runs guard.py. If the guard cannot run, every command needs a confirmation:
# a guard that is broken must not look like a guard that approves.
here=$(cd "$(dirname "$0")" && pwd)
ask() {
  printf '{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": "Maat guard: %s"}}\n' "$1"
  exit 0
}
for py in "${MAAT_PYTHON:-}" python3 python "py -3"; do
  [ -n "$py" ] || continue
  # MAAT_PYTHON may contain spaces; "py -3" is a command with an argument
  if [ "$py" = "py -3" ]; then run=(py -3); else run=("$py"); fi
  if "${run[@]}" -c 'import sys; sys.exit(sys.version_info < (3, 10))' </dev/null >/dev/null 2>&1; then
    out=$("${run[@]}" "$here/guard.py") || ask "the guard stopped with an error, so this command was not checked."
    [ -z "$out" ] || printf '%s\n' "$out"
    exit 0
  fi
done
ask "Python 3.10 or newer was not found, so this command was not checked. Install it or set MAAT_PYTHON."
