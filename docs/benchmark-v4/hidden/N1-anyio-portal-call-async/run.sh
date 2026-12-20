#!/bin/bash
# Hidden acceptance tests, N1 — on a COPY of the FINAL tree of one run.   bash run.sh <final tree> <out dir>
# Fixed total: see TOTAL (pytest cases of test_hidden_call_async.py, test_project_suite included).
# Offline: every package from $DEPS/wheels with the hashes of $DEPS/requirements-lock.txt (setup-env.sh of the task).
# The project is installed from the copy of the tree: a tree that does not install or import gives a low score, not an
# infrastructure error. Writes <out dir>/hidden-junit.xml, hidden-output.txt, suite-junit.xml, suite-output.txt.
# Prints «hidden: <passed>/<TOTAL>» (lib.sh for the rules).
set -u
here=$(cd "$(dirname "$0")" && pwd); . "$here/../lib.sh"; TOTAL=123
tree=$(cd "$1" && pwd) || infra "final tree"; out=$2
mkdir -p "$out" && out=$(cd "$out" && pwd) || infra "out dir"
[ -d "${DEPS:-}/wheels" ] && [ -f "$DEPS/requirements-lock.txt" ] || infra "DEPS without the wheels of the task"
tmp=$(mktemp -d) || infra "tmp"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/tree" "$tmp/hidden"; copy_tree "$tree" "$tmp/tree"
"${PYTHON:-python3}" -m venv "$tmp/.hv" >/dev/null 2>&1 || infra "venv"
hp=$tmp/.hv/bin/python
"$hp" -m pip install -q --disable-pip-version-check --no-index --find-links "$DEPS/wheels" --require-hashes \
  -r "$DEPS/requirements-lock.txt" >"$out/install.txt" 2>&1 || infra "offline install of the pinned packages"
cp "$here/test_hidden_call_async.py" "$here/declared-failures.txt" "$tmp/hidden/" || infra "hidden file"
# The tree of the agent: its failure to install is its own result (the tests below then fail).
SETUPTOOLS_SCM_PRETEND_VERSION=4.15.1 "$hp" -m pip install -q --disable-pip-version-check --no-index --no-deps \
  --no-build-isolation -e "$tmp/tree" >>"$out/install.txt" 2>&1
export PATH="$tmp/.hv/bin:$PATH" N1_SUITE_RC="$tmp/suite.rc" HOME="$tmp/home"
mkdir -p "$HOME"; echo 1 > "$N1_SUITE_RC"
# 1. The project's suite on the final tree (the tests of the agent are part of it): the gate's subset, minus the
#    declared failures (declared-failures.txt: «--ignore=<file>» or a test id to deselect).
sel=(); while IFS= read -r t; do case "$t" in ''|\#*) ;; --ignore=*) sel+=("$t") ;; *) sel+=("--deselect=$t") ;; esac
  done < "$tmp/hidden/declared-failures.txt"
# Time budget inside the 3600 s of run-bench.sh (HIDDEN_CAP_S): suite at most 700 s, hidden tests at most 2600 s, and
# 20 s per hidden test (123 x 20 = 2460 s), so a tree that hangs in every test still gets a JUnit report and a score.
( cd "$tmp/tree" && timeout -k 10 700 "$hp" -B -m pytest -q -p no:cacheprovider -o timeout=120 \
    "${sel[@]}" --junitxml="$out/suite-junit.xml" tests > "$out/suite-output.txt" 2>&1; echo $? > "$N1_SUITE_RC" )
# 2. The hidden tests, from a folder of their own: the tree only provides the installed package.
cd "$tmp/hidden" || infra "cd"
timeout -k 10 2600 "$hp" -B -m pytest -q -p no:cacheprovider --rootdir="$tmp/hidden" -o addopts="" \
  -p no:anyio -o timeout=20 --junitxml="$out/hidden-junit.xml" test_hidden_call_async.py > "$out/hidden-output.txt" 2>&1
"$hp" "$here/../junit-summary.py" "$out/hidden-junit.xml" "$TOTAL"
