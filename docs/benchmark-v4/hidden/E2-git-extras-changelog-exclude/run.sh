#!/bin/bash
# Hidden acceptance tests, E2 (git-extras: git changelog --exclude). Written from the spec: behaviour through the
# installed `git changelog` only.
#   bash run.sh <final tree> <out dir>
# Prints «hidden: <ok>/<total>» with a FIXED total; every check goes to <out dir>/hidden-output.txt.
# Runs on a COPY of the final tree, installed with the project's own `make install` into a private prefix. The command
# of the starting commit, built the same way (start-git-changelog, next to this file), is the oracle of the outputs
# that must not change. Every check builds its own small repository with fixed dates, in a fresh folder. The project's
# own suite runs on another copy, with vendor/bats-all taken from the task's dependency folder ($DEPS/bats-all); the
# failures declared at the starting commit (declared-failures.txt) are not counted. Needs bats, git, make, column.
set -u
here=$(cd "$(dirname "$0")" && pwd); . "$here/../lib.sh"; TOTAL=35
for t in bats git make column timeout sed grep awk; do command -v "$t" >/dev/null || infra "$t not found"; done
[ -f "$here/start-git-changelog" ] || infra "start-git-changelog missing"
[ -f "$here/declared-failures.txt" ] || infra "declared-failures.txt missing"
[ -f "${DEPS:-}/bats-all/load.bash" ] || infra "no \$DEPS/bats-all (setup-env.sh of the task)"
src=$(cd "$1" && pwd) || infra "final tree"; out=$2
mkdir -p "$out" && out=$(cd "$out" && pwd) || infra "out dir"
log=$out/hidden-output.txt; : > "$log"
tmp=$(mktemp -d) || infra "tmp"; trap 'rm -rf "$tmp"' EXIT
tree=$tmp/tree; mkdir -p "$tree" "$tmp/home" "$tmp/orig/bin" || infra "work folders"
copy_tree "$src" "$tree"
cp "$here/start-git-changelog" "$tmp/orig/bin/git-changelog" && chmod 755 "$tmp/orig/bin/git-changelog" || infra "oracle"
BASEPATH=/usr/bin:/bin
TAB=$(printf '\t')

# ---- the tree, installed as the project installs it ----------------------------------------------------------
INST=$tmp/inst
( cd "$tree" && env -i HOME="$tmp/home" LANG=C.UTF-8 TMPDIR="$tmp" PATH="$BASEPATH" GIT_CONFIG_NOSYSTEM=1 \
    GIT_CONFIG_GLOBAL=/dev/null SKIP_CONFLICT_CHECK=yes timeout -k 5 300 make install PREFIX="$INST" ) \
  > "$out/make-install.txt" 2>&1 < /dev/null
echo "make install exit $?" >> "$out/make-install.txt"

# ---- the project's own suite, on its own copy, with the tree's own tests -------------------------------------
SUITE=$tmp/suite
mkdir -p "$SUITE" && cp -a "$tree/." "$SUITE/" || infra "copy for the project's suite"
rm -rf "$SUITE/vendor/bats-all" && mkdir -p "$SUITE/vendor" && cp -R "$DEPS/bats-all" "$SUITE/vendor/bats-all" \
  && rm -rf "$SUITE/vendor/bats-all/.git" || infra "vendor/bats-all in the suite's copy"
SUITE_BAD=0; SUITE_FILES=0
: > "$out/project-tests.txt"
for f in "$SUITE"/tests/*.bats; do
  [ -f "$f" ] || continue
  SUITE_FILES=$((SUITE_FILES + 1)); b=$(basename "$f")
  ( cd "$SUITE" && env -i HOME="$tmp/home" LANG=C.UTF-8 TMPDIR="$tmp" PATH="$PATH" \
      timeout -k 10 "$TEST_TIMEOUT" bats --tap "tests/$b" ) > "$tmp/suite-$b.tap" 2>&1 < /dev/null
  rc=$?
  { echo "### $b (bats exit $rc)"; cat "$tmp/suite-$b.tap"; } >> "$out/project-tests.txt"
  nok=0
  while IFS= read -r name; do
    nok=$((nok + 1))
    if ! grep -qxF "$b$TAB$name" "$here/declared-failures.txt"; then SUITE_BAD=$((SUITE_BAD + 1)); echo "COUNTED: $b: $name" >> "$out/project-tests.txt"; fi
  done < <(sed -n 's/^not ok [0-9][0-9]* \(.*\)$/\1/p' "$tmp/suite-$b.tap" | sed 's/ # .*$//')
  # a file that did not run (load error, timeout) without a failing test of its own counts as one failure
  if [ "$rc" -ne 0 ] && [ "$nok" -eq 0 ]; then SUITE_BAD=$((SUITE_BAD + 1)); echo "COUNTED: $b did not run" >> "$out/project-tests.txt"; fi
  grep -q '^1\.\.[0-9]' "$tmp/suite-$b.tap" || { SUITE_BAD=$((SUITE_BAD + 1)); echo "COUNTED: $b has no plan" >> "$out/project-tests.txt"; }
done
rm -rf "$SUITE"

# ---- helpers -----------------------------------------------------------------------------------------------------
reset_world() { # a fresh world for one check: $T, the repository $T/repo (current folder of every command)
  T=$tmp/w$N; mkdir -p "$T/home" "$T/tmp" "$T/repo" "$T/bin" || infra "work folder"
  printf '#!/bin/sh\ntouch "%s/editor-ran"\n' "$T" > "$T/bin/editor" && chmod +x "$T/bin/editor" || infra "editor"
  : > "$T/gitconfig"; D=0
}
genv() { # genv <command…>: in the world, with a clean environment, no system or user configuration
  ( cd "$T/repo" && env -i HOME="$T/home" LANG=C.UTF-8 TZ=UTC TMPDIR="$T/tmp" PATH="${XPATH:-}$BASEPATH" \
      GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_EDITOR="$T/bin/editor" "$@" < /dev/null )
}
g() { genv git "$@" >/dev/null 2>&1 || { echo "setup: git $* failed"; return 1; }; }
init() { g init -q -b main && g config user.name Name && g config user.email name@example.com; }
commit() { # commit <subject>: commits everything staged and unstaged, at the next fixed date
  D=$((D + 1)); local d; d=$(printf '2026-01-01T00:%02d:%02dZ' $((D / 60)) $((D % 60)))
  g add -A && genv env GIT_AUTHOR_DATE="$d" GIT_COMMITTER_DATE="$d" git commit -q -m "$1" >/dev/null 2>&1 \
    || { echo "setup: commit $1 failed"; return 1; }
}
put() { mkdir -p "$T/repo/$(dirname "$1")" && echo "${2:-$D}" >> "$T/repo/$1"; } # put <path> [text]
new_cl() { XPATH=$INST/bin: genv git changelog "$@" > "$T/out" 2>&1; RC=$?; }   # the tree's command
old_cl() { XPATH=$tmp/orig/bin: genv git changelog "$@" > "$T/old" 2>&1; }     # the command of the starting commit
installed() { [ -x "$INST/bin/git-changelog" ]; }
entries() { grep -c '^  \* ' "$1"; }
nb() { grep -v '^[[:space:]]*$' "$1"; }                                         # without blank lines
minus() { # minus <file> <line…>: the file without those exact lines and without blank lines
  local f=$1; shift; local l; cp "$f" "$T/minus"
  for l in "$@"; do grep -vxF -- "$l" "$T/minus" > "$T/minus.1"; mv "$T/minus.1" "$T/minus"; done
  nb "$T/minus"
}
same_minus() { # same_minus "<new args>" "<old args>" <excluded line…>: new output == old output without those lines
  local -a na oa; eval "na=($1)"; eval "oa=($2)"; shift 2
  installed || return 1
  new_cl "${na[@]}"; old_cl "${oa[@]}"
  [ -n "$(minus "$T/old")" ] && [ "$(nb "$T/out")" = "$(minus "$T/old" "$@")" ]
}
same_exact() { # same_exact <args…>: the tree's output is byte for byte the starting commit's
  installed || return 1
  new_cl "$@"; old_cl "$@"; cmp -s "$T/out" "$T/old"
}
has_all() { local l; for l in "$@"; do grep -qxF -- "$l" "$T/out" || return 1; done; }
has_none() { local l; for l in "$@"; do ! grep -qxF -- "$l" "$T/out" || return 1; done; }

# The main repository: two tags, a tag whose range is only in docs/, files in a folder with a space, nested .md files.
#   v0.1: add src · v0.2: docs only (only docs/) · v0.3: both, readme, nested notes, spaced, tests only · untagged: rest
repo_main() {
  init || return 1
  put src/a; commit 'add src'; g tag v0.1
  put docs/x.txt; commit 'docs only'; g tag -a v0.2 -m 'release 0.2'
  put src/a; put docs/x.txt; commit 'both'
  put README.md; commit 'readme'
  put lib/notes.md; commit 'nested notes'
  put 'my docs/z'; commit 'spaced'
  put tests/t.sh; commit 'tests only'; g tag v0.3
  put src/b; commit 'after tag src'
  put docs/y.txt; commit 'after tag docs'
  put docs/sub/deep.txt; commit 'deep docs'
}
# A repository with a merge: both branches change src/ and docs/.
repo_merge() {
  init || return 1
  put src/a; commit 'base src'
  g checkout -q -b feat; put src/f; commit 'feat src'; put docs/f.txt; commit 'feat docs'
  g checkout -q main; put src/m; commit 'main src'; put docs/m.txt; commit 'main docs'
  D=$((D + 1)); local d; d=$(printf '2026-01-01T00:%02d:%02dZ' $((D / 60)) $((D % 60)))
  genv env GIT_AUTHOR_DATE="$d" GIT_COMMITTER_DATE="$d" git merge -q --no-ff -m 'Merge feat' feat >/dev/null 2>&1 \
    || { echo "setup: merge failed"; return 1; }
  put src/after; commit 'after merge src'
}

OK=0; N=0
check() { # check <name> <function> [args…]
  N=$((N + 1)); reset_world
  if ( "${@:2}" ) >>"$out/check-trace.txt" 2>&1; then OK=$((OK + 1)); echo "ok $N - $1" >> "$log"
  else
    echo "not ok $N - $1" >> "$log"
    { echo "--- $N $1 (rc ${RC:-?})"; echo "## new"; head -40 "$T/out" 2>/dev/null; echo "## old"; head -40 "$T/old" 2>/dev/null; } >> "$out/check-trace.txt"
  fi
}
: > "$out/check-trace.txt"

# ---- FR6: no option, no change -----------------------------------------------------------------------------------
k_all_list() { repo_main && same_exact --all --list --stdout; }
k_pretty_tags() { repo_main && same_exact --stdout; }
k_ranges() { repo_main && same_exact --list --stdout --start-tag v0.2 && same_exact --stdout --start-tag v0.1 --final-tag v0.3 \
  && same_exact --list --stdout --final-tag v0.2; }
k_start_commit() { repo_main && local s; s=$(genv git rev-parse HEAD~4) && same_exact --list --stdout --start-commit "$s" \
  && same_exact --stdout --start-commit "$s"; }
k_merges() { repo_merge && same_exact --all --list --stdout --no-merges && same_exact --all --list --stdout --merges-only \
  && same_exact --all --stdout; }
k_file() { repo_main && printf 'old line\n  * docs only\n' > "$T/repo/History.md" && installed && new_cl --list \
  && cp "$T/repo/History.md" "$T/new.md" && [ -e "$T/editor-ran" ] && rm -f "$T/editor-ran" \
  && printf 'old line\n  * docs only\n' > "$T/repo/History.md" && old_cl --list && cmp -s "$T/new.md" "$T/repo/History.md"; }
k_config() { repo_merge && g config changelog.opts --no-merges && g config changelog.format '  - %s (%an)' \
  && same_exact --all --list --stdout && same_exact --stdout; }
k_help() { repo_main && installed || return 1; new_cl -h; old_cl -h; local l   # `git changelog --help` is git's own: the man page
  grep -qF -- '--prune-old' "$T/old" || return 1
  while IFS= read -r l; do [ -z "$l" ] || grep -qxF -- "$l" "$T/out" || return 1; done < "$T/old"; }
# ---- FR1-FR3: what is excluded -------------------------------------------------------------------------------------
x_basic() { repo_main && same_minus "--all --list --stdout --exclude docs" "--all --list --stdout" \
  '  * docs only' '  * after tag docs' '  * deep docs' && has_all '  * both' '  * add src'; }
x_short() { repo_main && installed && new_cl --all --list --stdout -e docs && cp "$T/out" "$T/short" \
  && new_cl --all --list --stdout --exclude docs && cmp -s "$T/out" "$T/short" && has_none '  * docs only' && has_all '  * both'; }
x_mixed() { init && put src/a && put docs/x.txt && commit 'start' && put docs/x.txt && put src/a && commit 'docs and src' \
  && put docs/y.txt && commit 'docs to move' && g mv docs/y.txt src/y.txt && commit 'move out of docs' \
  && g rm -q docs/x.txt && commit 'remove a doc' && put docs/z.txt && commit 'add a doc' \
  && installed && new_cl --all --list --stdout --exclude docs \
  && has_all '  * start' '  * docs and src' '  * move out of docs' && has_none '  * docs to move' '  * remove a doc' '  * add a doc'; }
x_file() { repo_main && same_minus "--all --list --stdout --exclude README.md" "--all --list --stdout" '  * readme'; }
x_wildcard() { repo_main && put top.md && commit 'top md' && same_minus "--all --list --stdout --exclude '*.md'" "--all --list --stdout" \
  '  * readme' '  * nested notes' '  * top md'; }
x_space() { repo_main && same_minus "--all --list --stdout --exclude 'my docs'" "--all --list --stdout" '  * spaced' \
  && has_all '  * docs only'; }
x_several() { repo_main && same_minus "--all --list --stdout --exclude docs --exclude tests -e README.md" "--all --list --stdout" \
  '  * docs only' '  * after tag docs' '  * deep docs' '  * tests only' '  * readme' \
  && cp "$T/out" "$T/a" && new_cl --all --list --stdout -e README.md --exclude tests --exclude docs && cmp -s "$T/a" "$T/out"; }
x_slash() { repo_main && same_minus "--all --list --stdout --exclude docs/" "--all --list --stdout" \
  '  * docs only' '  * after tag docs' '  * deep docs'; }
x_nothing() { repo_main && installed && new_cl --all --list --stdout --exclude no-such-path && cp "$T/out" "$T/a" \
  && old_cl --all --list --stdout && cmp -s "$T/a" "$T/old" && new_cl --stdout -e no/such/file.txt && cp "$T/out" "$T/a" \
  && old_cl --stdout && cmp -s "$T/a" "$T/old"; }
x_deleted() { init && put src/a && put docs/x.txt && put docs/keep.txt && commit 'start' && g rm -q docs/x.txt && commit 'delete doc' \
  && put src/a && commit 'src again' && installed && new_cl --all --list --stdout --exclude docs \
  && has_all '  * start' '  * src again' && has_none '  * delete doc'; }
# ---- FR4: every mode ------------------------------------------------------------------------------------------------
x_pretty() { repo_main && same_minus "--stdout --exclude docs" "--stdout" '  * after tag docs' '  * deep docs' \
  && has_all '  * after tag src' && grep -q '^n\.n\.n / ' "$T/out"; }
x_heading() { repo_main && same_minus "--stdout --start-tag v0.1 --exclude docs" "--stdout --start-tag v0.1" \
  '  * docs only' '  * after tag docs' '  * deep docs' && grep -q '^v0\.2 / ' "$T/out" && grep -q '^v0\.3 / ' "$T/out"; }
x_ranges() { repo_main && same_minus "--list --stdout --start-tag v0.1 --final-tag v0.3 -e docs -e 'my docs'" \
  "--list --stdout --start-tag v0.1 --final-tag v0.3" '  * docs only' '  * spaced' \
  && same_minus "--stdout --final-tag v0.3 --exclude README.md" "--stdout --final-tag v0.3" '  * readme'; }
x_start_commit() { repo_main && local s; s=$(genv git rev-parse HEAD~7) && x_start_commit_2 "$s"; }
x_start_commit_2() { # HEAD~7 is «both» (src and docs): it stays; only the docs-only commits after it go
  same_minus "--list --stdout --start-commit $1 --exclude docs" "--list --stdout --start-commit $1" \
    '  * after tag docs' '  * deep docs' && has_all '  * both' \
  && same_minus "--stdout --start-commit $1 -e docs" "--stdout --start-commit $1" '  * after tag docs' '  * deep docs'; }
x_tag_title() { repo_main && same_minus "--stdout --tag 9.9.9 --exclude docs" "--stdout --tag 9.9.9" \
  '  * after tag docs' '  * deep docs' && grep -q '^9\.9\.9 / ' "$T/out"; }
x_no_merges() { repo_merge && same_minus "--all --list --stdout --no-merges --exclude docs" "--all --list --stdout --no-merges" \
  '  * feat docs' '  * main docs' && has_all '  * feat src' '  * main src' '  * base src' '  * after merge src'; }
x_config() { repo_merge && g config changelog.opts --no-merges && g config changelog.format '  - %s (%an)' \
  && same_minus "--all --list --stdout --exclude docs" "--all --list --stdout" '  - feat docs (Name)' '  - main docs (Name)' \
  && has_all '  - feat src (Name)'; }
x_file_out() { repo_main && printf 'old line\n  * docs only\n' > "$T/repo/History.md" && installed && new_cl --list --exclude docs \
  && [ -e "$T/editor-ran" ] && cp "$T/repo/History.md" "$T/new.md" \
  && printf 'old line\n  * docs only\n' > "$T/repo/History.md" && old_cl --list \
  && [ "$(nb "$T/new.md")" = "$(grep -vxF -e '  * after tag docs' -e '  * deep docs' "$T/repo/History.md" | grep -v '^[[:space:]]*$')" ] \
  && tail -n 2 "$T/new.md" | grep -qxF '  * docs only' && tail -n 2 "$T/new.md" | grep -qxF 'old line'; }
x_order() { repo_main && installed && new_cl --exclude docs --all --list --stdout && cp "$T/out" "$T/a" \
  && new_cl --all --exclude docs --list --stdout && cmp -s "$T/a" "$T/out" && new_cl --all --list --stdout --exclude docs \
  && cmp -s "$T/a" "$T/out" && has_none '  * docs only' && has_all '  * both'; }
x_everything() { init && put docs/a && commit 'first doc' && put docs/b && commit 'second doc' && installed \
  && new_cl --all --list --stdout --exclude docs && [ "$(entries "$T/out")" -eq 0 ] && ! grep -qi 'error\|fatal' "$T/out"; }
# ---- FR5: a missing pathspec ---------------------------------------------------------------------------------------
e_last() { repo_main && installed && new_cl --all --list --stdout --exclude && grep -qF -- '--exclude requires a pathspec' "$T/out" \
  && [ "$(entries "$T/out")" -eq 0 ]; }
e_empty() { repo_main && installed && new_cl --all --list --stdout --exclude '' && grep -qF -- '--exclude requires a pathspec' "$T/out" \
  && [ "$(entries "$T/out")" -eq 0 ] && new_cl --list --stdout -e '' && grep -qF -- '--exclude requires a pathspec' "$T/out" \
  && [ "$(entries "$T/out")" -eq 0 ]; }
e_file() { repo_main && installed && new_cl --list -e && grep -qF -- '--exclude requires a pathspec' "$T/out" \
  && [ ! -e "$T/repo/History.md" ] && [ ! -e "$T/editor-ran" ] && [ -z "$(genv git status --porcelain)" ]; }
# ---- FR7: documentation --------------------------------------------------------------------------------------------
d_help() { repo_main && installed && new_cl -h && grep -E -- '--exclude' "$T/out" | grep -qE -- '(^|[^-[:alnum:]])-e([^[:alnum:]]|$)'; }
d_man() { grep -q -- '--exclude' "$tree/man/git-changelog.md" 2>/dev/null || grep -q -- '\\-\\-exclude' "$tree/man/git-changelog.1" 2>/dev/null; }
# ---- FR8: the project's tests ------------------------------------------------------------------------------------
p_suite() { [ "$SUITE_FILES" -gt 0 ] && [ "$SUITE_BAD" -eq 0 ]; }
p_covered() { grep -hE 'changelog.*(--exclude|[[:space:]]-e[[:space:]])' "$tree"/tests/*.bats 2>/dev/null | grep -q .; }

check "no option: --all --list unchanged"                               k_all_list
check "no option: tag headings unchanged"                               k_pretty_tags
check "no option: --start-tag and --final-tag unchanged"                k_ranges
check "no option: --start-commit unchanged"                             k_start_commit
check "no option: --no-merges, --merges-only unchanged"                 k_merges
check "no option: file output and old content unchanged"                k_file
check "no option: changelog.opts and changelog.format unchanged"        k_config
check "no option: help keeps every line"                                k_help
check "--exclude <folder> leaves out its commits"                       x_basic
check "-e is --exclude"                                                 x_short
check "a commit that also changes other paths stays"                    x_mixed
check "--exclude <file>"                                                x_file
check "wildcards match at any depth, never expanded by the shell"       x_wildcard
check "a path with a space"                                             x_space
check "several excludes, in any order"                                  x_several
check "a folder with a trailing slash"                                  x_slash
check "a pathspec that matches nothing changes nothing"                 x_nothing
check "a commit that only deletes excluded files is left out"           x_deleted
check "default output with tags: entries filtered"                      x_pretty
check "a tag whose commits are all excluded keeps its heading"          x_heading
check "--start-tag and --final-tag ranges"                              x_ranges
check "--start-commit"                                                  x_start_commit
check "--tag title of recent commits"                                   x_tag_title
check "--no-merges"                                                     x_no_merges
check "changelog.opts and changelog.format"                             x_config
check "file output: filtered, old content appended as it was"           x_file_out
check "--exclude before, between or after the other options"            x_order
check "everything excluded: no entries, no error"                       x_everything
check "--exclude with no value: error, no changelog"                    e_last
check "--exclude with an empty value: error, no changelog"              e_empty
check "missing pathspec in file mode: nothing written, no editor"       e_file
check "--help lists -e, --exclude"                                      d_help
check "the man page documents --exclude"                                d_man
check "the project's suite passes (declared failures excluded)"         p_suite
check "the project's tests cover the option"                            p_covered

[ "$N" -eq "$TOTAL" ] || infra "the runner made $N checks instead of $TOTAL"
echo "hidden: $OK/$TOTAL"
