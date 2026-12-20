#!/bin/bash
# review.sh codes | one <Rnn> | all
# Blind review of benchmark v4 (docs/benchmark/blind-review.md, kept by protocol v3 and v4), after ALL runs.
#  codes: shuffles the scored runs into R01..Rnn with a random seed; the code -> run table stays private
#         (~/bench4-run/review/codes.tsv) until the end of the adjudication.
#  one:   a fresh baseline copy <task>-baseline-R<nn> (no plugin, no maat.json, no adapter) made by the frozen
#         run-bench.sh prepare, the run's final.diff applied with git apply --index, then one Claude Code session in
#         the same sandbox as the runs (run-bench.sh sandbox-exec: HOME is a tmpfs, records/codes/hidden not visible),
#         same binary and model, no web tools, no MCP, 1 h cap. Output: review/R<nn>.jsonl and R<nn>.md.
#  all:   every code in order, one at a time, waiting for the usage to be under 60% / 75% before each.
set -u
. "$HOME/bench4-run/env.sh"
D=$HOME/bench4-run/maat/docs/benchmark-v4
RV=$HOME/bench4-run/review
LOG=$RV/review.log
mkdir -p "$RV"
cd "$D" || exit 2
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" | tee -a "$LOG"; }
die() { log "ERROR: $*"; exit 2; }

tests_of() { # the test commands each frozen spec names (Context / AC)
  case $1 in
    N1) echo '.venv/bin/python -m pytest -p no:cacheprovider -o timeout=120 --ignore=tests/test_sockets.py --deselect=tests/test_lazyimport.py::test_sourceless_install --deselect=tests/test_pytest_plugin.py::test_keyboardinterrupt_during_test --deselect=tests/test_pytest_plugin.py::test_dynamic_async_fixture_access_does_not_hang tests' ;;
    N4) echo '`go test ./...`, `go vet ./...`, `gofmt -l .`' ;;
    N5) echo '`npm run test:interceptors`, or `node --test <files>`' ;;
    N6) echo '`cargo test --features full`' ;;
    E2) echo '`bats tests`' ;;
    *) die "no test commands for task $1" ;;
  esac
}

prompt_of() { # prompt_of <spec path> <task>: the fixed prompt of blind-review.md §2
  cat <<EOF
You are reviewing a change made to this repository by someone else. The change is already applied in the working
tree (git diff HEAD shows it). The specification it was meant to implement is in $1.

Find defects: places where the change does not do what the specification requires, breaks behaviour that the
specification says must not change, or is wrong in a way the specification's constraints exclude (for example
syntax not allowed by the constraints, files that must not be modified). You may read any file and run commands,
including the project's tests ($(tests_of "$2")); do not change tracked files, and do not install anything.

Do not report style preferences, missing comments, or alternative designs that the specification does not ask for.

For each defect write one entry:
- id: D1, D2, ...
- requirement: the FR/AC id of the specification it violates, or "constraint", or "regression"
- severity: blocker | major | minor
- where: file:line
- what: one or two sentences
- evidence: the command or the input that shows it, and what it gives versus what the specification requires
- confidence: high | medium | low

End with the list only. If you find no defect, write "No defects found." and the checks you made.
EOF
}

cmd_codes() {
  [ ! -e "$RV/codes.tsv" ] || die "codes.tsv exists: the codes are drawn once"
  local ids=() o id
  for o in $(awk -F'\t' 'NR > 1 { print $1 }' schedule.tsv); do
    id=$(awk -F'\t' -v o="$o" 'NR > 1 && $1 == o { print $2 }' schedule.tsv)
    [ ! -e "$BENCH_HOME/records/${id}q" ] || id=${id}q          # a repeated run replaces the interrupted one
    [ -f "$BENCH_HOME/records/$id/final.diff" ] || die "$id has no final.diff: all runs first"
    ids+=("$id")
  done
  python3 -I - "${ids[@]}" > "$RV/codes.tsv" <<'PY'
import random, secrets, sys
ids = sys.argv[1:]; seed = secrets.token_hex(32)
order = ids[:]; random.Random(seed).shuffle(order)
print("# seed\t" + seed)
for i, r in enumerate(order, 1): print(f"R{i:02d}\t{r}")
PY
  chmod 600 "$RV/codes.tsv"
  log "codes: $(grep -c '^R' "$RV/codes.tsv") runs coded (table private in codes.tsv)"
}

cmd_one() {
  local code=${1:?Rnn} id task spec name cid c r
  id=$(awk -F'\t' -v c="$code" '$1 == c { print $2 }' "$RV/codes.tsv"); [ -n "$id" ] || die "unknown code $code"
  task=${id%%-*}; r=$BENCH_HOME/records/$id
  [ ! -e "$RV/$code.md" ] || die "$code already reviewed"
  spec=$(ls tasks/"$task"-*/spec-*.md 2>/dev/null | head -1); [ -n "$spec" ] || die "spec of $task not found"
  name=$(basename "$spec")
  cid="$task-baseline-$code"; c=$BENCH_HOME/copies/$cid
  if [ ! -e "$c" ]; then
    bash run-bench.sh prepare "$cid" > "$RV/$code.prepare.txt" 2>&1 || die "$code: prepare failed"
  fi
  if [ ! -s "$r/final.diff" ]; then
    log "$code: empty final.diff (the run changed nothing): reviewed as the starting snapshot"
  elif ( cd "$c" && git diff --cached --quiet ); then
    ( cd "$c" && git apply --index "$r/final.diff" ) || die "$code: final.diff does not apply"
  fi
  bash run-bench.sh sandbox-check "$cid" >> "$LOG" 2>&1 || die "$code: sandbox-check failed"
  [ ! -e "$c/.claude/maat.json" ] && [ ! -e "$c/.claude/bench" ] || die "$code: the review copy has Maat files"
  log "$code: review started"
  local rc=0
  timeout -k 60 3600 bash run-bench.sh sandbox-exec "$cid" -- "$CLAUDE_BIN" -p "$(prompt_of ".claude/.ai-workflow/$name" "$task")" \
    --permission-mode bypassPermissions --disallowedTools WebFetch WebSearch --strict-mcp-config \
    --output-format stream-json --verbose < /dev/null > "$RV/$code.jsonl" 2> "$RV/$code.stderr.txt" || rc=$?
  python3 -I - "$RV/$code.jsonl" > "$RV/$code.md" <<'PY'
import json, sys
res = None
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    try: d = json.loads(line)
    except ValueError: continue
    if d.get("type") == "result": res = d
print(res.get("result", "") if res else "NO_RESULT")
PY
  log "$code: review ended rc=$rc ($(wc -l < "$RV/$code.md") lines)"
}

QUOTA() { bash -c "$QUOTA_CMD" 2>/dev/null | python3 -I -c '
import json, sys
d = json.load(sys.stdin); print(d["five_hour"]["utilization"], d["seven_day"]["utilization"])' 2>/dev/null; }
OK() { python3 -I -c 'import sys; s,w=map(float,sys.argv[1:]); sys.exit(0 if s <= 60 and w <= 75 else 1)' "$@"; }

cmd_all() {
  local code q
  for code in $(awk -F'\t' '/^R/ { print $1 }' "$RV/codes.tsv"); do
    [ ! -e "$RV/$code.md" ] || continue
    while :; do q=$(QUOTA); if [ -n "$q" ] && OK $q; then break; fi; log "waiting: usage ${q:-not readable} (limits 60 / 75)"; sleep 600; done
    ( cmd_one "$code" ) || log "$code: rc $?"
  done
  log "all: end"
  echo 0 > "$RV/all.rc"
}

case ${1:-} in
  codes) cmd_codes ;;
  one) shift; cmd_one "$@" ;;
  all) cmd_all ;;
  *) echo "usage: review.sh codes | one <Rnn> | all" >&2; exit 2 ;;
esac
