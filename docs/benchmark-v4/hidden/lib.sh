# lib.sh — shared by the run.sh of the hidden tests (sourced). Fixed rules, written before the first run:
# - the final tree is COPIED (tracked + untracked-not-ignored files, .claude/ excluded): never run in the run copy;
# - a failure of the infrastructure (copy, venv, offline install, a missing tool) prints «hidden: infra-error (…)»
#   and exits 3: the operator may rerun ONCE (run-bench.sh hidden --retry-infra), with a note;
# - anything else, a timeout included, is caused by the tree of the agent: the score is what passed, over the FIXED
#   total of the task (a test that did not run counts as failed).
# WHEELHOUSE: folder with the wheels of requirements-hidden.txt (run-bench.sh wheelhouse): pip never uses the network.
infra() { echo "hidden: infra-error ($*)"; exit 3; }
copy_tree() { # copy_tree <final tree> <dest>: a tracked file the agent deleted stays absent; symlinks stay symlinks
  (cd "$1" && git ls-files -co --exclude-standard -z | grep -zv '^\.claude/' | while IFS= read -r -d '' f; do
     [ -e "$f" ] || [ -L "$f" ] || continue
     cp -RP --parents -- "$f" "$2/" || exit 1
   done) || infra "copy of the final tree"
}
py_venv() { # py_venv <dir>: a venv with the pinned pytest, offline; prints the interpreter
  local hl
  hl=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  [ -d "${WHEELHOUSE:-}" ] || infra "WHEELHOUSE not set"
  "${PYTHON:-python3}" -m venv "$1" >/dev/null 2>&1 || infra "venv"
  "$1/bin/python" -m pip install -q --disable-pip-version-check --no-index --find-links "$WHEELHOUSE" \
    --require-hashes -r "$hl/requirements-hidden.txt" >/dev/null 2>&1 || infra "offline install of pytest"
  echo "$1/bin/python"
}
TEST_TIMEOUT=${TEST_TIMEOUT:-1200}   # seconds for the tests of one run (a hang of the agent's code counts as failed)
