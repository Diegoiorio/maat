# Maat Studio changelog

Maat Studio is versioned separately from Maat; its releases are tagged `studio-vX.Y.Z`. All versions so far are
**beta** (preview).

## 0.21.0

### Changed
- **Merged tasks stay in the Flow until they reach production.** Before, a merged task left the Flow when no DEV or
  production command was set, so the tasks seemed lost and there was no way to publish them. Now merged tasks of the
  last 14 days stay in the Flow until they are in production; without a DEV command their row says so and offers
  "Set up DEV…".

### Added
- **Filters in the Flow:** "To finish" (default: tasks in progress and merged tasks not yet in production),
  "In progress", "To publish on DEV", "On DEV, for production" and "In production", each with its count. The choice
  is remembered.
- **Publish box above the rows:** how many merged tasks wait for DEV and for production, a reminder that the whole
  branch is published (DEV and production receive all merged tasks together), and the buttons "Publish on DEV… (N)"
  and "Publish in production… (N)", or "Set up DEV…" / "Set up production…" when the command is missing. When production
  is blocked, the box says why.

## 0.20.2

### Fixed
- **Auto-merge stopped on Windows when the tests create a Python environment from WSL.** A `.venv` made inside WSL holds
  Linux links (`bin/python3`, `lib64`) that Windows cannot follow. Maat Studio then could not read the environment of
  the test result, ran the tests again twice and stopped with "not merged by itself: your turn", although the tests
  were green. Such links now count as links (their target and details), so the result is valid and the task merges by
  itself; a real file that cannot be read still makes the result unverifiable.

## 0.20.1

### Changed
- **Dictating to Claude in a task goes to its terminal.** In a task with Claude Code open in the terminal, the 🎙 in
  "Write to Claude" now works like "Speak": it brings you to the task's terminal, where you dictate straight to Claude
  with Claude Code's own microphone (`/voice`, hold Space). If Maat Studio's microphone is still listening in another field, that dictation stops first; one that is already transcribing finishes and fills its field.
  With Codex, or when the session is closed, the field dictation works as before; spec fields don't change.

## 0.20.0

### Added
- **Attachments in specs.** A spec can carry screenshots and files for the agent: paste a screenshot (Ctrl+V), use
  "Choose files…", or drag files onto the spec (VS Code asks you to hold Shift while dropping onto a panel). Dropping a
  file on a field or an acceptance criterion also writes "(attachment: name)" there, so the screenshot stays tied to
  the right point. The agent gets the list with the request and opens the files itself (it can see images): in the
  questions, in the brainstorming and in the task, also when it waits for another task or gets a second proposal.
  Attachments live under `.maat/`, which is excluded from git: they never go into commits. Up to 20 files of 20 MB each.
- **Ask for a change after you try it.** A done task now has "Ask for a change": write what to change, with
  screenshots if useful, and the agent does it in the same task (reopening its session if it was closed). The task goes
  back to work and then to tests and merge as usual; the request and its attachments are kept in the task under
  `.maat/studio/changes/`. If the task is already merged (for example by automatic merge), a new task "Change: …"
  starts from the branch it went into, with the original request as context. If the request cannot be sent, text and
  attachments stay in the form.

## 0.19.6

### Fixed
- **No automatic merge while git does not answer.** Before an automatic merge Maat Studio reads the target branch from
  git, at the start of the evaluation and again during the verification. In 0.19.5, when git did not answer one of
  those questions (for example it took longer than 3 seconds), the check went on without it, so a change of the main
  branch during the verification could go unseen and the task was merged into the old one. Now, if git does not
  answer, the task is not merged by itself: the panel shows "git is not answering: the target branch cannot be
  checked" with "retries by itself in a few minutes", and the reason is written once in the event log. It is retried
  like the other temporary stops (every 5 minutes, for half an hour at most, then it is up to you) and merged into the
  right branch once git answers again. This removes the known limit of 0.19.5.

## 0.19.5

### Fixed
- **A different failure in the same test is no longer taken as pre-existing.** The failure signature that tells whether
  a red test also fails on the target branch "for the same error" erased hex numbers, dates, times, `file.ext:N`
  positions and spaces everywhere, including in the values of the assertion: `'0x1234' !== '0xFFFF'` on the branch and
  `'0x5678' !== '0xFFFF'` with the task were the same error, and the task was merged by itself and deployed to DEV. Now
  only what the output's structure shows to be variable is ignored: the working and temporary folders, stack lines in
  their full form (`at f (file:N:N)`, also with spaces, parentheses or non-Latin letters in the path, or followed by the
  ` {` that opens the error's own properties in the `node --test` spec reporter; `File "…", line N, in f`), the code frames Jest and Vitest print under the error, the runner's position headers (the `file_test.go:N:` in
  front of a Go report), and Python object addresses and Mock ids in the exact form the language prints them. Everything
  else in the message is kept, including lines that merely look like a stack line or a code frame (`at index 3`, `3 |
  x`, a parser's code frame inside an error message), lines made only of a position, and positions written inside the
  message. So are each line's indentation (measured from the first line of the error), blank lines inside the error
  and trailing spaces: `items:` followed by `  - a` and by `    - a` are different values ("uncertain", as below). Errors that differ
  only in something that may change from run to run (a timestamp, a duration, an address or
  a position inside the message) are "uncertain", never "pre-existing": a pre-existing red whose expected or received
  value holds the current date and time therefore stops the automatic merge and starts a fix round. When the runner
  shortens the error by itself, the hidden part may differ, so the same visible error is "uncertain", never
  "pre-existing": the `node --test` spec reporter (a line `...`, `... Lines skipped`, `... N more items`, `... N more
  characters`, and values past `util.inspect`'s depth such as `[Object]`, `[Array]` or `[Getter]` anywhere in the
  error, `actual` and `expected` included: a red that is truly identical but holds values that deep, even from
  `deepStrictEqual`, is therefore "uncertain" and costs one more fix round) and pytest
  (`...Full output truncated`); TAP prints the values in full, but not the properties a test adds to the error it throws
  (`Object.assign(new Error('bad response'), { body })`): two such errors that differ only there look the same (known
  limit); TAP prints neither an error's `cause` nor the errors inside an `AggregateError` either, so two such errors
  that differ only there look the same too (known limit). The spec reporter likewise omits properties keyed by a Symbol and those of errors inside an
  `AggregateError`: two such errors that differ only there look the same (known limit). The first stack
  line outside Node and the dependencies counts by its function and its path inside the working folder: the same error
  in another package of a monorepo (`packages/a` and `packages/b`, even when one command runs `node --test` in each) is a
  different error, and the same message thrown by another function is "uncertain" (the line number is not counted, so
  two functions with the same visible name, such as the `validate` method of two object literals or two anonymous
  callbacks in the same file, still look alike: known limit). When one command runs `node --test` with the spec reporter
  in several folders of a monorepo, a red whose stack does not name its test file (a timeout, an error thrown in a timer)
  cannot be tied to its folder, and the same red on both sides is "uncertain" (known limit; TAP names the file). Paths
  written as `file://` URLs (ES modules, Node 18) are
  decoded before being compared. Same-named tests with different
  errors or in different files (the file comes from the runner: `node --test` TAP and spec, Jest, Vitest, pytest, the Go
  package; `a.test.js` and `lib/a.test.js` are different files), a red name without a file that also appears among the
  passing or skipped tests, red tests that print no details (even with a file-like name such as `✖ x.js`), and runs where
  only a file or package is red (a Go package that does not build) no longer count as pre-existing; a Vitest file that
  fails to load is compared by its error. Same-named tests in the same file swapped between the branch and the task are
  told apart with `node --test` (TAP and spec, by the test's position, read only when the test file may hold a
  same-named test) and with verbose Jest; non-verbose Jest and Vitest do not print which of the two passed, and there
  such a swap is still taken as pre-existing (known limit). The `dot` reporter of `node --test` prints neither the
  test's file nor the tests that passed: there same-named tests swapped between two files are taken as pre-existing
  as well (known limit). From Node 22 on, spec prints some reds in another form (a test name on two lines, a long
  strict diff): there two identical reds can be "uncertain", which costs one more fix round, never pre-existing in
  place of another verdict (known limit). Whether the test file may hold a same-named test is read
  from its string literals in two ways that must agree: as JavaScript reads them (escapes such as `'caf\u00e9'`,
  `'\x6b'`, legacy octals or a line continuation decoded, then compared in the forms the runner prints: spaces trimmed
  for spec, `\`, `#` and control characters escaped for TAP) and as quoted spans found without reading the syntax
  around them (from every quote, double quote or backtick not preceded by an odd number of `\`, where no real literal
  starts). A `#` inside a name is part of the name (only the directive such as `# SKIP` that TAP writes after the
  name, where the name's own `#` is escaped, and spec writes after the duration is cut). When the two readings
  disagree (unusual syntax such as a regex containing `/*` or `//`, the name quoted in a comment), or the file cannot
  be read, holds malformed escapes or goes over the reading's work limit (eight times its size plus about a million
  characters; in all at most 64 million characters of files read this way per run), the test is taken to
  have a namesake and the swap is uncertain. Same-named tests whose name is not written as a plain literal (built at
  run time by a loop, a helper, a table of cases, a constant or variable used as the name, a concatenation such as
  `'wor' + 'ks'`, or a tagged template such as ``String.raw`…` ``) escape both readings and cannot be told apart from
  the runner output alone: when one of them is red on the branch and another with the task, with the same error, the
  red may still count as pre-existing (as in 0.19.4). Name tests
  distinctly (include the case in the name) to avoid it. A test the task only moves, or a same-named test the task adds
  in another file, keeps an identical pre-existing red pre-existing. Identical reds that really are pre-existing are
  still recognised as such. Signatures now carry
  a version: signatures and verdicts saved by earlier versions are not reused as evidence, and the tests run again by
  themselves once.
- **Automatic merge: a revocation now holds until the merge actually starts.** Turning automatic merge off, setting the
  task's stop point to "done", re-enabling tests that were skipped, the task going back to work or its agent
  restarting, removing the task, making it wait for another task or an alternative proposal, and a change of the test
  suites are now re-checked synchronously right before `git merge` is launched. Before, they were re-checked only at
  the beginning of the final verification, and a change made during the remaining checks (tests, suites, target branch,
  task tree, foreign commits, merge simulation) was ignored. Changes written by another window or an external program
  in the instant between that last read and the start of git apply from the next round. Test suites added or changed
  meanwhile (also from outside, also in a project that had no tests) stop the merge without a lasting block: the tests
  run first (by themselves, with automatic tests on), then the merge continues as after any run; tests removed meanwhile
  make the task be evaluated again from scratch. A task without a branch of its own (for example one started after
  waiting for another) follows the project's main branch: if that changes during the verification (main → develop),
  nothing is merged into the old branch and the task is evaluated again from scratch with the new one. The branch is
  worked out with the same rules and the same git queries as the panel, so the two always agree (a task's own branch
  that git lists under another name, for example because of a tag of the same name, is followed as the panel shows it);
  if git does not answer at that moment, such a change during the verification is not seen (known limit). Two requests
  arriving at the same moment (tests finished, stop point chosen) no longer run two evaluations side by side: the
  second is redone once the first ends, keeping the retry count of the foreign-commit check, and never as a second
  chain of retries while one is already scheduled. If automatic merge is turned off after the merge has started, the
  task stays merged and this is reported as usual. The automatic DEV deployment now re-reads automatic merge (when DEV
  follows an automatic merge) at every attempt, including the retries while the branch is busy, and, right before the
  command is launched, both that setting and the stop point of the merged tasks, synchronously: turned off, or no task
  going to DEV any more ("merge" or "done" chosen here or in another window), DEV does not start and a warning offers
  "Publish to DEV…"; once the command has started it runs to the end. DEV started by hand is unchanged. An unreadable
  task registry now pauses automatic merge and retries later, instead of counting as "task removed".
- **A saved test result no longer authorises an automatic merge or DEV after the installed dependencies change.** The
  reference run on the target branch was reused for up to 7 days and the integration run without any time limit, keyed
  only by the Git tree, the suites and the system: a package changed in `node_modules` (or `.venv`), with no tracked
  file and not even the lockfile changing, left a green result green. Every saved result (reference, integration,
  "Test together" and a task's own test runs) now also records a lightweight fingerprint of the environment it ran in:
  the dependency folders the runs use (`node_modules`, `.venv`, `venv`, `vendor`, `.tox`: package-manager state files,
  each top-level package and the files at its top level, Python `site-packages` entries; each tox environment like a
  virtual environment, without the `tmp` and `log` folders tox recreates on every run), also in subfolders up to five
  levels down (`app/node_modules`, `packages/x/.venv`, monorepos; at most 400 folders visited, not inside source, build
  or dependency folders), and the interpreters and tools the suites use found on the PATH (`npm test` looks at npm and
  node; an unknown command such as `make` at all the usual ones). It is taken before and after the run and
  checked again only where a decision is made, never on a panel refresh (the panel keeps showing the last result, which
  no longer authorises anything once the environment changed): for an automatic merge it is read once, right before
  taking the locks, and read again after the merge: if it changed in between, the merge stays but DEV does not start on
  its own. When it no longer matches, or cannot be verified, the result is not reused there: the tests run again (at
  most twice in a row for the same task, then a warning with the reason; "Run the tests" starts over). What a suite
  changes by itself on every run belongs to the run, not to the environment (tox reinstalling the project package,
  `pip install -e .`, `npm ci` or a code generator in the test command). The first time an entry changes during a run,
  the run does not count (someone else may have changed it meanwhile, which is now caught) and the tests run once more;
  if the same entries change again during the next run of that suite, started after the first one was recorded (two
  overlapping runs that see the same change from outside, for example the runs of two tasks or two results of the same
  repository, do not confirm each other: the second does not count either, and the next run started after the first one
  confirms), they are confirmed as volatile, remembered for the
  repository and the suite (hashes only) and ignored by later checks of the task runs of every suite and of
  reference, integration and "Test together" results (entries confirmed by one of those results apply only to those
  results); if they do
  not, the new run counts with the new environment. A confirmed entry expires 7 days after a run last changed it (not
  after the last run), then it is checked again; a saved run or result that ignored it stops counting 7 days after the
  last change it knew of (the tests run again: the entry's value at the time was not saved). An entry that is not confirmed yet is never ignored: the run that sees
  it does not count. Within one round of task tests, entries confirmed during a valid run of one suite are also ignored
  by the other suites
  of that round, whatever their order; an invalid run never makes the other suites more permissive. So such
  suites still merge and deploy on their own, at the cost of one extra round the first time: for a task, the whole
  round of its tests (all suites) runs again; reference and integration results repeat their run right away; a "Test
  together" result whose entries are not confirmed yet does not count, and the next one confirms them. Any other
  change between the run and the decision still invalidates the result. Two consecutive runs that both see the same
  entry change are taken as the suite changing it. Integration and
  "Test together" results now expire after 7 days
  like reference results. Results saved by earlier versions, by another failure-signature algorithm, or interrupted
  (timeout, missing suite) are not reused. Saved results hold only hashes and, to say which one changed, the names of
  the dependency folders inside the project (such as `app/node_modules`): no absolute paths, no environment variable
  values. Maat cannot
  see remote services, databases, containers, environment variables or virtual environments outside the repository,
  dependency folders deeper than five levels, inside skipped folders or beyond the folder limit are not checked, nor
  Yarn Plug'n'Play installs (`.pnp.cjs`, `.yarn/unplugged`); an entry confirmed as volatile is not checked, even if
  someone else changes it; past 80,000 file-system entries the environment counts as "cannot be verified" and the automatic merge stops
  with the warning; a file changed deeper inside a package folder may go unnoticed, which is why saved results still
  expire. Cost: a reading only touches file metadata, about 13,000 entries for a project with a thousand packages: about
  1–2 s on a local disk, but tens of seconds (20–60 s measured under load) on a slow file system such as a Windows folder
  seen from WSL. A merged task needs one reading per suite plus one (the reading after a suite also serves as the
  reading before the next one), one before the merge and one after it (the task and the repository read together, so
  dependencies they share are read once), none under the main branch lock, none on a panel refresh and none while
  waiting for task tests already running here or in another window (only their signal is checked).
- **Tests: BA-E11/BA-E11b no longer fail under load.** They read the panel model right after the fix request reached
  the agent, and that model could come from a refresh started before the fix round was saved. The test now waits for a
  refresh started after the request.

## 0.19.4

### Changed
- **"Ready" is no longer shown like "merged".** The Merge step of a task that is done but not merged yet used to be
  green with ⇥ even while its tests were still running. It now says who will merge it and why it has not happened
  yet: "will merge by itself" (blue ◔: tests running, being fixed, branch busy, about to start), "your turn" (amber:
  the task stops at Done, automatic merge is off, it was already done before VS Code was opened, or it was not merged by
  itself, with the reason) or "not yet" (red tests, tests to run again after a fix, or tests not run on this code).
  Running a single suite does not promise an automatic merge: all the tests are needed (the targeted phase of a full run
  does, since all the tests follow). Right after Claude is asked to fix red tests, the task shows as being fixed, not as
  «tests to run again». Under the task there is a clear choice: "Wait: it will merge by
  itself (recommended)" or "Merge now…", or first "Have Claude fix it" / "Run the tests". The green ✓ is only for a
  merged task.
- **A task waiting for your reply is visible in the Flow.** When Claude ends its turn and writes to you in the
  terminal, the task card used to show only its last command; it now says "Claude is waiting for your reply" with
  the start of the message and a "Read and reply" button.
- **One story for a done task with red tests.** The header said "Done" with a green 100% ring, a tip on top and
  the task box repeated the same advice, and the Tests step kept saying "Claude is fixing · round 1" after Claude had
  finished. Now the header says "Done · red tests, your call" (amber ring), the duplicate tip is gone, the box says
  that nobody is fixing them and what to choose; "Claude is fixing" shows only while Claude works, then "to run again
  after the fix". Every tooltip of the Tests step says whether the last run finished, how it went and when. If a fix
  round ends without a new run (for example the task marked done after a reply), the tests run again once.
- **A question Claude asks after finishing is shown in the Flow and in the summary**, with "Read and reply" and a
  reminder that "Merge into…" commits and merges from the panel.

### Fixed
- **The tests are no longer run again on unchanged code right after a fix round opens.** When the tests of a task
  were red because of the task, Maat Studio asked Claude to fix them and, a moment later, before Claude had started,
  took the task (still «done») for a fix round already closed and ran the same tests again; when Claude then finished,
  its run found «The tests are already running». A fix round now counts as closed only when the task's state is written
  again after the request.
- **Restore points no longer fail on a file named `nul`.** A `> nul` redirect run in bash creates a file Git for
  Windows cannot read; Maat already skipped unreadable files, but the two extra error lines Git writes for it
  ("short read while indexing", "failed to insert into database") made the whole restore point fail. They are now
  recognised as part of the same skipped file when the file has a name Windows reserves (`nul`, `con`, `aux`, `com1`…);
  for any other file, or any other error, the restore point still stops with the error.
- **Task worktrees work with Git in WSL too.** Created by Git for Windows, their `.git` file pointed to `C:/…`, a
  path WSL does not have: tests run in WSL that ask Git something (for example whether a file is tracked) failed
  through no fault of the task. The `.git` file now holds a relative path, valid for both; existing worktrees are
  converted once per session.
- **Open sections no longer close by themselves.** "Last lines of output", "Record" and the other collapsible sections
  were rebuilt closed at every refresh, which happens at least once a minute ("3 min ago" becoming "4 min ago"). The
  panel now remembers the sections you open or close, per task, and where you scrolled in the output.
- **The panel no longer moves you elsewhere by itself.** The task detail tab you chose is kept when it briefly
  disappears ("Live" read empty for a moment) and comes back when it returns; and the view chosen at the end of an
  operation (a task just created) no longer replaces the page if you clicked elsewhere in the meantime.
- **A red test counts as "already there" only if it fails the same way.** The same failing test name on the target
  branch is no longer enough: each failing test now has a diagnostic signature (error type and message, expected and
  received values, error code) read from the runner's output — pytest `E` lines, jest `●` blocks, vitest `FAIL … >`
  blocks, the YAML block of TAP / node --test, indented lines of spec reporters, go `--- FAIL:` — collected over the
  whole output, not only the part kept for display. Only what changes without changing the meaning is normalised:
  colours, durations, dates and times, the working folder, the random part of temporary folders (for example
  pytest's `pytest-41`), line and column numbers, stack and
  code-frame lines, hexadecimal addresses. A test that fails with the task for a different error than on the target
  branch counts as the task's (automatic fix rounds, Claude is told both errors); if the error cannot be compared (the
  runner prints no details, the output was cut, a limit was exceeded, two pytest tests share a name), the result is
  «cannot tell», never «already there», so the task is not merged or deployed by itself. go package lines with a
  duration (`FAIL	example.com/shop	0.012s`) are now the same package on both sides.
- **Reference runs are not reused for too long or across machines.** A saved run of the target branch is valid for
  at most 7 days and only for the same operating system and Node.js major version; runs, comparisons and integration
  checks saved by earlier versions (without signatures) are made again once.
- **An automatic merge checks again, right before merging, that it is still allowed.** The integration proof can take
  minutes; until now the stop point, the «Automatic merge» setting, skipped tests and the task's state were looked at
  only when it started, so choosing «Stop at: done» during the proof did not stop the merge. Now, under the main and
  task locks and just before the merge, Maat Studio reads them again from the real source: the task registry on disk
  (also when another VS Code window changed it), the current setting, the skipped-tests file and the task's state (back
  to work, a message you typed in its terminal, or its agent starting or working from any window). If something no longer allows the merge, the task is not
  merged, without an error warning: one line in the event log says why. Nothing stays blocked: a later legitimate
  request (stop point set back, automatic merge turned on again, the task done again) evaluates everything from
  scratch, and a task is never merged twice. No request is sent to the agent (conflict, incompatibility) for a merge
  that is no longer allowed. DEV after an automatic merge uses the stop point and the DEV command saved now: «Stop at:
  merge» chosen in the meantime does not publish, «Up to DEV» chosen in the meantime does, a removed command does not run.
  After a message typed in the agent's terminal, the agent counts as working until its state is written again, or until
  6 minutes pass without any sign of life (the message, the agent's activity, a tool started and not yet finished), so
  a long turn that keeps using tools is not merged halfway through; a turn that only thinks for more than 6 minutes can
  still be. A short reply keeps the task waiting for up to 6 minutes, and in those minutes going back to a restore point
  is refused as «the agent is working». A tool the agent starts after writing «done» and has not finished yet (the agent
  went on in the same turn) also counts as working, and so does a tool finished more than 10 seconds after «done» (the
  agent goes on reading or searching), for up to 6 minutes after the last one. A tool that was refused or interrupted
  leaves no end mark: it counts for at most 30 minutes, and not at all once the agent has gone on doing other things for
  more than 6 minutes.
- **A DEV command whose environment cannot be determined is confirmed before it is saved.** Until now it was saved and
  a warning came afterwards. Now a specific question comes first («Save for DEV»), saying it would run by itself after
  every automatic merge; closing it saves nothing and keeps the previous configuration as it was. The confirmation is
  remembered for that command and what it runs: no question at publication time or when saving the same command again;
  a different command, or a script that changed, is asked about again. Commands saved by earlier versions keep
  publishing as before unless they point to production (see below). The command is never run to find out.
- **Deploy commands that work in a subfolder are followed there.** `cd apps/web && …` (also `pushd`/`popd`, and
  `cd "$(dirname "$0")/.."` inside a script), `npm run X -w apps/web` (`--workspace`, `--prefix`), `pnpm --filter X`
  (`-F`, `-C`, `--dir`), `yarn workspace X` (`--cwd`), `bun --cwd X` and `make -C X` (also `-f`) read the
  `package.json`, Makefile and scripts of that folder, as long as it is inside the project. A folder that cannot be known
  without running anything (a variable, a path outside the project, a wildcard filter, all workspaces) makes the command
  «environment cannot be determined», so it is confirmed before saving. Commands without folders keep the same
  fingerprint as before.
- **`echo … > file` in a deploy script counts.** A message that writes to a file (`>`, `>>`, `tee`, also `printf`), such
  as `echo "DEPLOY_HOST=prod.example.com" > .deploy.env`, is configuration read by the next step: it now counts in the
  environment detection and in the fingerprint. Messages to the screen or to nothing (`>&2`, `2>&1`, `> /dev/null`) or
  with a `>` inside the quotes are still just messages.
- **Scripts outside the project written with `~` or a variable are no longer saved for DEV without a question.**
  `bash ~/deploy.sh`, `bash "$HOME/deploy.sh"`, `${HOME}/x.sh` or `$DIR/x.sh` were not recognized as scripts at all, so a
  DEV command running one was saved with no question, while `/opt/deploy.sh` and `../x.sh` already counted as «environment
  cannot be determined». Now any script reference starting with `~` or containing a variable is treated the same way,
  even when its name says DEV (`~/deploy-dev.sh`): what it does cannot be read, so it is confirmed before saving. The file
  is never read. A script next to the current one (`"$(dirname "$0")/notify.sh"`) is followed inside the project, and
  remote copy targets (`$HOST:/srv/app.js`) and environment loaders (`. ~/.nvm/nvm.sh`, conda, sdkman, rvm, pyenv, a virtualenv's
  `activate`) are not flagged.
- **Deploy commands are checked more carefully before DEV starts by itself.** A script that starts with
  `cd "$(git rev-parse --show-toplevel)"` (also unquoted or with backticks) is followed from the project root, instead of
  counting as «a folder that cannot be followed». A command whose own name says DEV, with no sign of production, is not
  made ambiguous by a subfolder of the project it cannot pin down; it still is when the code it runs cannot be read:
  outside the project, a package that cannot be found, every package (`pnpm -r`, `npm --workspaces`), or a script or make
  target missing in the folder the command points to (`npm run deploy:dev -w apps/web`, `make -C sub deploy`), even when
  one with that name exists at the project root. What runs implicitly is read too and counts in the fingerprint: npm's
  `pre`/`post` scripts of the script it runs, files a Makefile includes (`include deploy.mk`), the pattern rule that
  matches a target (`deploy-%:`), and the project modules a node or Python deploy script imports (`require("./target")`,
  `import "./target.js"` written for `target.ts`, a folder with its `package.json`, `from .settings import HOST`,
  `import os, settings`, `from pkg import targets`). A module never makes a command look like production on its own: one
  that mentions production (a map of DEV and production targets, `NODE_ENV === 'production'`) asks for confirmation
  when saved, unless the command's own name says DEV and the module also lists DEV. A make
  target asked on the command line with no rule, or an import computed at run time (`require("./targets/" + env)`), is
  code that cannot be read; a prerequisite with no rule is a file (`requirements.txt`, `dist/app.js`), and order-only
  prerequisites, `::` rules and optional includes of generated files (`-include $(DEPS)`) no longer raise false alarms;
  `include $(wildcard config/*.conf)` reads the files it finds, and a project script with no extension (`./publish dev`)
  is read too. An import that cannot be found is
  listed instead of being skipped silently. The saved fingerprint records the version of the detection rules: when
  the rules change, a command that still looks safe is updated silently, while one that may now deploy to production
  does not start by itself and the warning says so truthfully (the rules changed, save the command again to confirm it).
  A DEV command saved by 0.19.3 or earlier has no fingerprint and was never checked: if it points to production (for
  example `--prod`), DEV no longer starts by itself after a merge and the warning says the command was never checked;
  otherwise, even when its environment cannot be determined, DEV starts as before with no new question, and the
  fingerprint of what it runs is recorded on that first use, so a production step added later is caught.
- **DEV no longer starts by itself after a merge that changes what the deploy depends on.** Recognising production from
  the text of scripts cannot cover every case, so after an automatic merge DEV also looks at the files changed since the
  last successful DEV deploy (a failed one does not reset it; with none, since before all the consecutive merges made by
  Maat Studio, so «Merge all» counts every task): if one of them is read by the deploy command (its script, Makefile and
  the files it includes, files it loads with `source`, the modules it imports, a `package.json` beyond its dependencies,
  version and description) or is
  a deploy file at the top of the project or of a package (`packages/x/`, `apps/x/`, `services/x/`) — Makefile, `*.mk`,
  Dockerfile, compose files, `.env*` except `.env.example`/`.sample`/`.template`/`.test`, `.npmrc`, platform and
  monorepo configuration such as `vercel.json`, `fly.toml`, `turbo.json`, `deno.json`, `Pulumi.*.yaml`, Capistrano and
  Kamal configuration (`Capfile`, `config/deploy*`, `.kamal/`), CI workflows (`.github/workflows`, `.gitlab-ci.yml`,
  `.circleci`, `.buildkite`), the folders `scripts/`, `bin/`, `deploy/`,
  `infra/` and similar — a notice names the files, with «Publish to DEV…»
  (which keeps the production proposal for tasks going there), and the event log records it. The stop lasts until a DEV
  deploy from Maat Studio succeeds (in practice one you start: until then the changed files stay in the comparison), so
  after the next merges DEV does not start by itself, and the notice says so. Application code (for
  example `src/components/charts/` or `src/deploy.test.ts`) does not count. Commands that run tasks defined elsewhere
  (`turbo`, `nx`, `lerna`, `deno task`, `pulumi`, `rake`, `cap`, `kamal`…, also behind `npx`, `pnpm`, `yarn` (also `yarn run`), `npm exec`, `env`, `time`, `nice`, `xargs`, `command -p`,
  `bundle exec` (with `--gemfile` before or after `exec`), `poetry run` and `uv run` (also with options before `run`), `cross-env`, `sudo`, a `bin/` binstub or make's `@` and `-`, with their options and a
  version such as `turbo@2`) count as code that cannot be read and are confirmed when saved; with `turbo`, `nx` and
  `lerna`, a change to the scripts of a package's `package.json` (or its `config`, `main`, `bin`, and its `name` and `packageManager` when the file is
  renamed or updated rather than added; not files under `fixtures/`),
  or to an nx `project.json`, also stops DEV. A file loaded with `source` counts for this check, but its content does not
  decide the environment. A Makefile variable given on make's command line (`make deploy CONFIG=config/stage.mk`, also passed on to nested
  makes, also inside a path such as `include config/$(ENV).mk`, where a variable set once in the Makefile counts too and
  `override` wins) is followed as make does, and so is a target written on several lines (`deploy-dev: ENV=dev` then
  `deploy-dev: deploy`: the variable counts for the environment and the fingerprint), a recipe after `;` on the target
  line, a rule naming several targets (`upload sync:`), a recipe line continued after `\`, and every recipe of a target defined more than once (make runs the last one, or all of them with `::`; with
  included files the order is not tracked, so all of them count). With `turbo`, `nx` or `lerna`, a `package.json` anywhere in the project counts, also
  outside the workspace folders, so a `packageManager` bump (for example from Renovate) stops DEV too. A Makefile with
  more than 200 included files, or whose includes depend on more than 20 different sets of command-line variables, counts as code
  that cannot be read, and so does a command that reaches more than 200 scripts and targets, a `$(wildcard …)` that
  finds more than 50 files, more than 20 calls of npm, pnpm, yarn, bun or make in one step, or more than 20 packages
  in one `--filter` call. Make variables are passed on as make does in the common forms (after `MAKEFLAGS=` or
  `env -u MAKEFLAGS` a nested make still gets them from the environment, where its Makefile does not set them or sets
  them with `?=`; after `env -i` it does not get them); `unset MAKEFLAGS` in an earlier step, `MAKEOVERRIDES =` inside a Makefile, `make -e` and
  `CONFIG:=…` on the command line are not followed, nor is an optional `-include` whose name holds a variable set from
  another variable, `.RECIPEPREFIX` or `env -S "…"`; a script started as `python -m tools.publish` or `node tools/publish`
  (no extension) is not added to the files this check compares. A Makefile is read up to its first 64 KB: a deploy target
  further down is no longer proposed, and saving it asks for confirmation. Words such as `live` or `prod` inside an option
  or a path (`--no-live-reload`, `dist/prod/`) count as a sign of production, so a DEV command containing them asks for
  confirmation and, if it was saved with 0.19.3, no longer starts by itself until it is saved again. What the detection and this check still cannot see: the code those runners execute (the source files
  behind the package scripts that turbo, nx or lerna run, a `Rakefile`, a `fabfile`, Pulumi or CDK code) unless it is one
  of the deploy files above, runners started from inside JavaScript or Python code (`execSync("turbo …")`), data files a
  script reads at run time (`readFileSync`,
  `source` of a file with no fixed name), modules imported by package name (`@acme/config`), and anything outside the
  project; if your DEV command can reach production through those, turn off automatic DEV.
- **An automatic DEV deploy waiting for a busy branch checks the stop point again on every retry.** It used to retry for
  up to 20 minutes with the stop point read once: a task switched to «Stop at: merge» (or «Done») while waiting was
  still deployed. Each retry now reads the stop point from the task registry, as the first attempt does, and does not
  start if no merged task goes to DEV any more (one line in the event log); the saved command is read again too.
- **Red tests count as "already there" only if the task does not make them worse.** The same failing test names on
  the target branch are no longer enough: if, with the task, a suite stops early (less than half the tests passed),
  fails more times (for example the same parametrised test), exits differently, times out, cannot run (command not
  found, killed, out of memory) or its output was cut without a count, the task is not merged by itself. A smaller
  drop in passed tests, with the same failures, may be tests the task removed or skipped: it is reported as «cannot
  tell» with the reason, never blamed on the task; a failing test that is new with the task still counts as the task's.
  Passed counts are compared only when the task contains the target branch's code (otherwise other tasks may have added
  tests there), except a collapse, which is always «cannot tell». Only lines shaped like a test runner's summary count
  (jest, vitest, pytest, mocha, node --test, cargo, deno, gradle, also behind a package prefix of pnpm, turbo or yarn), so request logs such as `GET /x 200
  OK` or messages such as `attempt 1 failed` or `Sync: 2 failed` no longer change the numbers (a package prefix is a path or
  scope such as `packages/a` or `@r/a`, turbo's `name:task` or yarn's `[…]`, never a plain word). When one output holds several summaries (a
  monorepo, one count per package) their numbers are added up over the whole output, not only over the part kept for
  display, on both sides of the comparison, and compared in any order (reference runs saved by earlier versions are
  run again once); per-file and snapshot lines of jest and vitest are not counted. In doubt the result is «cannot tell», never «already there». A suite that only got worse
  goes to the automatic fix rounds, and Claude is told how it got worse; a run that cannot be compared stops with the
  reason. Comparison results are tied to the exact test runs they compared: running a single suite again afterwards
  invalidates them. Results saved by earlier versions (which looked at names only) are not trusted: before an automatic
  merge the comparison is made again by itself on the saved runs, with these rules and without asking the agent; if
  those runs were cut, or the comparison made again blames the task, the tests run again by themselves (with automatic
  tests on), so a failure caused by the task goes to the automatic fix rounds. pytest `ERROR` results (a fixture
  that fails in setup or teardown, a collection error) count as failing tests, by number and by name (each error has its own
  name, so the names must cover failures plus errors); names with spaces or ` - ` inside the parameters
  (`test_p[hello world]`) are read whole, and long names are compared whole, not cut to 150 characters. When both sides have a summary (also one with errors only), a count the
  runner leaves out (pytest does not print «0 passed») counts as 0. The names of failing tests are also collected over the whole output: with a
  cut output and names found only in the part kept, the result is «cannot tell». The list of names counts as complete
  only if it names at least as many distinct tests as the summary counts failures: the same failure printed on several
  lines (vitest `× suite > A` and `FAIL file > suite > A`, jest `✕ A` and `● suite › A`, a file line such as
  `FAIL src/a.test.js`; a test title with spaces, such as `GET /users works`, is a test) counts once, so a
  new failure without a recognisable name (mocha next to vitest) is never taken for one already there. Failures counted
  by a runner whose test names Maat Studio cannot read (Python's unittest and Django's `manage.py test`, which
  print only `FAILED (failures=N)`, mocha `N failing`, bun, cargo, deno, gradle, a lone `N failed`
  line such as playwright's, also behind a package prefix) and vitest's unhandled errors (`Errors  1 error`) always
  make the list incomplete (pytest-sugar's `Results` block is pytest's, with names), whatever other names the output holds (a failing
  node:test `describe`, an eslint `✖ 1 problem` line, which is no longer taken for a test); very long lines (over 1,000
  characters) are not read for names, and if one looks like a failing test the result is «cannot tell» too. Reading
  names and summaries takes linear time, so a huge output cannot stall the comparison.
- **After «Merge» or «Merge all», DEV starts by itself only on tested code.** When the target branch had moved after
  the task's tests, the merged commit is now tested (in a temporary folder) before DEV: green, or red only with
  failures already there before the merge, and DEV starts with no confirmation; otherwise a notice with «Publish to
  DEV…». When the merged code is exactly what was tested (the task alone, or the green «Test together»), nothing is
  run again.
- **The automatic merge merges exactly the tested commit.** After saving the task's changes, Maat Studio checks that the
  task's content and the target branch are still those of the test and merges that exact commit, not whatever the
  branch points to at that moment; otherwise the tests run again by themselves and the merge is retried (with
  automatic tests off, it stops and says so). The check before DEV now compares the merged content with the tested one
  in every case, and after «Merge» DEV starts by itself only if the latest test runs are still green. Merged commits
  that DEV refused are remembered across VS Code restarts.
- **Temporary folders left by a window closed mid-run are removed.** Checks and merges into a branch that is not open
  use temporary git worktrees; if VS Code closed or crashed meanwhile, they stayed registered. At startup Maat Studio
  removes those whose window is gone (never the real dependency folders they link to) together with their own git
  entry, and nothing else: entries of task folders that are only temporarily missing are kept.
- **«Merge all» checks for commits the task did not make**, like «Merge» and the automatic merge: it stops at that
  task, also when git does not answer. «Merge» checks them again right before merging, so commits that arrive while
  you confirm are not merged silently.
- **Turns started by themselves never change code without a restore point.** The automatic resume after a VS Code
  restart, the automatic test-fix rounds and the requests made by the automatic merge (conflicts, incompatibility
  with the moved branch) now retry the restore point a few times without any dialog. If it still cannot be saved, no
  instruction that makes the agent change code is sent: the resumed session is reopened without the «continue» line,
  the fix request is not delivered, and a non-modal warning explains why, with «Retry» and «Continue without a
  point». The resume is no longer reported as a normal success, and the reason shown is the restore point, not «session
  closed». Before, a failed restore point was ignored on resume, and the fix rounds could open a modal dialog in the
  middle of an automatic flow. Manual actions keep the usual question (Retry / Proceed without a point / Cancel).
  Only those requests count as automatic: your own messages sent while an automatic merge evaluates the task (an answer,
  «Say», comments, «Ask Claude to resolve») keep the usual question too, and a restore point that failed is never taken
  as saved, by any caller.
- **Deploy suggestions look at what the command does, not only at its name.** A script such as
  `"deploy": "npx vercel --prod --yes"` is no longer suggested for DEV; a script named for DEV or staging whose body
  publishes to production (`--prod`, `--production`, `production`, a `prod` target) is marked «looks like production»,
  never as a safe DEV command; a production-named script that targets staging or preview is marked too. Saving for DEV
  a command that points to production asks for a specific confirmation once, at setup, and after that DEV keeps
  deploying automatically. The check follows what the command runs (`npm run X`, `make X` and its prerequisites, script
  files), also inside build steps that deploy (`make build deploy ENV=production`, `mvn package deploy -Pproduction`)
  and in hosts such as `deploy@prod.example.com` or `prod-eu`; comments, `echo` lines and build-only variables
  (`NODE_ENV=production`, `RAILS_ENV=production`) no longer make an ordinary DEV script look like production. If what a
  saved DEV command runs changes later and now points to production, or may point to it (a production step added to a
  script that only mentioned DEV), DEV does not start by itself: a notice explains
  it, with «Publish to DEV…»; save it again to confirm. Comments, `echo` steps and spacing do not count as a change (a command after an `echo` on the same line does, and so
  does a command run inside an `echo`, such as `$(…)`, while the message text around it does not; an `echo` whose output
  is piped into a command counts whole). A
  script that contains production commands needs this confirmation even when it receives a DEV argument
  (`deploy.sh dev`): the argument may only choose how to build. A script with both DEV and production branches gets a
  warning at save, and after any change to it DEV no longer starts by itself until you save it again. Settings saved by
  earlier versions are untouched and keep working, except a DEV command that points to production (see «Deploy commands
  are checked more carefully»).

- **A background command leaves the list only with proof that it ended.** Stopping it (TaskStop, KillShell, KillBash)
  counts when the stop succeeds, not when Claude asks for it: a failed stop leaves the command running in the panel,
  unless the error says it was no longer running. Completion notices count for the status they declare: completed,
  failed, killed, stopped and similar remove the command; an intermediate or unknown status leaves it; old notices
  without a status count only if their text says the command finished.
- **Background commands: results read out of order.** A stop result written in the transcript before the stop
  request, or a launch result written before its call, now counts when the call arrives: a successful stop removes the
  command, a failed one keeps it, a launch still lists the command. A command whose completion notice was read before
  its launch result does not come back as running.
- **Monitor events do not end a background task.** Notices without a status that are events of a monitor (`Monitor
  event: …` with an `<event>` tag, the form found in Claude Code 2.1.358) leave the task running even when their text says "failed" or "exit
  code"; different events of the same task each get their own line in the diary, the same notice received twice still one.
- **A permission asked right after a completion notice reaches the panel.** When a background command's completion
  notice is delivered to Claude as an attachment, Claude starts working again: the previous end of turn no longer
  counts. Before, with another command still in the background, a permission asked right after (Claude Code 2.1.35x
  writes the call only once it is allowed) was hidden behind "waiting for a background command".
- **Old background commands are no longer shown as «your turn».** When commands have been listed for more than 20
  minutes with no completion notice and the conversation is quiet, the panel says «state of the background commands
  cannot be verified» instead of a false «waiting for you» or an endless «working». A command whose output file keeps
  changing still counts as running, unless the commands were started more than 20 minutes ago and Claude Code says it
  waits for your input (a dev server writing logs no longer hides «waiting for you»). A real question from Claude still
  reaches the panel as before. The «cannot be verified» state is listed in the inbox and counted the same way for
  drafts. A failed stop whose error says the command no longer exists («No shell found…») removes it. No extra AI
  calls.

### Tests
- «Skip tests» on a done task with red tests: verified with real repositories that it advances by itself to the
  chosen stop (merge and DEV once, merge only, or stays before the merge), that nothing happens with automatic merge
  off, that git safety checks still stop it, and that the skip is recorded and never shown as a passed test run.

## 0.19.3

### Changed
- **Red tests are attributed by comparison, not by guess.** When a task's tests fail, Maat Studio runs the same suites
  on the branch the task merges into, without the task, and compares the failed tests by name. Failures that are also
  there are not the task's: it goes on towards the merge, with a note. Failures that happen only with the task start
  the automatic fix rounds; if Claude then does not change the code, the task stops with the reason and is not merged
  by itself. When the comparison is not possible, the task is never merged automatically. Results are cached by
  content and test configuration, so the same comparison never runs twice; no AI is involved.
- **Automatic merge only of what was tested together with the target branch.** If the branch moved after the task
  started, Maat Studio first tests the task merged with the current branch. If that fails only because of the
  combination, Claude is asked (at most twice) to bring in the branch and adapt the task. Right before merging,
  everything is checked again under a lock: fresh tests, unchanged test suites, branch not moved, task code
  unchanged, comparison still valid, no foreign commits. DEV starts by itself only when the merged commit has exactly
  the tested content; production is never automatic.
- **Automatic advancement is re-evaluated when something changes** (tests, stop, settings, the target branch), once
  per change, with a pause after a temporary stop, and only for tasks that have a request still pending: old tasks are
  never merged by surprise. Explicit stops are respected.
- **After a manual merge, DEV starts by itself only when the tests cover what was merged** (green, failures already
  present on the branch, or tests skipped by choice). After merging despite the «tests are red» warning, DEV waits
  for you. The same rule applies to «Merge all».
- **Red targeted tests with automatic fixing on run all the tests first**, so the comparison with the target branch
  always happens; a task whose failures were already there no longer stops after a pointless fix round.
- **Deploy commands whose environment cannot be told from the name** are marked «environment cannot be determined»
  in the setup, with a warning when saved.

### Fixed
- **A failed check for foreign commits no longer counts as «none».** When git does not answer, the automatic merge
  retries a few times and then stops with the reason; a manual merge asks you to confirm.
- **The first click after typing in a field works.** A button (for example the answer to a question from Claude)
  sometimes needed two clicks, because the panel redrew itself just as the field lost focus.
- **Claude knows the test command belongs to Maat Studio.** The fix request now says so, and that excluding a test
  is decided by whoever uses the panel; it no longer looks for the command in the project files.

## 0.19.2

### Fixed
- **Finished background commands no longer keep a task «waiting for background commands» for hours.** Recent Claude
  Code versions record the notice that a background command finished as an attachment, not as a message, and Maat
  Studio did not read it: the commands stayed «running» forever, and a task whose turn had ended (with Claude waiting
  for your choice) showed as working. Maat Studio now reads that notice, and also counts commands Claude stopped itself
  (TaskStop). As a safety net, when every listed command is more than 20 minutes old and the conversation has been
  quiet just as long, the task shows as waiting for you.
- **The task page scrolls.** With the terminal or another panel open below, the lower part of the task page (tests,
  «When finished», the buttons) was cut off and could not be reached. The page now scrolls like the other views.

## 0.19.1

### Fixed
- **A question Claude writes in the terminal at the end of its turn reaches the panel.** When the transcript still
  listed background commands (often finished long ago without their notice), the task stayed «working · waiting for
  background commands» and the question was only in the terminal. Now a turn that ends with a question, or Claude
  Code saying it waits for your input while the listed commands are more than 20 minutes old, shows the task as
  waiting for you, with the question.
- **No red test step while the task is still working.** A red result from an earlier run, while the task is not
  finished, shows as amber «N failed earlier»: the final tests run again by themselves when the task is done.
- **After a VS Code restart, open Claude sessions resume by themselves.** «Reload Window» (or closing VS Code) closes
  the terminals, and the tasks showed «Claude session closed» until you clicked «Resume». Now, when VS Code closes,
  Maat Studio notes which Claude tasks had their session open; at the next start (within a day) each of them reopens
  it, as with «Resume», and Claude is asked to continue if it was working. Tasks you had stopped or whose terminal you
  closed are not resumed, and nothing at startup waits for an answer (a session that can no longer be found is only
  noted in the output). Setting `maatStudio.autoResume` (on by default).
- A question at the end of a long message from Claude is recognised too (only the beginning of the message was read).

## 0.19.0

### Changed (requested by the user, outside the feature freeze)
- **A finished task goes ahead by itself: it merges and deploys to DEV without waiting for you.** When a task is done
  and its tests are fine (green on this code, skipped, absent, or red for a reason that is not the task's, see below),
  Maat Studio merges it into the branch it started from, with the same checks and simulation as «Merge», and then, if
  a DEV command is set, starts the DEV deployment. Production never starts by itself. Each task chooses where to stop
  («When finished»: stop before the merge · merge · merge and deploy to DEV, the default · up to production, which is
  only proposed after DEV and always asks). A conflict with the base branch is handed to Claude in the task, and the
  tests and the merge start again when it is done. Any other obstacle (staged changes in the main folder, commits the
  task did not make, a branch open elsewhere) is a notice with the reason and a «Merge…» button, never a blocking
  dialog. Setting `maatStudio.autoMerge` (on by default). **Note for existing users:** open tasks now merge by
  themselves when they finish; choose «stop before the merge» on a task, or turn the setting off, to keep merging by
  hand.
- **Tests are never shown red while Claude fixes them, nor when the failure is not the task's.** While the automatic
  fix loop runs, the Tests step shows «Claude is fixing · round N»; when Claude did not change the code (it concluded
  the failure comes from outside, for example the environment), the step turns grey, «red, not the task's fault», with
  the reason, and the task moves on towards the merge instead of waiting with a warning. After 5 rounds without
  success the step is amber, «N rounds, not solved». The task card, the «To do» strip and «Merge all» follow the same
  rule. A native Claude Code task whose tests turn green after the loop (or are red not because of it) is marked done.
- **DEV and production can be set up from wherever they show «not set».** The flow, the deploy bar and the task show
  a «not set · Set up…» button that opens a dialog: commands found in the project files (package.json scripts,
  Makefile targets, deploy scripts, vercel/netlify/fly/firebase files) with «Use», «Let Claude prepare it» (a task that
  writes `script/deploy-dev.sh` or `script/deploy-prod.sh` and asks before writing), or the command and an optional
  address typed by hand, each field explained. With an address, «Open DEV»/«Open production» appear after a deployment.
  A missing test command is also clickable from the flow.

### Fixed
- «Skip tests» did not remember the choice (the state was written as an object instead of text).

## 0.18.11

### Changed (requested by the user, outside the feature freeze)
- **Red tests are fixed automatically, in a loop, until they are green.** When the tests of a task fail (also the
  targeted ones), Maat Studio sends the failed tests and the end of the output to Claude in the same task, without
  waiting for you; when the task is done again the tests run again on their own, and so on. The task card shows the
  rounds (↻ 2) and, in its tooltip, what failed in the last one; green after some rounds, a notice says «Tests green
  after N fix rounds». The loop stops with a warning, and the buttons to see the output or ask Claude yourself, after
  5 rounds, or earlier when Claude did not change the code since the last round (the failure may have nothing to do
  with the task); if the code then changes, it starts again. In native tasks the tests run again when Claude ends its
  turn; with Maat Assurance, when the task is done again (so `maatStudio.autoTests` must be on). No round starts while
  the task is working or waits for your answer, nor from a run of a single suite. Setting `maatStudio.autoFixTests`
  (on by default): off, red tests only warn, as before, and the round count disappears from the cards.
  Known limit: with two VS Code windows on the same project, the window that runs the tests may not be the one with
  the task's terminal; then the fix is not sent and the usual warning appears.

### Fixed
- **Multiple-choice questions and plans to approve are shown in the panel even when Claude Code writes them late.**
  The hook before each tool now also notes `AskUserQuestion` and `ExitPlanMode`, so the panel shows the question with
  its options, or the plan with «Approve»/«Keep planning», as soon as Claude asks, instead of only in the terminal.

## 0.18.10

### Fixed
- **A permission asked in the terminal no longer disappears from the panel.** When Claude ran two tools in parallel,
  or a delegated agent worked in the background, Maat Studio's activity hook of the other tool could finish after the
  permission notification (PowerShell takes a second or more to start), and the panel took the request as already
  answered: the task stayed «working» while Claude waited in the terminal. Now a hook before each tool that can ask
  for a permission (Bash, PowerShell, file edits, web, skills, MCP tools) notes the tool and its command, one file per
  tool, removed when the tool ends. The panel shows the request **with the command and «Yes»/«No»**, and it closes
  the request when the transcript shows the answer (also given in the terminal), whatever order the hooks finish in.
  «Yes» is offered only when the command is certainly the one asked about: with an agent at work (delegated or in the
  background), a tool of an agent, or two tools waiting at once, the command is shown without «Yes». A tool that has
  already ended (also failed or refused) no longer counts, so a file left behind cannot hide a later request. Sessions started
  before the update keep their old hooks until restarted; for them, in Claude Code 2.1.358 and later, only the
  transcript (not the activity hook) closes a request, so it no longer hides.
- **«Not sent» only when your message really did not arrive.** An automatic notice (a background command or agent
  finished) written by Claude Code counted as your message reaching Claude, and hid the warning. Now only your own
  messages count (typed, or queued while Claude was busy).
- **The start button stays disabled while the task is being created.** A refresh during the operation re-enabled it.
- **«Remove from the list» on a lost task works when its folder is empty.** An empty leftover folder (git had already
  removed the working copy) blocked the removal with «the task folder still exists»; now it is removed. A folder that
  is no longer a git working copy but still has files is left alone, with a message saying to check it.

### Changed (requested by the user, outside the feature freeze)
- **«Start» starts the task, without asking which branch.** Every start opened a list of branches at the top of the
  window. The task starts from the project's main branch, and the «Started» notice says which.
- **Branch for each spec.** A spec shows «Starts from <branch>» with «Change…»; the choice is kept with the spec and
  used when it starts (if that branch no longer exists, the project's main branch is used, with a notice).
- **The project's main branch can be changed from the header** (click the branch name), and in both lists a new
  branch can be created («New branch…», from the project's main branch).

## 0.18.9

### Fixed
- **Permission prompts are shown again with Claude Code 2.1.35x.** Claude Code now writes a tool call to its
  transcript only after you grant the permission, so while it waited in the terminal the panel saw no open tool,
  ignored the permission notification and, after six minutes, showed the task as «no activity for N min». A queued
  background-task notice written meanwhile also counted as Claude's activity and hid the request. Now the panel shows
  the request from the notification alone, and queued notices no longer count as activity. In this case the command
  is shown only in the terminal, so the panel offers «Show the terminal» and «No», never «Yes»: nothing is approved
  from the panel without the command being visible there.
- After you approved in the terminal, the call written with its earlier generation time could keep the request box
  on while the command ran: the last activity is now the most recent time in the transcript, not the last line's.
- «Yes» is no longer offered for a permission asked while another tool is open, when the panel cannot know the
  command: a request from a delegated agent, or any request in a session of Claude Code 2.1.358 or later (or one that writes `call-started` lines) (there the
  open tool is already approved and the request is for another call, not yet written). Before, «Yes» showed the open
  tool and approved the hidden one.
- A message from the panel that Claude Code queued while busy no longer shows as «not sent».

### Known limits
- A permission asked by a background agent after the main turn has ended is not shown in the panel (as before).
- With two read-only tools run in parallel, if one is still waiting for permission when the other finishes, the
  request box disappears; the terminal still shows it.

## 0.18.8

Fixes from the audit after 0.18.7, each reproduced first with a test that fails on 0.18.7. No new features; still in
feature freeze.

### Fixed
- **The panel no longer changes screen while you write.** Three causes, each reproduced with a test:
  - a refresh that read the drafts just before the first save of a new specification arrived after it, without the
    new draft: the panel took it as deleted, closed the Studio (at the next click or focus change) and stopped saving
    what you wrote next, so the draft kept only its first lines and the list did not show it at once. The panel now
    closes the Studio for a missing draft only if the refresh was read after that draft was saved;
  - at the end of a long operation (a task started, a specification started with questions, a spoken story, an issue
    turned into a specification) the panel jumped to that task or draft even with the Studio open or the cursor in a
    field. Now it stays where you are; the new item is in the sidebar. Choices from a click on a notification or a
    command still move the panel;
  - the agent's terminal, opened on its own (a task that was waiting) or seconds after a click, took the keyboard:
    what you were typing could end up in the terminal. It now opens without taking the focus; when you ask for it
    («Terminal», then «Resume», also after choosing a Codex session) it still takes the keyboard. Answers and
    messages sent from the panel to an open terminal (seconds later, after the restore point) show it without
    taking the keyboard either.
- **Restore points: the evidence is taken when the point fails, not earlier.** 0.18.7 recorded the folder's content
  when the hook computed it and kept that value if the point then failed (for example in `update-ref`): files changed
  in between (state B) were in no point, yet the panel's point (A) was taken as covering the turn. Now the hook
  computes the content again at the moment of the failure (the hook is still running, so Claude has not read the
  message) and records it only in the «failed» row, marked as such; if it cannot compute it, or more than 13 seconds
  have passed since the hook script wrote the message (Claude Code stops the hook at 15; on a slow machine node may
  start seconds after the script), there is no evidence and you get a warning. «Failed» rows written by
  a 0.18.7 hook (a terminal still open with that version) are not taken as evidence. A hook stopped by Claude Code (no
  outcome) always gets a warning, also for a panel message whose content had not changed.
- **Restore points: an event is closed only when it is finished.** 0.18.7 wrote the «handled» mark first: if the
  extension stopped before the warning or before the late point, the reopened window skipped the event. Now a
  «started» mark is written when a window begins, and «handled» only after the warning and the late point (saved, or
  failed after 5 attempts, which is now said with a warning). A started event without «handled» is taken up again when
  VS Code reopens, within a day (other events: only within a minute, as before). A second window that sees an event
  another live window has just started waits for it, and takes it over if that window dies or does not close it within
  two minutes. The late point waits at most 2 s for the restore-point lock (the first attempt waited up to 60 s); it
  can still wait behind a point this same window is saving.

### Known limits
- After a restart, or when two windows read an event at the very same moment, the same warning can appear twice: a
  duplicate rather than a loss.
- A process that keeps changing files exactly between the hook's failure and the moment Claude reads the message is
  not seen.
- An interrupted event is not taken up again if the log rotated in between (its row is in the old file), or, for «the
  hook did not answer», if another message arrived after it; the newer message gets its own warning.

## 0.18.7

Fixes from the final audit before the public beta, each reproduced first with a test that fails on 0.18.6. No new
features; still in feature freeze.

### Fixed
- **Restore points: a later state no longer proves the earlier one.** When the hook failed to save the point before a
  panel message, 0.18.6 kept quiet if the task folder, when Maat Studio looked, matched the panel's point. That proves
  nothing about the moment the turn started: you may have edited files in between and the agent may have put back the
  earlier content (A → B → A), so your edits were in no point and no warning came. Now the hook records the content of
  the folder while it is still running, so before Claude reads the message (Claude Code waits for the hook): when it
  holds the restore-point lock, the same computation used for the point (no extra work), or at the moment it gives up
  if the lock does not come. The panel's point covers the turn only if it is that same content. Without that evidence
  (the hook stopped before computing it, the hook did not answer at all, or an older hook) there is a warning and a late
  point, even for a panel message.
- **Restore points: a failure is never lost when the log is busy.** The warning for a turn without a point depended on
  writing a «handled» mark under the log's lock: with the lock held by another window, or a write error, the event was
  marked as handled in memory and then dropped (no warning, no late point, no retry). Now the warning and the late
  point happen anyway. On the following checks the mark gets up to 5 more attempts and a late point that could not be
  saved up to 4 more (5 in all), each waiting at most 1 s for its lock. Waiting for the log's lock is shorter (1 s
  instead of 4 s per event; it still blocks the extension for that time). With two windows and a busy lock you may get
  the warning twice: a duplicate rather than a loss.

### Known limits
- A panel message whose hook does not answer at all, or is stopped before it records the content, now always gets a
  warning and a late point, even if the panel's point exists: one warning too many, never a hidden failure.
- A background process that keeps changing files while you send a message can change them between the panel's point
  and the hook: you get a warning (the two contents differ).
- If VS Code closes after a warning but before the «handled» mark is written, a window reopened within a minute warns
  again. Pending retries live in memory: after a restart a late point that could not be saved is not retried.
- If the hook is stopped by Claude Code after waiting for the lock but before computing the content (a very large
  folder), there is no evidence and you get a warning.

## 0.18.6

Fixes from a second independent audit, each reproduced first with a test that fails on 0.18.5. No new features; still
in feature freeze.

### Fixed
- **The panel offers production only when the command would start.** The panel counted a task as «in DEV» also with
  an old record, a DEV deploy of another commit, a DEV deploy made with modified files or a main folder with
  uncommitted changes, and offered «Publish to production…», which the command then refused, with no button to deploy
  DEV again. The rules now live in one place (`lib/deploy.js`) used by both the command and the panel: when production
  would not start the panel shows why and, when the fix is a new DEV deploy, a «Publish on DEV again…» button. A DEV
  record from an earlier version is shown as history («earlier record», amber), no longer as «in DEV»; a damaged one
  as «incomplete record»; a DEV deploy made with uncommitted files as «with uncommitted files», not a plain tick; a
  production record from an earlier version as «published, earlier record». The panel reads the main folder only when
  a merged task is on DEV, and without git's optional locks.
- **Restore points: no more false matches between a panel send and a different message.**
  - The text fingerprint no longer ignores spaces inside the text: «limit to  10» and «limit to 10», or two different
    indentations, are different messages. Only Windows line endings and spaces at the edges are ignored.
  - A missing session id, on either side, no longer counts as a match.
  - Each hook outcome closes the panel sends before it: a send that never arrived (cleared, or the terminal closed)
    cannot cover a later message with the same text typed by hand after another turn.
  - A panel send covers only an outcome within 20 seconds (was two minutes), and only while the task folder still has
    the content of the panel's restore point (checked only when the hook fails): a message queued while the agent was
    working, or anything that changed files in between (a tool, failed or not, a background process), gets its own
    warning and late point, because the panel's point is no longer the state before that turn. A send without its own
    point (you chose «Continue without a point») covers nothing.
  - With hooks from versions before 0.18.3 (no log), only a restore point created by the hook within its time counts
    as the point before the message; a later one, or one created for another reason, already contains the agent's
    changes.

### Known limits
- A panel message that sits in the input for more than 20 seconds before you submit it counts as typed by hand: if its
  hook fails, you get a warning and a late point (the panel's point exists anyway).
- If Claude Code changed the text of a message before passing it to the hook (other than line endings and edge
  spaces), a hook failure on a panel message would be warned about: one warning too many, never a hidden failure.
- Terminals started by a version before 0.18.3 (no hook log) still treat a message within 30 seconds of a panel
  restore point as the panel's. Restart those terminals.
- If the hook of a panel message fails and the agent has already changed files by the time Maat Studio notices, you
  get the warning even though the panel's point exists: one warning too many, never a hidden failure.

## 0.18.5

Three last fixes from an independent review of 0.18.4. No new features; still in feature freeze.

### Fixed
- **Old deploy records no longer authorize production.** Records written before this version did not say which checks
  were applied (and before 0.18.3 they had no modified-files count, read as «clean»): a DEV deploy of the same commit
  could let production start. Each record now carries the version of the checks (`v: 2`) and always the number of
  modified files; production starts only from a complete DEV record of this version. Older or incomplete records stay
  in the history (in 0.18.5 they still marked merged tasks as «in DEV»; from 0.18.6 no), the panel says they don't count for production, and
  production asks to deploy that commit to DEV again. **After updating, deploy to DEV once before production.**
- **Answers to several questions stop if the request changes halfway.** The request was checked only before the
  first key: if the agent's request changed between keys, the remaining keys and the final Enter went to the new one
  and the answer counted as given. Now, before every key, Maat Studio re-reads the request, the terminal and the
  session; if one of them changed it stops, says how many keys it pressed, shows the terminal and the answer is not
  marked as given. Single-key answers (Claude Code «1»/Esc, Codex «y»/Esc) are unchanged.
- **A panel message that never reached Claude no longer hides a restore-point failure.** A panel send covered the
  first hook outcome after it, whatever the message: a line left in the input (or cleared, or the terminal closed
  before Enter) covered a different message typed by hand, whose failed restore point then had no warning, no history
  entry and no late point. Now the send records a fingerprint of the text (16 hex characters of SHA-256, never the
  text) and the session; the hook records the fingerprint of the message Claude Code actually received; only the same
  message is covered. Sends without a fingerprint (older versions) cover nothing: one warning too many rather than a
  hidden failure.

### Known limits
- A panel message that sits in the input for more than two minutes before you submit it counts as typed by hand: its
  restore point is warned about as missing (a late one is saved).
- A panel message merged with other text in the input before submitting (two sends, or text added by hand) is not
  recognised as the panel's: a warning, not a hidden failure.
- Between the last check and a key press there are still a few milliseconds.

### Manual checks (real CLIs)
- Claude Code: answer from the panel a question with two or more choices; while it runs nothing should be interrupted.
- Claude Code: start a task in Maat mode (`/maat:change …`) and send a message from the panel: no «restore point not
  saved» warning should appear (the hook must receive the same text the panel sent).
- Codex: approve an elevated-permission request from the panel («y»).
- After updating, a project already deployed to DEV: production asks for a new DEV deploy.

## 0.18.4
The `studio-v0.18.3` tag exists but was never released: on the CI runner, with no Claude Code sessions folder, the test
helpers read the machine's real one; they now always use a temporary one. The code is the same as 0.18.3.

Consolidation and security only: no new features. After this version Maat Studio is in feature freeze.

### Fixed
- **Publishing deploys only the code you confirmed.** The commit was read before the confirmation and the command ran
  on whatever was in the project folder afterwards: a commit, a branch switch or an edit made while the dialog was open
  was deployed and recorded under the old commit. Now, after you confirm, a lock shared by all VS Code windows is taken
  (no merge, undo, base update or pull from Maat Studio meanwhile, and no second deploy) and commit, branch, modified
  files, the command and the DEV record are checked again: if anything changed, nothing runs. Production needs a clean
  commit that went to DEV from a clean folder with a successful result. If the folder changes while the command runs,
  the result is **uncertain** and does not count; a window closed halfway leaves **interrupted**; a run stopped after an
  hour is **uncertain**. If the result cannot be saved, the record is written again directly, and a leftover «running»
  record of the same window no longer blocks the next deploy. Exit code 0 is reported as «command finished without errors», not as a verified deployment.
- **Hook scripts never write outside the task folder.** The shell and PowerShell hook scripts wrote predictable
  temporary files in `.maat/studio/`: a symbolic link there (also one committed in a repository) made them overwrite a
  file anywhere, and a junction made them create files outside. They now refuse links, junctions (also broken) and
  directories in place of their files, create temporary files with random names that must not exist, and never read
  the start note through a link (it would end up in the agent's context). Append-only logs refuse hard links.
- **Panel approvals reach only the request you saw.** The check «is it still the same request?» used the state of the
  last refresh: a new request arriving in the meantime (another command) received the «Yes» given to the previous one.
  Before pressing any key the state is now re-read from disk; the answer must match the current request, in the same
  terminal, with choices inside its options (multi-select questions are answered in the terminal). «Yes» is always
  «yes, this time». Tasks, specs, comparisons and the independent reviewer; Claude Code and Codex.
- **Answers from two windows no longer overwrite each other.** Each send writes its own `answers-<id>.md`, named in the
  line given to the agent; `answers.md` changes only after a successful delivery. A send that cannot reach the agent
  (for example from a second window) no longer changes what the agent is about to read.
- **Clean installs of Claude Code**: with no sessions folder yet, a task that never started starts from scratch instead
  of resuming a conversation that does not exist, and a session that never began is not resumed. The SessionStart hook
  record counts as a start also when Claude Code uses another configuration folder.
- **Restore-point log rotation loses nothing**: the unread end of the rotated log is read before the new one, rotation
  happens under the log's lock, «already reported» is found in the rotated log too (no duplicate warning in another
  window), and a hook result arriving after its timeout no longer takes the coverage of the next panel message (which
  produced a false warning).
- **«Resume all»** no longer stops at the first session that fails to start; it says which ones did not restart.
- **«Cancel and delete» always keeps a copy**: when the task folder is already gone, the branch is saved in
  `refs/maat-backup/` before being deleted (before, `-D` removed it without a copy); an existing copy is never
  overwritten; the copy is read back before anything is deleted.

### Known limits
- Deploy commands run in the project folder, which Maat Studio does not isolate: a temporary worktree would miss the
  untracked files deploy scripts usually need (`.env`, dependencies), and copying them is not acceptable. Untracked
  files are not checked; a change made outside Maat Studio during a deploy is detected only when it changes commit,
  branch or tracked files.
- Link checks happen just before each write: a link swapped in the few milliseconds between check and use (TOCTOU) is
  not caught. The hook scripts cannot open folders without following links.
- Between the approval check and the key press a few milliseconds remain.

### Manual checks (real CLIs)
- A permission prompt answered from the panel while Claude Code asks a second one right after.
- First start on a machine where Claude Code was never used.
- Publishing to DEV and production with your own commands, including a commit made while the dialog is open.

## 0.18.2

From spec to production in one view, and a panel that tells the truth: every question, permission and stuck message
shows up in the panel with the button to answer it, and no state is shown as fine when it is not.

### Added
- **The Flow is a graph**: Code → Tests → Merge → DEV → Production. Tests are a node of their own (running, green,
  red, skipped by choice); a direct «without tests» edge goes straight to Merge; red tests loop back to the code with
  the round count (↺ ×N). Merged tasks stay in the Flow until they reach production. Every dot can be clicked.
- **Publishing to DEV and production** with the commands you configure per project (never chosen by Maat Studio):
  production only after DEV and only with an explicit confirmation, on the same commit; the result and the last lines
  of output are kept, and the Flow shows which tasks are in DEV and in production.
- **Branches you choose**: a new task or spec asks which branch to start from (proposed: the one open in the project
  folder); «Merge» asks which branch to merge into (proposed: the one the task started from). Merging into a branch
  that is not open leaves the project folder alone; unsaved changes there are allowed when they do not touch the
  same files. The merge dot shows the target branch.
- **«Cancel and delete»** for a task that is not merged: one confirmation listing what disappears, with a backup of
  the work (commits and unsaved changes) in `refs/maat-backup/<id>`.
- **Task page**: a task opens its own page instead of a side panel; Esc and «← Back» return where you were.
- **Tests you can see**: while they run, every «Run the tests» of that task is disabled and shows «Tests running…»;
  the task, the Flow and the sidebar show suite, duration and the last lines. The verdict is per suite («still to
  run: …»), and fixing red tests reopens the same task instead of creating a new one.
- **Live activity**: an outline icon animated by action (thinking, writing, reading, running, searching…) and the last
  three actions scrolling next to it, for Claude Code and Codex. Still with «reduce motion».
- **Git card in the Overview**: repository, main branch (selectable per project, with a warning when the chosen branch
  no longer exists), remote with a link, what is left to push or pull. «Push» and «Pull» are run by Maat Studio with a
  time limit and a real result; when they fail, the reason in words and the terminal as a way out.
- **A task whose folder was deleted by hand** is no longer hidden or left with a «Resume» that fails: the Overview
  shows it with «Recreate the folder» (from its branch) and «Remove from the list» (the branch stays).
- **Compatibility table** in the README.

### Fixed
- **Messages sent from the panel always start.** Claude Code took text and Enter arriving together as a paste and left
  the line in its input box. Every message Maat Studio types now sends the text, then Enter on its own. If Claude
  still does not start within 15 s, the panel says so, with «Send now» and «Show the terminal».
- **Requests made in the terminal appear in the panel**, for tasks, specs, the independent reviewer and the proposal
  comparison: a permission prompt with the exact command and «Yes, go ahead» / «No», a multiple-choice question, a
  plan waiting for approval. The panel presses the same keys you would and checks that they arrived. It relies on
  Claude Code's Notification hook, so it applies to sessions started by this version.
- **No false red and no false «waiting for you»**: background commands, sub-agents working in parallel, long thinking,
  context compaction, a session open in another VS Code window and Codex approvals are read for what they are. The
  tree, the status bar, the badge and «To do for you» use one display state, the same as the panel.
- **Stopped is said**: after No, Esc or an API error, when the terminal exits, or when Claude ends its turn with a
  question, the panel says what happened and how to go on; «Resume» no longer loops.
- **Specs have the same live readings as tasks** (permissions, stops, long commands). «Ask for a change» and answers
  to a spec are marked as sent only when they really start, also after choosing the Codex session; resending no
  longer delivers them twice.
- **Codex texts say Codex** in tasks and specs (your words and titles in «…» are never touched).
- **One percentage everywhere**, and a plan whose steps are all done no longer stays on screen.
- **Buttons are disabled while their operation runs** (merge, tests, review, push, publish, answers…); the extension
  refuses a second click, and the reviewer starts once even when launched from the panel and the tree together.
- **Merge refused because of changes in the project folder** offers «Source Control» instead of an OK only.
- **Git never hangs forever**: every Git command has a time limit (10 minutes, `MAAT_STUDIO_GIT_MS`) and says the likely
  cause (a password, an SSH passphrase, a GPG signature); Git never prompts on a terminal that is not there.
- **Sign-ins and installs that really start**: GitHub sign-in runs `gh auth login` with the choices already made and
  tells you to copy the code; switching Claude Code to claude.ai asks once, then runs; installing Git with winget
  accepts its terms in the command (you confirmed in the dialog) and mentions the administrator prompt. If the browser
  does not open, the panel says where the link and the code are.
- **Answers are written under a lock** next to `answers.md`, never through a symlink; metadata writes refuse symlinked
  folders under `.maat/`.
- **Checkpoints and turns**: a message typed straight into the terminal is matched to the right turn, and a missing
  checkpoint is reported with its reason.
- **The sidebar selects a spec you just saved**, and changing an option no longer scrolls the page back to the top.

### Manual checks (Codex is beta)
These depend on the real Codex CLI and were not verified end to end:
- the approval keys sent from the panel (`y`, Esc) on your Codex version;
- the session file format read for live activity, including turn end and your own messages;
- whether Maat Studio's `-c notify=…` replaces a `notify` you set in your Codex configuration;
- the Codex trust prompt for a new task folder.

## 0.18.1

Dictation that writes while you speak, reliably.

### Changed
- **On-device speech recognition.** The «Live» dictation window uses Chrome's on-device recognition (Chrome 139 or
  later) when the language is installed: the audio never leaves the computer and works offline. The first time it
  offers «Download on-device recognition» (once, about 200 MB, downloaded by Chrome); until then it uses the browser's
  online service and says so (Google for Chrome, Microsoft for Edge).
- **Language.** Dictation follows the language of the Maat Studio panel, no longer VS Code's interface language (with
  VS Code in English, Italian speech was recognised as English). The window has a «Language» switch
  (Italiano / English) that is remembered. OpenAI transcription follows the same language.

### Fixed
- A network hiccup no longer ends dictation: the window retries with a growing pause, up to five times.
- On Windows the window stays on top while it listens (a covered window can stop the browser's recognition), the first
  time in the bottom-right corner; it becomes a normal window again when dictation ends.
- Closing the window in the middle of dictation keeps the final text already received in the field and ends the
  session, instead of waiting for a timeout.

## 0.18.0

A stabilization release before the public beta: no new features. Every change below comes from an audit of
reliability, security, performance and accessibility, and each has a regression test.

### Fixed
- **Outcomes are reported as they are.** Starting a task, a second proposal, «Resume all», answers, messages and
  review comments no longer say «sent» or «started» when the agent did not start or the message was not delivered:
  the toast says what happened and what to do. Answers that cannot be delivered stay in the form and are not marked
  as answered.
- **First start cancelled.** If the very first start of a Claude task is cancelled (or the terminal cannot open), no
  phantom session is recorded: «Resume» starts the task afresh instead of resuming a session that never existed.
- **Restore points.** The `UserPromptSubmit` hook records its outcome; if the point before a prompt could not be saved,
  Maat Studio saves one as soon as it notices, marks it «after the start of the turn: may already contain agent
  changes», writes it in the history and warns you. Empty nested repositories no longer make a point fail; going back
  never deletes a folder that took the place of a file; pruning old points never removes the one being restored.
  The agent mark of a point is written atomically.
- **Merges.** If a commit hook rejects the commit or the merge fails, the merge is aborted and the main branch is left
  as it was, with git's own reason in the message.
- **Removing a task** whose folder was deleted by hand, or that git can only half remove, completes and says what was
  left on disk.
- **Damaged task list.** A `tasks.json` that cannot be read is kept as a copy (`tasks.json.rovinato-…`) before anything
  is rewritten, and the panel says so.

### Security
- Settings that choose which program runs (`maatStudio.claudePath`, `maatStudio.codexPath`) are machine settings: a
  workspace cannot set them. Maat Studio does not run in Restricted Mode (untrusted workspaces) or virtual workspaces.
- A `.cmd` wrapper on Windows (npm, pnpm, yarn) is started through node with its script, without cmd.exe; any other
  `.cmd` goes through cmd.exe with every argument quoted and escaped. Free text can no longer add commands.
- Hook scripts live in the extension's own storage, with versioned names, written atomically; links in the panel only
  open files inside the task; branch names for push are checked; update downloads go to a private temporary folder
  and only from GitHub hosts; draft ids are checked before they become paths.

### Performance
- The panel checks for changes every 3 seconds while the window has focus and every 10 seconds when it does not,
  without overlapping refreshes; an error in a background refresh is logged instead of stopping updates.
- History files are read from their last megabyte only; git common folders, session and Codex caches are bounded.

### Accessibility
- Icon-only buttons have a spoken name; tooltips also appear on keyboard focus; toasts are announced and stay longer
  when the text is long; status dots have a text label.
- In Claude Code native mode the Maat phase track and «Path» are hidden, since they do not apply.

### Tests
- New `launch-outcome` and `hardening` suites (17 tests); each was checked against the previous code, where it fails.

## 0.17.2

A reliability release from a full audit: no new features.

### Fixed
- **Restore points.** If the point before a turn cannot be saved, Maat Studio asks «Retry», «Continue without a point»
  or «Cancel»; Cancel starts no turn (no terminal, no message, no resume). This applies to starting and resuming an
  agent, messages, review comments, tests to fix, conflicts, «Tell Claude» and `/maat:review`. Messages typed directly
  in a Claude Code terminal get their point from a synchronous `UserPromptSubmit` hook before Claude reads them (run by
  VS Code's own runtime, no extra install); with Codex, which has no such hook, the limit is stated in the Guide.
  Going back to a point is refused while the task is starting or resuming, also from another window.
- **Going back safely.** A folder that still holds ignored files or a nested repository is no longer deleted when a
  point restores a file in its place. «Undo the update» is all-or-nothing: if the files cannot go back, the branch
  returns to the update instead of mixing the two. Removing a task also removes its review snapshots.
- **Second opinion.** Windows hooks read their input as UTF-8, so prompts and paths with accents are no longer
  garbled. A new review no longer removes the copy of one still running in another window. When the noted Codex
  session no longer exists you can start a new one or pick one, and the comments stay pending. The «delivering» mark is
  renewed while sending is still open. Reviewer copies, snapshots and state are cleaned up with the task.
- **Merges and conflicts.** File names with accents, symbols or quotes are read as they are (`-z`) in simulated merges,
  conflict foresight, update from main, the task's file list, targeted tests and line counts. «Merge all» skips, with
  the reason, fix tasks still waiting for their origin task and merges the ready ones after them; a fix task whose
  origin was merged and then reverted is not merged on its own. Removing a task whose folder is already gone works.
- **Tests and commands.** On Linux and macOS a test run that times out stops its whole process group, so «Fix
  everything» no longer hangs. TAP summaries are counted correctly, and `node --test` with no test files is no longer
  «tests pass». A relative folder starting with `-` becomes `./-app` in sh; `^` is an escape only in cmd.exe.
- **Conflict scheduler.** A request arriving during a run now respects the minimum interval instead of restarting at
  once (the cause of the intermittent macOS CI failure «too early for another run»).
- **Panel.** Space presses the focused button; Tab stays inside dialogs; the «Other» menu works with the arrow keys,
  Home, End and Esc. History entries are shown in the current language. Quoted titles are never translated. Task ids
  are always escaped in HTML attributes and in CSS selectors. The merge and copy icons are drawn in SVG (some fonts
  showed empty squares).

### Tests and CI
- New regression tests for rollback, process timeouts, merge ordering and the scheduler (with a fake clock); the
  editor-marks test waits for the computation to finish instead of a fixed pause.
- The macOS job now counts: a failure there fails the workflow (a runner that never starts is reported as a warning).
  Tests also run on Node 22 and 24; the test command lists the files (`node --test test/*.test.js`), because from
  Node 22 `node --test test/` no longer searches a folder given as argument.

## 0.17.1

A reliability release: no new features.

### Fixed
- **Restore points.** Files whose names contain spaces, accents/Unicode, quotes, `#`, `*`, `[`, a leading `-`, newlines
  or tabs are restored correctly (and counted correctly in the replay). Going back to a point is all-or-nothing: if a
  file cannot be removed or written halfway, the worktree is put back exactly as it was. The point before starting or
  resuming an agent is saved before its terminal opens, and messages sent to an open session get their point first.
  Going back is refused while the task's agent is working, even from another VS Code window; saving and restoring
  points across windows use a shared lock with orphan recovery.
- **Second opinion.** Every review is bound to the exact code it read (HEAD plus a fingerprint of uncommitted changes).
  The reviewer works in a temporary detached copy that is removed afterwards (Codex with `--sandbox workspace-write`),
  and a review is rejected if the task's worktree changed while it ran. A review whose code changed since is flagged
  «Review out of date», with «Review again»; findings follow the current lines or are marked «no longer placeable»
  instead of landing on the wrong line. A review running in another window is no longer closed as failed.
- **Review comments.** Comments are marked delivered only once the line has reached the agent's terminal: cancelling
  the session choice, a missing session or a failed launch leaves them pending. Claude Code sessions resume with their
  id, Codex sessions with the noted one or the one you pick. Two clicks or two windows never send them twice, and the
  panel says «delivered to the terminal». Each review message gets a unique file name and never overwrites another.
- **Fix tasks.** Fix tasks from the editor or from a task's red tests start from that task's branch; those from a red
  combined test start from the merge of the tasks involved. Uncommitted changes are never ignored silently: commit
  them first or start without them. A fix is merged only after the tasks whose code it contains.
- **Test commands.** Folders and test files with spaces, apostrophes, `&`, `(`, `#`, `$`, `%` or non-ASCII letters are
  quoted correctly for cmd.exe on Windows and for sh on Linux and macOS, in detection (monorepos and subfolders
  included), suite management and targeted runs.
- **Panel.** Tasks started from a short request (`/maat:change`) also get the note on structured questions, through the
  session-start hook (command line unchanged). With the panel in Italian, known English status phrases are shown in
  Italian. Emoji icons that some fonts draw as empty squares are replaced by small SVG icons or plain symbols. «No
  activity for N min» has a Terminal button, and the project overview shows stopped tasks with Terminal or Resume.

## 0.17.0

- **Fix everything automatically.** One button («✦ Fix everything automatically», command `Maat Studio: Fix everything
  automatically`) goes through every item to fix, in the right order: finds Claude Code and Codex, installs or updates
  Maat, opens the sign-in in the browser, detects and verifies the test command. It asks first only before a commit or
  before installing a program from the web, and never pushes. At the end it says what is fixed, what is left to you and
  what failed. Every item also has its own «Fix» button.
- **Test command detected and verified.** Maat Studio looks for the test command across ecosystems (npm, pnpm, yarn,
  workspaces, turbo, nx, pytest, Django, Maven, Gradle, Go, Rust, RSpec, PHPUnit, Elixir, Deno…), also in subfolders,
  with a confidence; it checks the best candidate by listing the tests or with a short run and saves it only if it
  responds. A project with several parts gets one suite per part. The preview address, the base branch (from
  `origin/HEAD`), the language (from VS Code) and suggested project rules (formatter, linter, package manager, commit
  style) are detected from the project too.
- **Help everywhere.** A Help center («Help», F1, Ctrl+K, `Maat Studio: Help`) with 44 short topics: concepts, every
  view, a legend of colours, states and symbols, glossary, shortcuts, common problems and what can be undone, with
  search. A «?» next to every view, section and task tab opens the right topic.
- **Agent questions explained.** Each question shows why the agent asks, what changes, every choice with what it
  implies, the recommended one and why, and the safest one; «You decide» and «Not sure: pick the safest» are always
  there. Sessions get a short note asking agents for this structure; older and plain-text questions still work.
- **Tips of the moment**, from simple rules (no AI): rerun out-of-date tests, fix red tests, update a task that is
  behind, merge order with fewer conflicts, two tasks on the same file, a spec without acceptance criteria. One click to
  act, «Not now» to hide.
- **Update from main.** «Update from main» (key `u`, command `Maat Studio: Update from main`) merges the base branch into
  a task that is behind, in its worktree; conflicts are shown with the usual tools.
- **Targeted tests.** After a change Maat Studio can first run only the tests related to the files touched
  (`maatStudio.targetedTests`); a targeted-only green never counts for merging.
- **Second opinion and pull requests in one click.** «Second opinion» has the task reviewed by another agent that did not
  write it; «Open pull request» pushes the task branch and opens or updates its pull request on GitHub (token from
  `GH_TOKEN`/`GITHUB_TOKEN`, git's credential helper or `gh`, never shown).
- **Essential mode and narrow panel.** `maatStudio.panelMode` (auto, essential, full): the essential mode shows only
  what needs you; a narrow panel (side bar, split editor) gets a compact layout.
- **Errors that say what to do.** Error messages explain what happened and offer the next step (retry, open the
  settings, open the terminal…).
- **Folders in the file manager.** «Show in File Explorer» (Finder on macOS) and «Copy path» for the project and for
  every task's worktree, in the panel and in the side bar's context menu.
- **First run and installation.** One line on what Maat Studio is, a 4-step path with the current step highlighted,
  the right first step, and a tour that ends on the Help. Every setting says what it does, its default and when to
  change it. README rewritten: one install command per OS, your first merged task in 5 minutes, troubleshooting.
- **Fixes.** `.cmd` launchers on Windows; the merge view shows the test state; colour contrast; unique task initials;
  a stuck task says why and offers the way out (terminal permission, session closed → Resume); clicking a spec quality
  check no longer opens «One at a time»; heading order in the task detail.

## 0.16.0

- **Two attempts, side by side.** When a spec becomes a task, choose «⇄ Two compared»: the same request runs in two
  parallel tasks, each in its own worktree; with both Claude Code and Codex set up, pick the engine of each attempt (by
  default one per engine). «+ Second proposal» also asks which engine to use. A new «⇄ Comparison» tab shows the
  proposals side by side: engine, status, tests, lines changed, files touched, tokens, duration and summary, with the
  best value of each row highlighted (fewer red tests; fewer lines and files only when the tests agree; fewer tokens;
  less time once all have finished). There is never an automatic winner. «Keep this one» merges it and offers to discard
  the other; «Compare the two» opens the files where they differ in VS Code's multi-file diff. Attempts are linked in the
  sidebar, the task list, the task map and the VS Code tree.
- **Who touched this line, in the editor.** In a file of the main checkout, a thin bar in the task's colour marks the
  lines each active task is changing in its branch, also in the overview ruler. Hover shows the task, its state, its
  request and the links «Open the task» and «Diff»; a CodeLens above code changed by more than one task opens one of
  them. Inside a task's worktree it shows the *other* tasks. Lines are mapped onto the file you are looking at, so they
  stay right after main moves on; files no task touches cost nothing. Off with `maatStudio.editorMarks`.
- **A colour and an initial for every task.** Each task has a stable colour, taken from the theme's terminal colours,
  and a short badge from its title. It appears in the panel, on the task map, on the board, on the editor marks and on
  the task's terminal.
- **Conflicts seen in advance.** For every pair of open tasks that change the same files, Maat Studio tries the real
  merge of the two branches in the background (uncommitted changes included) with `git merge-tree --write-tree`, falling
  back to a temporary index on git older than 2.38; no branch, ref, worktree or merge lock is touched. Clashing pairs
  turn red on the task map; the overview and the Merges tab show the conflicting hunks of each side and a suggested merge
  order, explained in one line; «To do for you» warns before either task is merged; the merge confirmation names the
  tasks that will have conflicts to resolve.
- **Risk of the changes.** A task's Files tab sorts files by risk with simple rules (code without tests, migrations,
  security, config and env, dependencies and lockfiles, CI, very large changes, deleted, generated or binary files),
  with the reason on each file and a «Look at these first: N files» summary, repeated in the merge confirmation.
- **Task replay.** The Timeline tab starts with a scrubber over the agent's turns: one tick per turn, coloured by outcome,
  a play button, arrow keys and dragging. For the chosen turn it shows the request, the files it changed, a diff «before
  ↔ after» or «↔ now», each file as it was in a read-only document, and «Back to this point» with the usual checks.
  Turns without a restore point stay on the scrubber, greyed out, with the reason.
- **Search the conversations.** Find where something was decided across the sessions of every task of a project, merged
  ones too while their transcripts exist, and in the specs. Only what you and the agent wrote is searched; case and
  accents do not matter. A result opens the task at that turn of the replay. In Ctrl+K («In the conversations», from 3
  letters) and in the project's Activity tab. Nothing leaves the computer.
- **Attention, everywhere.** A strip at the top of the home, the project view and the board says what is waiting for you;
  click a group to see its items with their action buttons. The Maat Studio icon shows the same count as a badge.
  Notifications can be chosen per kind with `maatStudio.notify.*` (`maatStudio.notifications` still turns them all off),
  never show twice, open the right task, and can play a short sound in the open panel (`maatStudio.notify.sound`).
- **Task board.** A new «Board» tab shows tasks in columns: in progress, waiting for you, stopped, ready to merge, merged
  (last 7 days). Drag a ready task onto «Merged» to open the usual merge confirmation; every other move is refused with
  the reason. Fully usable from the keyboard.
- **More shortcuts.** `m` merges the selected task (with the usual confirmation), `r` runs its tests, `b` opens the board,
  `g` the project view; tabs go from 1 to 7.
- **Guided first run and a small celebration.** A three-step tour the first time you open the panel (again from the `?`
  help); discreet confetti when a merge completes with green tests (off with `maatStudio.celebrate`, and only a short
  message when the system asks to reduce motion). Plus a loading state, consistent hover and focus styles, and rows and
  cards reachable with Tab.

## 0.15.1

- **Clicking a project opens the project view.** Clicking a project (in the sidebar, on the home cards or in the
  search) now opens its overview without opening one of its tasks on its own, also from the Specs tab; a new
  «New spec» strip there offers the three ways to write one (guided, free, brainstorming). The Flow, Merges and
  Previews tabs still select a task as before.

## 0.15.0

- **Review a task's changes and send comments to its agent.** Select lines in a file of a task (or on the starting
  side of its comparison) and choose «Comment for the agent» from the editor's right-click menu: the comment keeps the
  file, the lines and the quoted code. Comments pile up per task in the Files tab, next to the changed files (+/−, click
  for the side-by-side diff with the base); one can be removed before sending. «Send the comments to the agent» puts
  them in a single message (file:line, quoted code, request) and sends it to the task's agent, resuming the
  conversation if its terminal is closed; sent comments are marked and never sent twice.
- **PR description ready to copy.** «PR description» in a task prepares the pull request text in markdown, without AI
  and without network: summary, request or spec, plan, changed files with +/−, test results per suite, the test
  together when the task was part of it, and «Refs #n» for the linked Issue. It opens in an untitled document, with
  «Copy» to the clipboard. Nothing is sent to GitHub.
- **Fix with a task.** A new command, «Maat Studio: Fix with a task», creates a task with the context already in the
  request: from the editor's context menu with a selection (file, lines and the selected code, plus the problems VS
  Code reports on those lines), from the problems of the current line or file, and as a quick fix in the light bulb
  on any diagnostic («Fix with a Maat Studio task»). Red tests get a «Fix this» button, both in a task's tests and in
  the combined run: the request carries the command, the suite, the names of the failed tests when the output shows
  them (node:test, TAP, Jest/Vitest, pytest, Go) and the last useful lines of the output. Before creating, a short
  confirmation shows the first line of the request, which you can change; the request is capped in length. The
  project is the one that contains the file; a fix for a task's red tests starts from that task's branch.
- **Small visual improvements.** The project page shows a task map (open tasks as nodes coloured by state, in the
  suggested merge order, with arcs for «starts from the branch of», «waits for» and shared files; click a node to
  open the task; hidden with fewer than two tasks). The Token box has a 14-day sparkline with the values in its
  tooltip and accessible label. The panel takes its base colours from the VS Code theme, so it reads well in light and
  dark themes; state changes use short transitions, turned off when the system asks for reduced motion; empty lists
  (no tasks, no tests yet) say what to do next, with the right button.
- **Task timeline.** A new «Timeline» tab in the task panel shows, newest first, what happened in the task: each of
  your requests with the agent's turn grouped under it (files read and modified, commands run, other actions, errors,
  the agent's last sentence), with time, turn duration and turn tokens; test results, merges, undone merges and restore
  points in the same stream. Click a file to open it in the task's folder. Filters: all, files, commands, tests, restore
  points. Read from the local Claude Code transcript or Codex session (only the last 3 MB and 40 turns); an unknown
  format shows what is there, without errors.
- **Restore points per task.** Before each agent turn (task start or resume, a message or answers sent from the panel,
  a message typed in the Claude Code terminal via a `UserPromptSubmit` hook) Maat Studio saves a snapshot of the task's
  folder (tracked and untracked files, not ignored ones nor `.maat/`) as a private ref
  `refs/maat-studio/checkpoints/<task>/<n>`, without touching the index, HEAD or the branch; identical snapshots are not
  repeated and at most 30 are kept per task. In the timeline: «Compare» opens the diff between a point and now;
  «Go back to this point» asks for confirmation, first saves a point of the current state (so it can be undone), then
  puts the files back (added, removed, modified, untracked) without changing branch or commits. It refuses while the
  agent is working, with a git operation halfway through, or while the task is being merged, removed or tested.
  Removing a task removes its points.

## 0.14.4

- **Each merge commit names its task.** Merges now end with a `Maat-Task: <id>` line. Recovering a merge that was not
  recorded uses that id, so two tasks with the same title (even on the same base) can never take each other's merge.
  For merges written by earlier versions, without the id: if more than one merged task has that title, «Undo merge»
  refuses instead of guessing, and recovery does not attribute the merge to anyone.
- **Test artifacts: a report-like folder name is not enough.** Output folders (`coverage/`, `reports/`,
  `test-results/`…) count only at the project root, and a code file inside them (`reports/report-service.js`) stays
  source; generic report names (`report.json`, `results.xml`) count only at the root, so `src/reports/report-service.js`
  or a fixture under `src/` is never an artifact. Test results saved by earlier versions that recorded a source file as
  an artifact are now «to rerun» (reason: the source changed during the tests).
- **Token history written by versions before 0.14.2 is flagged where it may count twice.** Those versions archived
  sessions idle for more than 120 days without remembering which ones, so an archive from them may count some
  sessions twice. On first load, a `usage.json` with archived entries but no `archivedTotals` has those entries marked
  (`legacyArchive`, `dup`), and the mark stays after newer archiving. A session never seen before that may already be
  in such an archive (started more than 120 days ago, or with no known start) is still counted but marked too. The
  numbers are not changed: the Token panel shows «≈» on the totals involved, with a note that they are indicative.

## 0.14.3

- **A file changed in the same instant as the last commit, with the same size, now changes the code fingerprint.** The
  fingerprint is computed on a copy of git's index; the copy now keeps the index's own timestamp, so git re-reads files
  that changed in that same instant instead of taking them as unchanged («racy git»). Before, a test result could
  stay «fresh» after such a change.

## 0.14.2

- **A task started from another task's branch never owns that task's merge.** If it brings no changes of its own, its
  merge is recorded as empty and «Undo merge» has nothing to undo; it no longer reverts the other task's work. When
  recovering a merge that was not recorded, Maat Studio takes only a merge with this task's own message that no other
  task already records. Registries written by earlier versions with the same merge commit on two tasks: undo refuses
  for the task the commit does not belong to.
- **A new source file created while the tests run makes the result stale.** Only files shaped like test output
  (`coverage/`, `test-results/`, `htmlcov/`, `*.log`, `junit*.xml`, `report*.html`, `.coverage`…) count as test
  artifacts; any other new file is a source change and the tests must be rerun. Test outputs with other names can be
  declared in the project's `.gitignore`. The last checks before merging (each task's result, the combined test) now
  run inside the merge locks, right before git merges.
- **Token usage of an archived session is counted once.** Sessions idle for more than 120 days move to the archive; if one is read again (its transcript still exists, in one or more windows) or resumed, only the tokens beyond what was already archived are added, instead of counting the whole session again. `usage.json` now remembers, per archived session, its archived total; files written by earlier versions keep working.

## 0.14.1

- **«Undo merge» undoes only the merge commit the task created.** The merge records its commit only when it really is the merge of that task (parents: the branch before the merge and the task's tip); a merge that brought no changes is recorded as such and «Undo merge» says there is nothing to undo, instead of reverting an unrelated commit.
- **If the registry is locked right after a git merge or undo**, Maat Studio retries; if it still cannot write, it says that git did the operation but the panel did not record it. Repeating the merge finds it in the history and records it, so it can still be undone.
- **Merge, «Merge all» and «Undo merge» never overlap**, in the same VS Code window (a quick double click) or across windows: they share one lock on the main branch, «Merge all» holds it for the whole sequence, and a second request is refused with a clear message instead of running. A task cannot be merged or removed while its tests run (and vice versa). If the in-progress marker cannot be written, nothing starts. Registry and token-usage writes no longer go ahead when their lock cannot be taken (they used to overwrite after 4 s); locks left by a crashed window are recovered as soon as its process is gone.
- **Test results count only for the code and the suite configuration they tested.** Each result now also records
  the suite's name and command: changing a suite's command makes its result «to rerun» (older results are compared
  with the command they recorded). Files the tests create (reports, coverage) are kept as the task's *test
  artifacts*: they no longer make the result stale, also with several suites or after deleting them. If a run changes a
  tracked file, or a file of the task that existed before the run, the code changed under the tests: the result does
  not count and must be rerun. Right before merging (single merge and «Merge all») the result is checked again on
  disk, with the suites as they are now: if the code or the suites changed, nothing is merged.
- **«Test together» is the default condition for merging several tasks.** Its result now also depends on the target
  branch's name and on the suites (name and command, in order), besides the tasks, their content and the merge order.
  Without a fresh green combined test, «Merge all» offers only «Test together, then merge» or a separate override,
  «Merge without combined test…», which reopens the confirmation with a warning and is logged in the history when used.
  The combined result is checked again right before merging. Combined results saved by earlier versions must be rerun.
- **Codex sessions: a stable, unique match between task and session.** Starting a Codex task (or spec) notes the start
  time in `.maat/studio/codex-session.json`; the task's session is the first one Codex opens in that folder after the
  start (within 15 minutes), noted once and never replaced: a session started later in the same folder no longer takes
  its place (before, the newest session of the folder won and overwrote the note). Tasks from earlier versions keep
  their noted session; without a note they are matched only when their folder has exactly one session. When the
  session is not certain (none yet, two started together, several without a note) nothing is resumed automatically and
  `codex resume --last` is never used: a picker lists the folder's sessions (start, last activity, first message) plus
  «New Codex session», and the choice is noted.
- **Token dashboard: history kept and better attribution.** Each message's tokens go to its own day and model
  (Claude Code transcripts and Codex `token_count` events both carry a timestamp), instead of the whole session on the
  day of its last activity under its last model. Day counts older than 31 days become monthly counts, and sessions
  idle for more than 120 days move to a compact archive (month × task × engine × model) instead of being deleted, so
  totals no longer drop. Estimated shares (transcript read only at its end, counts saved by an earlier version, a
  session seen again after days) are marked «≈» with an explanation; the «overall» chip lists the monthly totals.
  `usage.json` from earlier versions is migrated on the fly and its old `days` field is still written.
- **One progress average everywhere.** The project ring, the «All projects» ring and the status bar now use the same
  calculation: active (not yet merged) tasks with measurable progress; native tasks without a plan are left out (the
  status bar and the «All projects» page used to count their phase estimate, the project ring counted merged tasks as
  100).

## 0.14.0

- **Maat installs the latest release (2.2.0)**, not the minimum. If Claude Code already has a «maat» marketplace pointing elsewhere (e.g. a local copy), Configurazione and «Check again» say so: adding Maat from GitHub cannot work while that name is taken. The manual commands start with removing it, and automatic setup replaces it only after you confirm.
- **Safer «Undo merge»**: it refuses, changing nothing, if a git operation is in progress, the main folder is not on the branch the task was merged into, or the merge commit is missing or no longer in that branch's history.
- **Codex on par with Claude Code for sessions, activity and tokens**: each Codex task is matched to its own session by
  reading Codex's local `rollout-*.jsonl` files (`~/.codex/sessions`, or `$CODEX_HOME`; last 14 day folders) and
  picking the newest one whose working folder is the task's worktree; the id is noted in the task folder
  (`.maat/studio/codex-session.json`). Resume now runs `codex resume <id>` instead of `codex resume --last`, which could
  reopen a session of another project; specs resume the main-folder session that mentions their brief. `--last` is
  only the declared last resort (logged in the «Maat Studio» output). The same file feeds the task's live view
  (commands, edited files, Codex's plan), tokens, context and model. Codex's format is internal: unreadable lines are
  skipped.
- **Token dashboard by model and engine**: each session's summary in `usage.json` now records its engine (Claude Code
  or Codex) and model, and the «Tokens» box adds compact «by model» and «by engine» rows (today, 7 days, overall in the
  tooltip). Codex sessions are counted too.
- **Several check suites per project**: besides the single test command, a project can have more suites (frontend,
  backend, integration, end-to-end, build…), managed from the test command button: suites detected from the project
  files are offered with the reason (`test`, `test:e2e` and `build` scripts of package.json, pytest, go test, cargo
  test…), or written by hand; a suite can be renamed, changed, disabled or removed. Each suite has its own result,
  bound to the code it tested (fresh or to rerun); a task is green only when every deciding suite is green on its
  current code, and the task shows one chip per suite (click to run just that one). Long suites can be marked
  **on demand only**: they do not run by themselves or block merges, but you can see they were not run. «Try
  together» runs the same suites on the combined code. Projects without suites keep their single test command.
- **Token dashboard**: a «Tokens» box in a project's Overview shows the tokens used today, in the last 7 days and overall, and the tasks and specs that used the most. Counts come from Claude Code's local transcripts (input, output, cache reads and writes, delegated agents included); a per-session summary is kept in `usage.json`, so the numbers stay after a task is merged or its transcript is gone. Tokens only, no prices.
- **Observed vs. estimated progress**: each task now says where its percentage comes from. A solid bar means observed
  (plan steps ticked, e.g. «3 of 5 plan steps», a value written by Maat, or done/merged); a striped bar with «≈» means
  estimated from the phase. Native Claude Code tasks without a plan show no made-up percentage, just the last
  activity; their plan from TodoWrite, when there is one, drives the percentage. Tasks without a percentage are left
  out of the project average.
- **Tasks from GitHub issues**: for a project with a GitHub remote, «# Issues» (next to Pull/Push, and in Search)
  lists the open issues and turns the one you pick into a task with the default mode: title and body become the
  request, the task title starts with `#N` and the merge commits say `Refs #N`. Issues are only read, never closed or
  changed. They are read with the `gh` CLI when it is installed and signed in, otherwise with GitHub's public REST API,
  using the token git already stores for github.com (credential helper), if any; the token is never shown or saved.
  After picking the issue you choose «Task now» (default) or «Specification first»: a draft specification with the
  issue title and text, which keeps the issue reference and hands it to the task it becomes (`Refs #N` at merge).
  **Linked pull requests**: task and draft details show «Issue #N · Linked PRs»; on click Maat Studio asks GitHub for
  the PRs that mention the issue (its timeline) and, if the task branch is published, those opened from that branch,
  shown as «PR #M (open/merged/closed)» with links. Fetched only on request, cached for a minute; errors are shown
  in the row with «Retry».
- **Sturdier with new Claude Code versions**: what a task is doing now comes from Claude Code's documented hooks (session start with the exact transcript path, last tool used) instead of guessing the transcript folder. If the transcript format changes, unreadable lines are skipped, the panel notices from the latest lines and falls back to the hooks («Using Bash») instead of showing stale activity. Same Italian text, different meaning (a «Stop» button vs a «Stopped» state) now has one consistent English translation.
- **English by default, Italian on request**: the panel, messages, dialogs, environment checks, the report and the
  microphone window are in English unless you pick «Italiano» in Configurazione (setting `maatStudio.language`).
  Commands and settings in VS Code's own lists follow VS Code's display language (`package.nls*.json`). What Maat
  Studio sends to Claude or Codex, commit messages and the spec markdown stay as they were.
- **«↻ Check again»** on every engine in Configurazione and as a command («Maat Studio: Check the installation»):
  after installing Claude Code, Codex or Maat by hand, it re-reads program, sign-in and Maat and says what it found.
  Programs installed after VS Code started (~/.local/bin, npm, Homebrew, bun, volta) are now found too.
- **Switch engine from Configurazione**: «Use this» is always there (also by clicking the engine's header); an engine
  that is not ready offers to be set up.
- **Claude Code native is the default task mode**; **Maat Assurance** (plan, independent review, real run, record)
  is optional, per task («Claude Code» / «Maat Assurance» when creating it) or as the default in Configurazione
  (setting `maatStudio.taskMode`, `native` or `maat`). Native tasks start without the Maat plugin. Two Claude Code
  hooks, passed with `--settings` only to that session, keep the panel informed: at the end of each turn the task shows
  *tocca a te* (review, ask more, or «Segna fatta»); a new message puts it back to work. A task marked done stays done
  at the end of a turn. Guided specs (questions, brainstorming) still use Maat.
- **Native mode with Codex** too: the request goes to Codex as written (no Maat skill), and Codex's `notify`, passed with
  `-c` only to that session, marks the end of each turn. Codex has no "new message" event, so the task goes back to
  work when you write to it from the panel.
- **Several VS Code windows on the same project**: the task registry is saved with a short lock and a three-way merge
  (as read, as changed, as it is now), so a window no longer overwrites what another one changed (a task created,
  the engine recorded, a preview URL); removals are respected. This also fixes the same race inside one window.
  Tests, «Prova insieme» and merges in progress are recorded per process: other windows show them as running, refuse
  to start them twice, and show «un'altra finestra sta unendo» near *Unisci tutte*. A record expires when its process is gone.
- **A real microphone in every field**: click 🎙, speak, click again (or press Enter) and the text lands in the field.
  Esc cancels. The field pulses red while listening and turns blue while transcribing; the status bar says the same.
- **Live dictation («Dal vivo»)**, the default when Chrome or Edge is installed: a small «Microfono di Maat» window
  listens with the browser's speech recognition and the words appear in the field *while you speak* (interim words
  greyed, then final). The window opens once and is reused; Fine/Enter ends, Esc restores the field as it was. It
  talks to Maat Studio through a local server on 127.0.0.1 with a random key; its own browser profile keeps the
  microphone permission.
- **More providers, chosen in Configurazione** (block «🎙 Microfono nei campi», setting `maatStudio.dictation`):
  - **Claude**: Claude Code's own dictation, driven in *tap* mode inside a hidden session (no live words: Claude Code shows them only in its own terminal). No terminal to hold keys in;
    the dictated text goes to the field and is never sent to the model (no tokens). Needs a claude.ai sign-in.
  - **OpenAI**: records on your computer and sends the audio to `gpt-transcribe` with your API key, kept in VS Code's
    secret storage (or `OPENAI_API_KEY`). Recording uses Windows' own audio API; elsewhere sox, arecord or ffmpeg.
  - **Windows**: presses Win+H for you, so Windows dictation types straight into the field. Free; the fallback on Windows.
  - VS Code dictation (editor beside the panel) stays available.
- **Automatic**: live dictation when a browser is available; otherwise it follows the default engine (Claude → Claude's microphone, Codex → OpenAI). If that one
  cannot be used, it falls back to Windows dictation (VS Code dictation elsewhere) and says why. A failure offers
  «Riprova», the fallback, or changing the key.
- If the hidden Claude session stops on a question at start-up, its window is shown instead of waiting silently.
- **Test results are tied to the code they tested.** Each run stores a fingerprint of the task folder (every file,
  untracked ones included, `.gitignore` respected, Maat's own `.maat/` state excluded). If a file changes afterwards,
  the result is shown as *da rifare* everywhere (card, merge check, inbox) and no longer counts. Files the tests create
  or rewrite (reports, coverage) do not invalidate it; a code change during the run does.
- **Merging asks for fresh tests**: with an outdated or missing result, *Unisci* offers to run the tests first and
  merges only if they are green. *Unisci tutte* can run the outdated ones and then skips those that turn red.
- **Prova insieme** (test on the combined code): the ready tasks are merged in the proposed order on temporary
  commits, checked out in a temporary folder (dependency folders such as `node_modules` or `.venv` linked, never
  copied or deleted) and the test command runs there. It finds regressions that only appear when tasks meet, even
  without a git conflict; a conflict stops it at the task that does not fit. Neither the main branch nor the tasks are
  touched. The result (panel «Insieme», under the merge order) holds while the main branch and every task's content
  stay the same, in the same order; otherwise it is shown as *da rifare*. *Unisci tutte* offers «Prova insieme, poi
  unisci» when two or more tasks are about to be merged and there is no green combined result for that code; if
  together they are red, nothing is merged.

## 0.13.0

- **Configurazione** page, always in the sidebar with the engine in use and a green/amber dot. Claude Code and Codex
  sit side by side, each with its steps, its state and its own *Configura … automaticamente*. One engine is enough.
- The **engine in use** shows as a tag in the project header. With only one engine ready, that one is used; with both
  ready, the panel asks once which one is the default. It can be changed from Configurazione at any time.
- Safe switching: you cannot switch to an engine that is not configured (the panel offers to configure it first). If the
  chosen engine stops working and the other is ready, the other is used and the panel says so. A task or draft is only
  resumed with the engine it started with; if that one is gone, the panel says so and offers to configure it again.
- An engine whose program is gone no longer counts as ready because of an old successful sign-in.
- **Claude's microphone** works with Claude Code 2.1.3xx: it no longer passes `--no-session-persistence`, which now only
  works with `--print` and made the session exit with code 1. If the microphone terminal still closes with an error
  right away, the panel says why and offers a way out: *Accedi a Claude* when the sign-in is missing, otherwise
  *Riprova*, *Usa la dettatura di VS Code* or *Apri il registro*.
- The Claude sign-in is read correctly again: Claude Code 2.1.3xx prints `auth status` as multi-line JSON, which left
  the step on *da verificare*. *Ricontrolla* now checks the right engine and says what it found.

## 0.12.0

- **Codex** as an alternative engine (beta): choose Claude Code or Codex on the welcome page (`maatStudio.engine`). Tasks
  and specs run in the Codex CLI with Maat's skills (Maat 2.2.0); *Configura automaticamente* installs the Codex extension, opens
  the ChatGPT sign-in and installs Maat in Codex. Claude Code stays the default and is unchanged. Each task and draft keeps
  the engine it started with, so switching engine never resumes a Claude session with Codex or the other way round.
- Choosing the **test command** is now a pick list: what the project suggests first, each command with the reason
  (also in subfolders, for monorepos), then examples, a free command and *Riconoscilo da solo*. PlatformIO projects get
  `pio test -e native`.
- **Deleting a draft** spec: a trash icon next to each draft in the project list and on its card, *Elimina questa bozza*
  at the end of the writing area and *Elimina* in the footer, which no longer overlaps the main button.
- The 🎙 is now always visible (faint) in every field you can dictate into, and one click starts dictation.
- Welcome page: the button is now **Configura automaticamente** (was *Prepara tutto*). The sign-in step says
  *sto controllando…* with a spinner while it checks, and *da verificare* with a *Ricontrolla* button when Claude Code's
  answer cannot be read; before, it showed *controllo…* forever and checked again on every refresh.
- **Annulla l'unione** (rollback) on tasks merged by the panel: one new commit that takes the task's changes out
  (`git revert -m 1` of the merge commit). The history stays. With conflicts it stops and changes nothing, and it refuses
  on a dirty folder. Merged tasks now stay listed after *Togli worktree e ramo*, so they can still be undone.
- **Ricevi / Invia** next to the branch, with the commits to receive and send. Push asks first and says where it goes;
  pull is `--ff-only`. Both run in a terminal, so Git shows credentials and errors itself. With no remote, VS Code
  publishes the branch.

## 0.11.0

- One-command install: `install.ps1` (Windows) and `install.sh` (macOS, Linux). They find VS Code even when `code` is
  not on the PATH, offer VS Code and Git when missing, install the latest `.vsix` from the Releases and open VS Code.
- Updates without the Marketplace: a daily check of the Releases with an **Aggiorna** button, the command
  *Cerca aggiornamenti* and the `maatStudio.updates` setting.
- Publisher id is now `diegoiorio` (the extension id becomes `diegoiorio.maat-studio`); marked as preview.

## 0.10.0

- **Benvenuto** page, opened on first start when something is missing: Claude Code, Claude sign-in and Maat, each
  checked automatically, and one **Prepara tutto** button. A VS Code walkthrough with the same steps.

## 0.9.0

- **Prepara tutto**: installs the Claude Code extension if missing, opens the Claude sign-in in the browser and waits,
  then installs Maat for the user (`--scope user`). Sign-in check in the environment panel.

## 0.8.0

- The Claude Code microphone in every text field: a dedicated session whose `UserPromptSubmit` hook passes the
  dictated text to the field and blocks the prompt, so the model never reads it.
- Specs can be written as one single text or by sections; the last choice is remembered.

## 0.7.0 – 0.7.1

- Talk to Claude: a microphone button that brings you to the task's Claude session (`/voice`); dictation hints.

## 0.6.0

- *Fatti consigliare*: Claude compares two alternative implementations read-only and recommends one.

## 0.5.0

- A second proposal for the same request, run in parallel, with side-by-side comparison; UX review.

## 0.4.0

- *Una alla volta*: the things waiting for you, one at a time, handled in place.

## 0.3.0 – 0.3.1

- Live view, day summary, next move, report, search, rules, fewer clicks.

## 0.2.0

- Spec studio with guidance, answers in the panel, progress and tests.

## 0.1.0

- First version: task diagram, one worktree and one Claude terminal per task, shared files, merge simulation and
  merge.
