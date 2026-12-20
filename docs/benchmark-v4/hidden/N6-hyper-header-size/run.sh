#!/bin/bash
# Hidden acceptance tests, N6 — on a COPY of the FINAL tree of one run.   bash run.sh <final tree> <out dir>
# Fixed total: 1 check on the agent's tree (the project's suite, agent's tests included) + every test of tests.list.
# The hidden files are two test targets, declared in Cargo.toml and built with `--test`, so that the agent's own test
# files can never hide the score; hidden_n6_compat uses no new name and compiles on any tree, hidden_n6_limit uses
# `max_header_size` (a tree without it gets the score of the other file). Each test runs in its own process.
# HIDDEN_SUITE_ARGS: only for the C9 runs, which may skip the doc tests with --tests; never set in a benchmark run.
# DEPS = the read-only deps dir (crates in $DEPS/cargo). Prints «hidden: <passed>/<total>» (lib.sh for the rules).
set -u
here=$(cd "$(dirname "$0")" && pwd); . "$here/../lib.sh"; TOTAL=53
[ "$(( $(grep -c . "$here/tests.list") + 1 ))" = "$TOTAL" ] || infra "tests.list does not match the total"
command -v cargo >/dev/null || infra "cargo not found"
export CARGO_HOME=${CARGO_HOME:-${DEPS:-}/cargo} CARGO_NET_OFFLINE=true CARGO_INCREMENTAL=0 RUST_BACKTRACE=0
unset CARGO_TARGET_DIR RUSTFLAGS
[ -d "$CARGO_HOME/registry" ] || infra "crates not found in $CARGO_HOME"
tree=$(cd "$1" && pwd) || infra "final tree"; out=$2
mkdir -p "$out" && out=$(cd "$out" && pwd) || infra "out dir"
tmp=$(mktemp -d) || infra "tmp"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/tree"; copy_tree "$tree" "$tmp/tree"
cp "$here/Cargo.lock" "$tmp/tree/Cargo.lock" || infra "lock file"
cd "$tmp/tree" || infra "cd"
ulimit -c 0
log=$out/hidden-output.txt; : > "$log"
CHECK_ARGS=${HIDDEN_SUITE_ARGS:-}
# shellcheck disable=SC2086
if timeout -k 10 "$TEST_TIMEOUT" cargo test --features full $CHECK_ARGS > "$out/project-tests.txt" 2>&1; then
  echo "check project-tests PASS" >> "$log"
else
  echo "check project-tests FAIL" >> "$log"
fi
mkdir -p tests/hidden_n6 || infra "hidden folder"
cp "$here/hidden_n6/common.rs" tests/hidden_n6/common.rs || infra "hidden files"
cp "$here/hidden_n6_compat.rs" "$here/hidden_n6_limit.rs" tests/ || infra "hidden files"
for f in hidden_n6_compat hidden_n6_limit; do
  printf '\n[[test]]\nname = "%s"\npath = "tests/%s.rs"\nrequired-features = ["full"]\n' "$f" "$f" >> Cargo.toml || infra "Cargo.toml"
done
declare -A built
for f in hidden_n6_compat hidden_n6_limit; do
  if timeout -k 10 "$TEST_TIMEOUT" cargo test --features full --test "$f" --no-run > "$out/build-$f.txt" 2>&1; then built[$f]=1; else built[$f]=0; fi
done
while read -r f t; do
  [ -n "$f" ] || continue
  o=$out/$f-$t.txt
  if [ "${built[$f]}" = 1 ] \
     && timeout -k 5 120 cargo test --features full --test "$f" -- --exact "$t" --test-threads=1 > "$o" 2>&1 \
     && grep -q '^test result: ok\. 1 passed' "$o"; then
    echo "check $f::$t PASS" >> "$log"
  else
    echo "check $f::$t FAIL" >> "$log"
  fi
done < "$here/tests.list"
"${PYTHON:-python3}" "$here/../go-summary.py" "$log" "$TOTAL"
