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
