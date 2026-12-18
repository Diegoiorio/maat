#!/bin/bash
# run-bench.test.sh — the parts of run-bench.sh new in version 4, tested without any Claude session, network or record
# of a real run: the order in blocks (protocol v4, §3), the early-stop rule (§3, `stop-check`) on fake records, and the
# readings of the usage during a run (§4, quota_watch / quota_unwatch) with a fake reader. Each group of checks has a
# counterproof: the same check on a mutated copy of the script must fail.
#   bash run-bench.test.sh            exit 0 when every check passes
# shellcheck disable=SC2034   # variables read by the functions loaded from run-bench.sh and by the checks run with eval
set -u
HERE=$(cd "$(dirname "$0")" && pwd); RB=${RB:-$HERE/run-bench.sh}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ok=0; ko=0
check() { if eval "$2"; then ok=$((ok + 1)); echo "ok   $1"; else ko=$((ko + 1)); echo "FAIL $1"; fi; }

# the functions under test, taken from the script (it runs its command on load, so it is not sourced)
load() { # load <script> <dest>: score, stop-check, schedule, quota_watch/unwatch and the settings they read
  { grep -E '^(HARD|TASKS|STOP_POINTS)=' "$1"
    sed -n '/^cmd_schedule() {/,/^}/p; /^score() {/,/^}/p; /^cmd_stop_check() {/,/^}/p; /^quota_watch() {/,/^}/p; /^quota_unwatch() {/,/^}/p' "$1"
  } | tr -d '\r' > "$2"
}
die() { echo "die: $*"; return 2; }
load "$RB" "$T/f.sh"; . "$T/f.sh"

# ---- 1. schedule: 3 blocks, 26 runs ---------------------------------------------------------------------------------
HERE_SAVED=$HERE; HERE=$T; cmd_schedule seed-a > /dev/null; cp "$T/schedule.tsv" "$T/a.tsv"
cmd_schedule seed-a > /dev/null; cp "$T/schedule.tsv" "$T/a2.tsv"; cmd_schedule seed-b > /dev/null; cp "$T/schedule.tsv" "$T/b.tsv"
HERE=$HERE_SAVED
blk() { awk -F'\t' -v k="$1" 'NR > 1 && $5 == k { print $2 }' "$T/a.tsv" | sort; }
exp() { for t in $HARD; do for s in maat baseline; do echo "$t-$s-$1"; done; done; [ "$1" != 1 ] || for s in maat baseline; do echo "$EASY-$s-1"; done; }
check "schedule: header and 26 runs, orders 1..26" '[ "$(head -1 "$T/a.tsv")" = "$(printf "order\trun_id\ttask\tside\tblock")" ] && [ "$(awk "NR>1" "$T/a.tsv" | wc -l)" = 26 ] && [ "$(awk -F"\t" "NR>1 {print \$1}" "$T/a.tsv" | tr "\n" " ")" = "$(seq 1 26 | tr "\n" " ")" ]'
check "  block 1 = one run per side of each hard task + the easy task (10), blocks 2 and 3 = 8 each" '[ "$(blk 1)" = "$(exp 1 | sort)" ] && [ "$(blk 2)" = "$(exp 2 | sort)" ] && [ "$(blk 3)" = "$(exp 3 | sort)" ]'
check "  blocks in order (every row of block k before block k+1), task and side columns match the run id" 'awk -F"\t" "NR>1 { if (\$5 < last) bad=1; last=\$5; split(\$2, a, \"-\"); if (a[1] != \$3 || a[2] != \$4) bad=1 } END { exit bad }" "$T/a.tsv"'
check "  same seed → same bytes; another seed → another order" 'cmp -s "$T/a.tsv" "$T/a2.tsv" && ! cmp -s "$T/a.tsv" "$T/b.tsv"'

# ---- 2. stop-check on fake records ---------------------------------------------------------------------------------
export BENCH_HOME=$T/home
rec() { # rec <run-id> <hidden line or -> [quota]: a fake record
  mkdir -p "$BENCH_HOME/records/$1"; [ "$2" = - ] || echo "$2" > "$BENCH_HOME/records/$1/hidden_tests.txt"
  if [ "${3:-}" = quota ]; then echo "quota: suspected (recorded as it is, reason «quota», reported apart)" > "$BENCH_HOME/records/$1/quota.txt"
  else echo "quota: none" > "$BENCH_HOME/records/$1/quota.txt"; fi
}
fill() { # fill <maat score> <baseline score> for each hard task, as four words «t:m:b» (out of 100)
  rm -rf "$BENCH_HOME"; for w in "$@"; do IFS=: read -r t m b <<<"$w"
    for k in 1 2; do rec "$t-maat-$k" "hidden: $m/100"; rec "$t-baseline-$k" "hidden: $b/100"; done; done
}
sc() { cmd_stop_check > "$T/out" 2>&1; echo $? > "$T/rc"; }
set -- $HARD; H1=$1 H2=$2 H3=$3 H4=$4
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:70:70"; sc
check "stop-check: 3 of 4 apart for maat (50, 30, 10 points), 1 equal → STOP" 'grep -qx "decision: STOP after block 2 (18 runs): block 3 is not run" "$T/out" && grep -qx "clearly apart (>= 10 points): 3 in favour of maat, 0 in favour of baseline" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:79:70" "$H4:70:70"; sc
check "  9 points on the third task → 2 apart → CONTINUE" 'grep -qx "decision: CONTINUE: block 3 is run (26 runs)" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:40:70"; sc
check "  3 apart for maat and 1 for the baseline → CONTINUE" 'grep -q "3 in favour of maat, 1 in favour of baseline" "$T/out" && grep -q "^decision: CONTINUE" "$T/out"'
fill "$H1:40:100" "$H2:10:90" "$H3:65:70" "$H4:0:50"; sc
check "  the same rule for the baseline: 3 apart, none for maat → STOP" 'grep -q "0 in favour of maat, 3 in favour of baseline" "$T/out" && grep -q "^decision: STOP" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:70:70"; rec "$H1-maat-2" "hidden: 55/100"; sc
check "  apart means BOTH runs of a side above both of the other: one maat run at 55 → that task is not apart" 'grep -q "2 in favour of maat" "$T/out" && grep -q "^decision: CONTINUE" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:70:70"; rm -rf "$BENCH_HOME/records/$H2-baseline-2"; sc
check "  a run of block 2 missing → no decision, exit 3" '[ "$(cat "$T/rc")" = 3 ] && grep -q "no decision" "$T/out" && ! grep -q "^decision" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:70:70"; rec "$H3-baseline-1" - quota; sc
check "  a run interrupted by the usage limit and not repeated → no decision" '[ "$(cat "$T/rc")" = 3 ] && grep -q "$H3 .* pending" "$T/out"'
rec "$H3-baseline-1q" "hidden: 75/100"; sc
check "  ... repeated: the repetition's score counts (75: the task is no longer apart) → CONTINUE" 'grep -q "^$H3 0.800000 0.800000 0.750000 0.700000$" "$T/out" && grep -q "^decision: CONTINUE" "$T/out"'
rec "$H3-baseline-1q" - quota; sc
check "  ... the repetition interrupted too → not completed: the task is not apart, a decision is taken" '[ "$(cat "$T/rc")" = 0 ] && grep -q "^$H3 .*not-completed" "$T/out" && grep -q "2 in favour of maat" "$T/out"'
fill "$H1:100:50" "$H2:90:60" "$H3:80:70" "$H4:70:70"; rec "$H1-maat-1" "hidden: infra-error (x)"; sc
check "  an infrastructure error (no score) → no decision" '[ "$(cat "$T/rc")" = 3 ]'

# ---- 3. readings of the usage during a run --------------------------------------------------------------------------
mkdir -p "$T/r"; quota_read() { echo "12 3 fake"; }
QUOTA_CMD=x QUOTA_EVERY=1; quota_watch "$T/r"; w=$QUOTA_WATCH
for _ in $(seq 1 40); do [ "$(grep -c fake "$T/r/quota-during.txt")" -ge 3 ] && break; sleep 0.5; done   # load-proof
quota_unwatch "$T/r"
check "quota: at least 3 readings during the run, then one marked (end), last" '[ "$(grep -cE "^[0-9T:-]+Z 12 3 fake$" "$T/r/quota-during.txt")" -ge 3 ] && tail -1 "$T/r/quota-during.txt" | grep -qE "^[0-9T:-]+Z 12 3 fake \(end\)$"'
n1=$(wc -l < "$T/r/quota-during.txt"); sleep 2
check "  the reader is gone and writes nothing after the end" '! kill -0 "$w" 2>/dev/null && [ "$(wc -l < "$T/r/quota-during.txt")" = "$n1" ]'
pkill -P "$w" 2>/dev/null; kill "$w" 2>/dev/null   # only for a mutated script (counterproof): never leave a reader behind
unset QUOTA_CMD; quota_watch "$T/r"
check "  without QUOTA_CMD: no reader, and the record says so" '[ -z "$QUOTA_WATCH" ] && grep -qx "not read: QUOTA_CMD not set" "$T/r/quota-during.txt"'

# ---- counterproofs: each mutation must turn its group red ----------------------------------------------------------
if [ -z "${RB_MUTANT:-}" ]; then
  mut() { # mut <name> <sed expression>: the test on a mutated copy must fail
    sed "$2" "$RB" > "$T/m.sh"
    if cmp -s "$RB" "$T/m.sh"; then ko=$((ko + 1)); echo "FAIL counterproof $1: the mutation does not apply"; return; fi
    if RB=$T/m.sh RB_MUTANT=1 timeout 60 bash "$0" > "$T/m.out" 2>&1; then ko=$((ko + 1)); echo "FAIL counterproof $1: still green"
    else ok=$((ok + 1)); echo "ok   counterproof $1: red ($(grep -c '^FAIL' "$T/m.out") checks)"; fi
  }
  mut "blocks (one shuffle for all)" 's/random.Random("%s:block%d" % (seed, k)).shuffle(rows)/rows = rows/'
  mut "threshold (> instead of >=)" 's/if (m >= B + p \* 10000) am++; else if (b >= M + p \* 10000) ab++/if (m > B + p * 10000) am++; else if (b > M + p * 10000) ab++/'
  mut "repetition ignored" 's|^  if \[ -e "\$q" \]; then$|  if false; then|'
  mut "reader never stopped" 's/^  pkill -P "\$QUOTA_WATCH" sleep.*$/  :/'
fi
echo "run-bench.test.sh: $ok ok, $ko failed"
[ "$ko" = 0 ]
