#!/bin/bash
# setup-env.sh <copy> <deps dir> — environment of a copy of git-extras. The suite is bash and bats. Its helpers
# (bats-assert, bats-file, bats-support) come from the git submodule vendor/bats-all, which a copy made with
# `git archive` does not contain: it is cloned once, at the commit the starting commit pins, into <deps dir>/bats-all
# (network open), then copied into the copy's vendor/bats-all, which is private to the copy and git-excluded
# (exclude.txt). Nothing else is downloaded; the suite then runs offline.
set -eu
copy=$1 deps=$2
BATS_ALL_URL=https://github.com/hyperupcall/bats-all
BATS_ALL_COMMIT=a16a4a2cfa744878992a5f5d3f206319dba54158    # the gitlink of vendor/bats-all at the starting commit
[ -f "$copy/bin/git-changelog" ] && [ -f "$copy/tests/test_util.sh" ] || { echo "setup-env: $copy is not a git-extras copy" >&2; exit 1; }
for tool in bats git make column; do
  command -v "$tool" >/dev/null || { echo "setup-env: $tool not found" >&2; exit 1; }
done
case $(bats --version) in *1.14.0*) ;; *) echo "setup-env: bats 1.14.0 expected, found $(bats --version)" >&2; exit 1 ;; esac
grep -q 'path = vendor/bats-all' "$copy/.gitmodules" || { echo "setup-env: vendor/bats-all is not the submodule expected" >&2; exit 1; }
if [ ! -f "$deps/bats-all/load.bash" ]; then
  rm -rf "$deps/bats-all.tmp"
  git clone -q "$BATS_ALL_URL" "$deps/bats-all.tmp"
  git -C "$deps/bats-all.tmp" -c advice.detachedHead=false checkout -q "$BATS_ALL_COMMIT"
  git -C "$deps/bats-all.tmp" submodule update -q --init --recursive
  [ "$(git -C "$deps/bats-all.tmp" rev-parse HEAD)" = "$BATS_ALL_COMMIT" ] || { echo "setup-env: bats-all is not at $BATS_ALL_COMMIT" >&2; exit 1; }
  mv "$deps/bats-all.tmp" "$deps/bats-all"
fi
[ "$(git -C "$deps/bats-all" rev-parse HEAD)" = "$BATS_ALL_COMMIT" ] || { echo "setup-env: $deps/bats-all is not at $BATS_ALL_COMMIT" >&2; exit 1; }
mkdir -p "$copy/vendor/bats-all"
[ -z "$(ls -A "$copy/vendor/bats-all")" ] || { echo "setup-env: $copy/vendor/bats-all is not empty" >&2; exit 1; }
(cd "$deps/bats-all" && tar -c --exclude=.git .) | tar -x -C "$copy/vendor/bats-all"
[ -f "$copy/vendor/bats-all/load.bash" ] || { echo "setup-env: vendor/bats-all/load.bash missing" >&2; exit 1; }
echo "setup-env: vendor/bats-all at $BATS_ALL_COMMIT"
