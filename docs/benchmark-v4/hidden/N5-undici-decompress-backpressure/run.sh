#!/bin/bash
# Hidden acceptance tests, N5 — on a COPY of the FINAL tree of one run.   bash run.sh <final tree> <out dir>
# Node 22 on PATH, python3, DEPS = the deps dir of setup-env.sh (pristine node_modules, with the test certificate).
# Writes only in <out dir> and its temp folder.
# Fixed total: 2 checks on the agent's tree (eslint as the project runs it; the project's interceptor suite with the
# agent's tests, a red file rerun at most twice), then the hidden tests, in a folder of their own, through the package
# entry point. Prints «hidden: <passed>/<total>» (lib.sh for the rules).
set -u
here=$(cd "$(dirname "$0")" && pwd); . "$here/../lib.sh"
HIDDEN_TESTS=85; CHECKS=2; TOTAL=$((HIDDEN_TESTS + CHECKS))
command -v node >/dev/null || infra "node not found"
case "$(node -v)" in v22.*) ;; *) infra "Node 22 required" ;; esac
[ -s "${DEPS:-}/pristine/node_modules/@metcoder95/https-pem/cert.pem" ] || infra "DEPS/pristine/node_modules not found"
tree=$(cd "$1" && pwd) || infra "final tree"; out=$2
mkdir -p "$out" && out=$(cd "$out" && pwd) || infra "out dir"
tmp=$(mktemp -d) || infra "tmp"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/tree"; copy_tree "$tree" "$tmp/tree"
cd "$tmp/tree" || infra "cd"
rm -rf node_modules; cp -a "$DEPS/pristine/node_modules" node_modules || infra "node_modules"
export CI=true HOME="$tmp/home" npm_config_offline=true NO_COLOR=1; mkdir -p "$HOME"
log=$out/hidden-output.txt; : > "$log"; : > "$out/checks-detail.txt"
passed=0
chk() { # chk <name> <command>
  if timeout -k 10 "$TEST_TIMEOUT" bash -c "$2" >> "$out/checks-detail.txt" 2>&1; then
    echo "check $1 PASS" >> "$log"; passed=$((passed + 1))
  else
    echo "check $1 FAIL" >> "$log"
  fi
}
PY=${PYTHON:-python3}
chk lint 'node_modules/.bin/eslint .'
chk project-suite "$PY '$here/project-suite.py' '$out'"
# The hidden tests: a folder of their own, the package entry point of the tree under test.
rm -rf bench-hidden
mkdir bench-hidden && cp "$here"/hidden/* bench-hidden/ || infra "hidden files"
timeout -k 10 "$TEST_TIMEOUT" node --test --test-force-exit --test-timeout=60000 --test-reporter=junit \
  --test-reporter-destination="$out/hidden.xml" --test-reporter=spec --test-reporter-destination="$out/hidden-spec.txt" \
  bench-hidden/*.test.js > "$out/hidden-node.txt" 2>&1
line=$("$PY" "$here/../junit-summary.py" "$out/hidden.xml" "$HIDDEN_TESTS")
echo "$line" >> "$log"
ok=$(printf '%s\n' "$line" | sed -n 's|^hidden: \([0-9]*\)/.*|\1|p'); ok=${ok:-0}
echo "hidden: $((ok + passed))/$TOTAL"
