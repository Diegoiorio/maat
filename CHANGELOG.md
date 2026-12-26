# Changelog

## 2.2.4 — guard

Fixes from the audit after 2.2.3, each reproduced first with a test that fails on 2.2.3; git's behaviour was checked
with real git in throwaway repositories.

- **An on/off option of git counts as git reads it: the last one wins.** 2.2.3 let `git rm -f --cached --no-cached`
  and `git rm -f --dry-run --no-dry-run` pass, but git removes the files there (the `--no-` form turns the earlier
  option off). Now `--cached`/`--no-cached`, `--dry-run`/`-n`/`--no-dry-run` and `--force`/`-f`/`--no-force` are read
  in order, also abbreviated as git accepts them (`--no-ca`, `--no-dry`); the same for `--staged`/`--worktree` of
  `git restore`. The reverse order (`--no-cached --cached`) still passes, as it only touches the index.
- **A git option or subcommand in quotes is the same for git.** `git reset "--hard"`, `git reset '--merge'`,
  `git clean '-fd'`, `git branch "-D"`, `git switch "--discard-changes"`, `git checkout "-f"`,
  `git worktree remove "--force"` and `git "push"` now ask like their unquoted forms, also inside a wrapper
  (`wsl -- bash -lc "git reset '--hard'"`). Each git command is rebuilt from its words as the shell passes them; the
  rest of the text (commit messages, file names) is not unquoted.
- `git reset --h` asks (git takes it as `--hard`); `$'--hard'` (bash ANSI-C quoting) counts as `--hard`.

### Known limits
- A git command written inside a message with mixed quotes (`-m "git reset '--hard'"`) asks, as messages with mixed
  quotes did before: the guard does not strip them.
- `git reset --hard --soft` still asks, although git applies the last mode.
- A quoted option after a quoted argument that contains `;`, `&` or `|` (`git reset "a;b" "--hard"`) is not seen, as in
  2.2.3: the command's arguments end at the first of those characters.

## 2.2.3 — guard

Fixes from the audit after 2.2.2, each reproduced first with a test that fails on 2.2.2 and, for the data loss, with
real git in throwaway repositories.

- **A quoted `>` or `<` is an argument, not a redirection.** 2.2.2 removed the quotes before looking for redirections:
  in `git restore --staged ">" -W file.txt` it dropped `-W` as the target of a redirection and let the restore pass.
  The arguments are now read with a small word reader (not a shell interpreter): redirections are recognised only
  outside quotes, a backslash before a letter, a digit, `.` or `_` is a path separator (`src\app.py`), except inside
  an option (`--\force` is `--force`), and before anything else escapes the character (`\>`, `\-W`), inside double quotes `\"` is a quote (also the escaped quotes of
  a wrapper: `bash -c "git restore --staged \"-W\" f"`), and a redirection with `&` (`2>&1 -W`) no longer ends the
  arguments early.
- **More forms that lose changes now ask:** `git checkout --merge`/`-m`/`--conflict=…` (they recreate a conflict over
  a resolution made by hand), `git reset --merge`, `git rm -f`/`--force` (not with `--cached` or `-n`), also
  abbreviated, grouped (`-qf`), with global options and inside wrappers. `git checkout -m <branch>` also asks: with
  one word git cannot be told a branch from a file by the command alone.
- **The value of an option is not an option.** In `git restore --pathspec-from-file --staged` the word `--staged` is
  the file with the paths: the restore touches the files and now asks. The values of `--source`/`-s`,
  `--pathspec-from-file`, `--conflict`, `-U`/`--unified`, `--inter-hunk-context` (restore), `--conflict`, `--orphan`,
  `-b`/`-B` (checkout) and `--pathspec-from-file` (rm) are skipped, attached (`=`, `-sHEAD`) or in the next word.
- **Quoted options and variables.** `git checkout "-f"`, `'--force'` and `"--" file.txt` ask like their unquoted forms;
  `git rm` with a variable or a command in its options (`-$X`, `` `echo -f` ``) asks, as `git restore` already did.
- **`git rm -r` is not `rm -r`.** `git rm -r --cached node_modules` asked as if it deleted a folder; without `-f` git
  refuses to remove files with changes, so it no longer asks (`git rm -r -f` still does). Only on the same line: `git`
  at the end of a line (`which git`, then `rm -r build`) does not hide the `rm` of the next one.
- **Slow reading of long words fixed.** A word of a git global option was read with a nested repetition: a long value
  (`git -c user.name=ClaudeCodeAgent status`) took seconds, longer ones minutes, and a hook that runs out of time lets
  the command through. It is now read in linear time, as are many options after `git` (`git --no-pager log --all
  --oneline …`, which 2.2.2 also read in exponential time) and long runs of spaces; a test keeps each under half a
  second.
- **Process substitution is a redirection target.** `git checkout main 2> >(tee errors.log)` asked in 2.2.2; it no
  longer does. A git command inside `>(…)`, `<(…)` or `$(…)` is still checked on its own, and a `|` or `;` inside them
  no longer ends the outer command (`git checkout HEAD 2> >(grep x | cat) file.txt` asks), up to three levels of
  parentheses.
- Known limits: text that mentions a destructive git command outside a lone `git commit` (an `echo`, a heredoc
  message) asks; `git checkout -m <branch>` asks; a `|` or `;` inside more than three levels of parentheses ends the
  command there; a backslash inside a word of a command read by a regular expression (`git reset --\hard`,
  `git pu\sh`) is not removed: those forms do not ask.

## 2.2.2 — guard

- The guard also asks for `git checkout <commit> <file>` without `--` (it puts files back as in that commit), also
  with options in between (`git checkout HEAD -q file`), for `checkout --ours/--theirs`, `--pathspec-from-file` and a
  single word that cannot be a branch (`./src`, `..`, `'*.js'`, `:/`), for repeated force (`git worktree remove -ff`)
  and for long options abbreviated as git accepts them (`--har`, `--forc`, `restore --workt`). A branch switch followed
  by a redirection (`2>&1`, `> /dev/null`, `*> $null`), a comment or another line does not ask.
- `git restore`: options count only before `--`, and the words are read as the shell passes them (quotes removed,
  comments and redirections dropped). In 2.2.1 a file name such as `"report -S.txt"`, or `-S` after `--`, was read as
  «only the index» and the restore passed without asking; 2.2.0 asked. A word that is still a variable (`$F`) or a
  quote that cannot be read makes the guard ask. `git restore -S file`, `--staged file`, `--staged "my file.txt"` and
  Windows paths (`src\app.py`) still do not ask.
- Known limit: a commit message that mentions «git checkout X Y» asks, unless the command is a lone `git commit`
  (messages in a heredoc or after `&&` are not skipped).

## 2.2.1 — guard

- The guard now also asks for destructive git commands written in other forms: global options with a separate value
  (`git --git-dir .git push`) or quoted with spaces (`--git-dir="my repo/.git"`), every forced branch operation (`branch -f`, `--delete --force`, `-df`, `-M`, `-C`),
  `restore` that touches the working tree, also with `--staged -W`, `switch -f` and `checkout -f` also among other short
  options (`-qf`), `--discard-changes` also abbreviated, `switch -C`, `checkout -B`, and
  commands split over several lines with `\` or a backtick.
- It no longer asks for harmless commands: `git restore -S`, and a lone commit, tag, stash, note or merge whose
  message only mentions a dangerous command (`git commit -m "fix git push retry"`). Only when the whole command is
  that one git command, with no `;`, `&`, `|`, redirection, newline, `$`, parentheses, backtick or backslash, and quotes
  only around the messages: the guard cannot read quotes as every shell does, so anything else is read whole, as
  before (`git add -A && git commit -m "fix git push"` still asks). Production rules and the project's rules always
  read the whole command, messages included.
- The guard is still a check on the commands the agent proposes, not a sandbox. It does not follow git aliases
  (`git -c alias.p='!git push' p`) and asks, harmlessly, for `git branch --sort -refname`.

## 2.2.0 — Codex

- Maat also installs in the OpenAI Codex CLI (beta): `codex plugin marketplace add Diegoiorio/maat --ref v2.2.0`, then
  `codex plugin add maat@maat`. The same skills, with a Codex manifest (`plugins/maat/plugin.json`) and marketplace
  (`.agents/plugins/marketplace.json`). In Codex the reviewer is a subagent with the instructions of
  `agents/reviewer.md`; `change` and `spec` start only when asked (`agents/openai.yaml`).
- The guard on Codex: Codex does not support the "ask" answer of a hook and would run the command, so there the guard
  stops it with the reason, and the agent asks the user; a command the user confirmed ends with
  `# maat: confirmed by the user`. Claude Code is unchanged: it still asks.
- Skills no longer rely on `$ARGUMENTS` alone: without it, the request is the message that started the skill.

## 2.1.0 — specifications

- New command `/maat:spec`: from a rough idea to a complete specification, before any code. It reads the code involved and
  asks the questions that change the result, as many as the chosen depth (`minimal`, `medium`, `deep`); in `brainstorm`
  mode it first proposes different approaches. It writes `spec.md`, which `/maat:change` can take as its request.
- `/maat:change` reads the depth of the questions from `.maat/status.json`, and keeps more there when the file exists: what
  it is doing now, the points of the plan, the tests, a closing summary, several questions at once. Questions are asked as
  plain text, so that an answer can arrive typed or in `.maat/studio/answers.md`.

## 2.0.2 — progress file

- `/maat:change` keeps `.maat/status.json` current when the file already exists: step, state, the open question with its
  options, the files it expects to touch, the local address of the application. A tool can then show where each change
  is. Without the file nothing changes.

## 2.0.1 — the record outside `.claude/`

- `/maat:change` writes its record in `.maat/` at the root of the project. Claude Code protects `.claude/` and asked for a
  confirmation to write there: in a non-interactive session the record was not written at all. Seen on the first real run
  of 2.0.0.

## 2.0.0 — a lighter Maat

A new design. Recent Claude models already write good code on their own, so Maat keeps only what is worth its time on
delicate changes, inside the normal Claude Code session:

- `/maat:change`: a short plan, code and tests, an independent review, a real try of the change, a one-page record;
- `/maat:review`: the independent review on its own, of any change;
- a smaller guard: it asks for a confirmation before commands that cannot be undone or that leave the machine, and asks on
  every command when it cannot run. It reads the production rules of a 1.x `.claude/maat.json`.

Removed: the full cycle and its driver, spec and plan formats, tests proven red, counterproofs, sign-off, `/maat:setup`,
`maat-doctor`, the WSL test copy and the configuration of modules. Maat 1.x is on the `maat-1.x` branch; its last version
is `v1.10.0`. How to stay on it: README, «Coming from Maat 1.x».

The history of the 1.x versions is in the `CHANGELOG.md` of that branch.
