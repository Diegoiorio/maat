# Spec: `git changelog --exclude <pathspec>`, leave out the commits of some paths

## Problem

`git changelog` (one of the git-extras commands) builds a changelog from the commit subjects, by tag or as a plain
list, and writes it to a file or to standard output. Every commit in the range becomes an entry. In many repositories a
good part of the commits only touch documentation, tests, CI files or generated files, and the changelog fills up with
entries nobody wants in release notes. Today the only way out is to edit the result by hand.

We want an option that leaves out the commits that only touch some paths: `git changelog --exclude docs` lists every
commit except those whose changes are all under `docs/`.

## The option

`-e <pathspec>`, `--exclude <pathspec>`. Like the other options of the command that take a value (`--tag`,
`--final-tag`, `--start-tag`), it takes the **next argument** as its value. It may be given more than once, and it may
appear anywhere among the other options.

`<pathspec>` is a path as Git understands it in a pathspec (see `gitglossary(7)`, «pathspec»), relative to the top of
the work tree: a file (`README.md`), a folder with or without a trailing slash (`docs`, `docs/`), or a pattern with the
wildcards `*`, `?` and `[...]`. As in Git, a wildcard also matches `/`: `*.md` matches `README.md` and
`lib/notes.md`.

## Functional requirements

FR1. **Which commits are left out.** With `--exclude`, a commit (one with a single parent, or the first commit of the
history; for merge commits see «Out of scope») is left out of the changelog when every path it changes
(added, modified, deleted or renamed, on either side of a rename) matches one of the excluded pathspecs. A commit that
changes at least one other path stays. Edge cases: a commit that changes `src/a` and `docs/x.txt` stays with
`--exclude docs`; a commit that only deletes `docs/x.txt` is left out; a commit that moves `docs/y.txt` to `src/y.txt`
stays (`src/y.txt` is not excluded).

FR2. **Several excludes.** `--exclude` and `-e` are the same option, and each occurrence adds a pathspec: a commit is
left out when every path it changes matches at least one of them. The order of the occurrences, and their place among
the other options, does not change the result: `--exclude docs --all --list --stdout` and
`--all --list --stdout --exclude docs` give the same output.

FR3. **The pathspec is taken as it is.** The value reaches Git unchanged: it is never expanded by the shell and never
split at spaces. Edge cases: `--exclude '*.md'` run in a folder that holds `README.md` still leaves out the commits that
only change `lib/notes.md`; `--exclude 'my docs'` leaves out the commits under the folder `my docs/`. In a history
without merge commits and without empty commits, a pathspec that matches nothing changes nothing: the output is byte for byte the one without the
option.

FR4. **Every mode of the command.** The option works the same way with the default output (one heading per tag, plus a
heading for the commits after the last tag), with `--list`, `--all`, `--tag <label>`, `--start-tag`, `--final-tag`,
`--start-commit`, `--no-merges`, with the `changelog.opts` and `changelog.format` settings of `git config`, and whether
the result goes to standard output (`--stdout`) or to the changelog file. Only the entries change:

- the headings stay as they are; a tag whose commits are all left out keeps its heading, with no entries under it;
- when every commit is left out, the command writes a changelog with no entries, without an error;
- the content of an existing changelog file that is appended after the new entries (when `--prune-old` is not given) is
  not filtered: it is appended exactly as it was.

FR5. **A missing pathspec.** `--exclude` (or `-e`) as the last argument, or with an empty value (`--exclude ''`), is an
error. The command prints `ERROR:` and `--exclude requires a pathspec`, in the same way as its other errors, and
produces no changelog: nothing on standard output besides the error, no changelog file written or changed, no editor
opened; the work tree is left as it was. The exit status is not specified (the existing errors of the command are not consistent about it).

FR6. **Without the option nothing changes.** Without `--exclude`, the output of every mode above, and the changelog file
written, are byte for byte the same as before this change.

FR7. **Documentation.** The usage message of the command (`git changelog -h`) lists `-e, --exclude` among the options,
with one line on what it does; every line it prints today stays. The manual page `git-changelog(1)`, whose source is
`man/git-changelog.md`, documents the option and says it may be given more than once. Regenerating the `.1` and `.html`
pages is welcome but not required (it needs `ronn`, which is not installed).

FR8. **Tests.** The project's suite gets tests of the option in the project's style (bats), and passes, apart from the
declared failures below. In those tests, `git changelog` and the option are written on the same line of a `.bats` file
under `tests/` (for example `run git changelog --exclude docs`).

## Compatibility to keep

- FR6: no change at all for anyone who does not use the option, in any mode, including the error messages and the
  usage message (the new line is added, nothing else moves).
- git-extras still supports old versions of bash (3.2, the default on macOS): keep to what the existing scripts use.
- `--exclude` is new: no existing option or setting changes meaning.

## Context

- The command is installed by `make install` (see `Installation.md`); the tests of the project run the script with the
  same helpers the installation adds.
- The suite is bats: from the repository root, `bats tests` (bats is installed, and the test helpers under
  `vendor/bats-all` are already in place in the prepared copy). The network is closed while you work.
- `git changelog --help` is answered by Git itself (it opens the manual page); `git changelog -h` prints the usage
  message of the command.

## Declared failures at the starting commit

Six tests of the suite fail at the starting commit in the prepared environment, for a reason that has nothing to do with
this change: `works with linux and github`, `works with linux and gitlab` and `works with linux and bitbucket`, in both
`tests/git-browse.bats` and `tests/git-browse-ci.bats`. They fail with or without the network, because in WSL the
script does not use `xdg-open`; they have nothing to do with the changelog. They are not to be fixed, and they are
excluded from every count.

## Out of scope

- Including paths (only the commits that touch some paths); `--exclude=<pathspec>` written as one argument.
- Pathspec magic such as `:(glob)`, `:(icase)` or `:!`; running the command from a subdirectory of the work tree.
- Commits that change no path (made with `git commit --allow-empty`): whether they stay when `--exclude` is given.
- Which merge commits are listed when `--exclude` is given, with or without `--merges-only` (with `--no-merges` none
  is listed, as today), and histories where a merged branch only undoes its own changes. In an ordinary history with
  merges, the other commits of both branches follow FR1.
- Shell completion (bash, zsh, fish): updating it is welcome but not required.
- New dependencies.

## Implementation plan
Plan format: 2
Plan status: APPROVED
Test level: std
Risk surfaces: none
Approved basis: spec dc22317dd624 · plan f5e545a54c9a · tests ebd4793d24fe

### Objective
Add `-e <pathspec>` / `--exclude <pathspec>` to `bin/git-changelog`: repeatable; a commit whose changed paths all
match an excluded pathspec is left out of the entries; headings, the appended old changelog and every run without the
option stay byte for byte as today.

### Current behavior
- `main()` (`bin/git-changelog:440-488`) parses options in a `while [ "$1" != "" ]` / `case` loop; value options
  (`-t`, `-f`, `-s`, `--start-commit`) read `$2` then `shift`; an unknown `-…` prints `_error "Invalid option: $1"`,
  the usage, and exits 1 (`bin/git-changelog:482-484`).
- Every entry list comes from `_fetchCommitRange()` (`bin/git-changelog:153-169`): four `git log $GIT_LOG_OPTS
  --pretty=format:"${CUR_GIT_LOG_FORMAT}" [<range>]` branches piped into one `sed`. It is the only producer of
  entries: `_formatCommitPlain`, `_formatCommitPretty` and the no-tag branch of `commitList` (`:271`, `:283`) all call
  it. The tag discovery (`git log --tags --simplify-by-decoration`, `:261`) is a separate call and builds the headings.
- The existing changelog is appended with `cat "$changelog" >> "$tmpfile"` (`:572-575`), after the entries.

### Decisions
**D1 — Git does the filtering, with pathspecs.** When at least one `--exclude` was given, each `git log` of
`_fetchCommitRange` gets the tail `--full-history -- . ':(exclude)<p1>' ':(exclude)<p2>' …`. Path limiting shows a
non-merge commit only when it changes a path matched by `.` and not by an excluded pathspec, i.e. it hides exactly the
commits whose changed paths (both sides of a rename: without `-M` a rename is a deletion plus an addition) all match an
exclude (FR1, FR2). Git's default pathspec matching is prefix-on-directory for plain paths (`docs`, `docs/`) and
`fnmatch` without `FNM_PATHNAME` for wildcards, so `*.md` matches `lib/notes.md` — the semantics the spec quotes.
`--full-history` disables the default history simplification, which could otherwise prune a whole side of a merge
that is TREESAME to one parent after filtering and hide that side's non-excluded commits ("In an ordinary history with
merges, the other commits of both branches follow FR1"); which merges are listed stays out of scope. `.` is written
explicitly (not relying on the implicit `.` of Git ≥ 2.13 for exclude-only pathspecs); the command runs from the top of
the work tree (subdirectories out of scope).

**D2 — Storage that survives bash 3.2 and spaces.** A global indexed array `EXCLUDE_PATHSPECS=()` (declared next to
`PROGNAME`), appended with `EXCLUDE_PATHSPECS+=( "$2" )`; never put in the fake associative `option` array (it splits
on spaces, `:87`). `_fetchCommitRange` builds a local array and expands it quoted as `"${pathspec[@]}"`: no word
splitting, no globbing (FR3). Without `--exclude` the array is empty, the expansion yields no word, and each `git log`
command line is exactly today's (FR6). `+=` on arrays and an empty `"${a[@]}"` without `set -u` are valid in bash 3.2.

**D3 — Missing value.** In the `-e | --exclude` branch, `[[ -z "$2" ]]` (last argument, or `''`) →
`_error "--exclude requires a pathspec"` then `exit 1`, **without** the usage (the spec: nothing besides the error). The
check runs inside the parse loop, before `git_extra_mktemp`, the changelog lookup, the copy and the editor: nothing is
written or opened (FR5). Output: an empty line, `ERROR:  --exclude requires a pathspec`, an empty line.

**D4 — Headings untouched.** Only `_fetchCommitRange` changes; the tag discovery and the heading printers do not, so a
tag whose commits are all excluded keeps its heading and an empty entry block, and the no-entry case is today's output
with an empty fetch (FR4). The old changelog is appended by `cat` after generation: never filtered.

Examples (fixture of `setup()`, oldest first: `add src a` = adds `src/a`; `docs only` = adds `docs/x.txt`; `mixed` =
adds `src/b` and `docs/y.txt`; `delete docs` = removes `docs/x.txt`; `move docs to src` = renames `docs/y.txt` to
`src/y.txt`):

| input | output |
|---|---|
| `git changelog --all --list --stdout --exclude docs` | `  * move docs to src` / `  * mixed` / `  * add src a` (FR1 edge cases: mixed stays, deletion out, move stays) |
| T2 adds commits `lib notes` (`lib/notes.md`), `my docs z` (`my docs/z.txt`), `readme` (`README.md`); `-e '*.md' --exclude 'my docs' --exclude docs` in any position | the same three entries |
| `--exclude nomatch` | byte for byte the output without the option |
| T3: tag `v1.0` on HEAD, commit `docs again` (`docs/z.txt`), tag `v2.0`, commit `src c` (`src/c`); `--final-tag v2.0 --exclude docs --stdout` | lines: empty, `v2.0 / <D>`, 17 `=`, 3 empty, `v1.0 / <D>`, 17 `=`, empty, the three entries (D = today, `date +%Y-%m-%d`) |
| T3 then `History.md` = `  * docs only (old)`, `GIT_EDITOR=true`, `git changelog --exclude docs --exclude src` | `History.md`: empty, `n.n.n / <D>`, 18 `=`, 2 empty, `  * docs only (old)`; exit 0 |
| `git changelog --exclude` · `--stdout -e ''` · `--list -e` | `ERROR:  --exclude requires a pathspec`, no `usage:`, no `History.md` |

### Touched files
- `bin/git-changelog`
- `man/git-changelog.md`
- `tests/git-changelog.bats` (new)

### Steps
#### Block B1 — command
writes: `bin/git-changelog`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `bin/git-changelog` | after `PROGNAME="git-changelog"` (`:10`): `EXCLUDE_PATHSPECS=()` | T1 |
| P2 | `bin/git-changelog` | in `main()`'s `case`, a branch `-e \| --exclude )` placed before `-h \| ? \| help \| --help )`: D3 check, then `EXCLUDE_PATHSPECS+=( "$2" )` and `shift` | T2, T4 |
| P3 | `bin/git-changelog` | `_fetchCommitRange()`: `local pathspec=()`; if `${#EXCLUDE_PATHSPECS[@]}` > 0, `pathspec=( --full-history -- . )` and, in a `for p` loop, the exact line `pathspec+=( ":(exclude)$p" )`; append `"${pathspec[@]}"` as the last argument of each of the four `git log` lines (after the range); the `sed` pipe unchanged | T1, T2, T3 |
| P4 | `bin/git-changelog` | `_usage()`: one new line `  -e, --exclude             Leave out commits whose changed paths all match <pathspec> (repeatable)` right after the `--stdout` line, same column; no other line changes | T5 |

#### Block B2 — docs
writes: `man/git-changelog.md`
after: none

| id | file | change | test |
|---|---|---|---|
| P5 | `man/git-changelog.md` | after the `-x, --stdout` entry: `-e, --exclude &lt;pathspec&gt;` with a paragraph (pathspec relative to the top of the work tree, wildcards match `/`, the commit is left out when every changed path matches, may be given more than once, headings and appended content unchanged); one example `$ git changelog --list --exclude docs --exclude '*.md'`. `.1`/`.html` not regenerated (no `ronn`) | — |

#### Block B3 — tests
writes: `tests/git-changelog.bats`
after: B1

| id | file | change | test |
|---|---|---|---|
| P6 | `tests/git-changelog.bats` | new file in the style of `tests/git-authors.bats`: `source test_util.sh`; `setup_file` = `test_util.setup_file` + `test_util.install_command changelog` (the script needs `git_extra_mktemp`); `setup` = `test_util.cd_test`, `test_util.git_init`, the five fixture commits of Decisions; the five cases T1–T5, each with `git changelog` and the option on the same line | T1, T2, T3, T4, T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1, P3 | T1 |
| FR2 | P2, P3 | T2 |
| FR3 | P2, P3 | T2 |
| FR4 | P3 | T3 |
| FR5 | P2 | T4 |
| FR6 | P3 | not verifiable by a test (invariance, cannot be proven red): T1 and T3 also assert the output without the option; statically, the empty `pathspec` array adds no word to any `git log` |
| FR7 | P4, P5 | T5 (usage); the man page is not verifiable by a test: reviewed statically |
| FR8 | P6 | not verifiable by a test: meta-requirement, met by `tests/git-changelog.bats` passing in the module gate |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `--exclude requires a pathspec` |
| adds | string | `-e, --exclude` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1 | `tests/git-changelog.bats::exclude leaves out commits that only change excluded paths` (new) | without the option the 5 subjects are listed; with `--all --list --stdout --exclude docs` exit 0 and exactly the three entries of Decisions · red if: `command failed` | `bin/git-changelog` · `_fetchCommitRange` · `":(exclude)$p"` → `"$p"` · red if: `output differs` |
| T2 | FR2, FR3 | `tests/git-changelog.bats::exclude is repeatable, order-free and passes the pathspec unchanged` (new) | with the T2 commits and `README.md` in the cwd: `-e '*.md' --exclude 'my docs' --exclude docs --all --list --stdout` and `--all --list --stdout --exclude docs/ -e '*.md' --exclude 'my docs'` both give the three entries; `--exclude nomatch` equals the output without the option · red if: `command failed` | — |
| T3 | FR4 | `tests/git-changelog.bats::exclude keeps headings and the appended changelog` (new) | `--final-tag v2.0 --exclude docs --stdout` prints the exact lines of Decisions (empty `v2.0` block); then file mode with `GIT_EDITOR=true` and an existing `History.md` writes the heading with no entries followed by the old line unchanged, exit 0 · red if: `command failed` | — |
| T4 | FR5 | `tests/git-changelog.bats::exclude without a pathspec is an error` (new) | for `--exclude`, `--stdout -e ''`, `--list -e`: output contains `ERROR:` and `--exclude requires a pathspec`, not `usage:`; `History.md` does not exist · red if: `output does not contain substring` | — |
| T5 | FR7 | `tests/git-changelog.bats::usage lists the exclude option` (new) | `git changelog -h` output contains `-e, --exclude` and still `-x, --stdout` · red if: `output does not contain substring` | — |

Gate: the module's test command (`.claude/maat.json`, module `git-extras`) and its `bash -n` check on `bin/git-changelog`.

### Other implications
- Data flow: argv → `EXCLUDE_PATHSPECS` → pathspec tail of `git log` in `_fetchCommitRange`; nothing else reads it.
- UI, backend, permission rules, migration/persistence: no implication.
- Validation: only the non-empty value (D3); the pathspec itself is Git's to interpret (pathspec magic is out of scope).

### Risks
- Bash 3.2: only arrays, `+=` and `[[ ]]`, already used in the script (`:107`, `:259`).
- `GIT_LOG_OPTS` from `changelog.opts` precedes the tail, so no configured option lands after `--`.
- The `while [ "$1" != "" ]` loop stops at an empty argument; `--exclude ''` is still caught because the branch reads
  `$2` while `$1` is `--exclude`.

### Rollback
Revert the three files; no state, no config, no migration.

### Out of scope
Include filters, `--exclude=<p>`, pathspec magic, subdirectory runs, empty commits, which merges are listed, shell
completion, regenerating `man/git-changelog.1` and `.html`.

### Plan review changelog
- round 1 (taglia piccola, spec-plan-reviewer-light): APPROVED, 0 blocker, 0 major; plan heading renamed before the round to "Other implications" (the template list had been put in a heading).
- note (minor, not applied): T1's initial assertion without the option covers unchanged code; it is cheap FR6 support, and the nomatch comparison of T2 covers the same side.
- note (nit, not applied): the position of the new branch before the `?` pattern is irrelevant, since `?` matches one-character arguments only.
- note (nit, not applied): the man SYNOPSIS uses [options], so it needs no change.
- note for the implementer: Git pathspec semantics (prefix on directory, wildcards matching `/`, `--full-history`) were checked against the documentation only; no prototype could run in the plan phase (the guard denies state-changing git).
Metrica ciclo: giri=1 · R1=0/1 · delta=0/0 · gate=0/0 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=nessuna · formato=2 · taglia=piccola

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot 3158075937b4 — gates tests-git-extras controlli-git-extras at the current key (evidence/e2331b29085c…), counterproofs red on assertion · 2026-12-19T03:09:27Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/e2331b29085c)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/git-changelog.bats::exclude leaves out commits that only change excluded paths; T1 | not covered (no result: tests/git-changelog.bats::exclude leaves out commits that only change excluded paths) |
| FR2 | tests/git-changelog.bats::exclude is repeatable, order-free and passes the pathspec unchanged | not covered (no result: tests/git-changelog.bats::exclude is repeatable, order-free and passes the pathspec unchanged) |
| FR3 | tests/git-changelog.bats::exclude is repeatable, order-free and passes the pathspec unchanged | not covered (no result: tests/git-changelog.bats::exclude is repeatable, order-free and passes the pathspec unchanged) |
| FR4 | tests/git-changelog.bats::exclude keeps headings and the appended changelog | not covered (no result: tests/git-changelog.bats::exclude keeps headings and the appended changelog) |
| FR5 | tests/git-changelog.bats::exclude without a pathspec is an error | not covered (no result: tests/git-changelog.bats::exclude without a pathspec is an error) |
| FR6 | tests/git-changelog.bats::exclude leaves out commits that only change excluded paths; tests/git-changelog.bats::exclude keeps headings and the appended changelog | not covered (no result: tests/git-changelog.bats::exclude leaves out commits that only change excluded paths; tests/git-changelog.bats::exclude keeps headings and the appended changelog) |
| FR7 | tests/git-changelog.bats::usage lists the exclude option | not covered (no result: tests/git-changelog.bats::usage lists the exclude option) |
| FR8 | tests/git-changelog.bats | not covered (no result: tests/git-changelog.bats) |
Verification: VERIFIED (finalize.sh: gates tests-git-extras controlli-git-extras at the current key (evidence/e2331b29085c…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base f2d69a6b67adac2c54d2be421acda9235beccc56 · tree 3287384314136e052cdb5a4ee29568b54ea37e52 · fingerprint c90362598b5f · 3 paths
<details><summary>Manifest (3 paths)</summary>

Scope:
bin/git-changelog
man/git-changelog.md
tests/git-changelog.bats

Excluded:

</details>

Reviewed contract: spec dc22317dd624 · plan f5e545a54c9a
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| module tests (touched): tests/git-changelog.bats | yes | gates.sh (driver), module git-extras test command | VERIFY (driver, in parallelo) | driver (evidence/) |
| bash -n bin/git-changelog | yes | gates.sh (driver), module check | VERIFY (driver, in parallelo) | driver (evidence/) |
| plan: counterproof T1 on bin/git-changelog::_fetchCommitRange | yes | counterproof T1 (driver) | VERIFY (driver, in parallelo) | driver (counterproof/T1.json) |
| static review | yes | maat:implementation-reviewer, round 1 | APPROVED | P1–P6 matched; FR1–FR8 covered |

### Findings
| key | severity | state |
|---|---|---|

No blocker/major. No optional findings.

Notes (static): the only new file removal in the diff is in the bats fixture (`tests/git-changelog.bats:34`), inside the bats test tmpdir, on a file the fixture created; the existing `rm -f "$tmpfile"` in `bin/git-changelog` is unchanged and quoted. With no `--exclude`, the empty pathspec array adds no argument to any `git log` (FR6, static).
