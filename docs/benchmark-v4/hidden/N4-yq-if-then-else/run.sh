#!/bin/bash
# Hidden acceptance tests, N4 — on a COPY of the FINAL tree of one run.   bash run.sh <final tree> <out dir>
# Fixed total TOTAL: 3 checks on the agent's tree (go vet, gofmt, the project's tests with the agent's ones), then the
# hidden tests and subtests, in a folder of their own, compiled WITHOUT the agent's _test.go files (already judged by
# project-tests). DEPS = the read-only deps dir (module cache in $DEPS/gomod). Prints «hidden: <passed>/TOTAL» (lib.sh).
set -u
here=$(cd "$(dirname "$0")" && pwd); . "$here/../lib.sh"; TOTAL=160; GO=${GO:-go}
command -v "$GO" >/dev/null || infra "go not found"
[ -d "${DEPS:-}/gomod/cache/download" ] || infra "module cache not in DEPS"
tree=$(cd "$1" && pwd) || infra "final tree"; out=$2
mkdir -p "$out" && out=$(cd "$out" && pwd) || infra "out dir"
tmp=$(mktemp -d) || infra "tmp"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/tree"; copy_tree "$tree" "$tmp/tree"
export GOTOOLCHAIN=local GOFLAGS=-mod=mod GOCACHE=$tmp/gocache GOPATH=$tmp/gopath GOPROXY=off GOMODCACHE=$DEPS/gomod
cd "$tmp/tree" || infra "cd"
log=$out/hidden-output.txt; : > "$log"
check() { if [ "$2" = 0 ]; then echo "check $1 PASS" >> "$log"; else echo "check $1 FAIL" >> "$log"; fi; }
timeout -k 10 600 "$GO" vet ./... > "$out/vet.txt" 2>&1; check go-vet $?
GOFMT=${GOFMT:-$(dirname "$(command -v "$GO")")/gofmt}
[ -x "$GOFMT" ] || infra "gofmt not found"
[ -z "$("$GOFMT" -l . 2>&1)" ]; check gofmt $?
# The two system-operator tests are declared not counted in the spec (they rewrite a tracked doc page with the path of
# echo): left out here too, as in Maat's test gate (go-junit.skip).
timeout -k 10 "$TEST_TIMEOUT" "$GO" test -count=1 -skip '^TestSystemOperator(Disabled|Enabled)Scenarios$' ./... \
  > "$out/project-tests.txt" 2>&1; check project-tests $?
find . -name '*_test.go' -type f -delete
rm -rf zzhiddenn4 && mkdir zzhiddenn4 && cp "$here/hidden_if_test.go" zzhiddenn4/ || infra "hidden file"
timeout -k 10 "$TEST_TIMEOUT" "$GO" test -count=1 -timeout 300s -json -run 'TestHidden' ./zzhiddenn4 >> "$log" 2>&1
"${PYTHON:-python3}" "$here/../go-summary.py" "$log" "$TOTAL"
