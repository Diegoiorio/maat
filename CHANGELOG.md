# Changelog

Format: one section per version (`MAJOR.MINOR.PATCH`), most recent first.

## 1.10.0 — subagents in the foreground, and a stop that keeps its reason

A minor version: one default changes. Found on a development pilot with two large tasks (a few thousand lines each),
not part of any published benchmark.

- **Subagents in the foreground.** Claude Code 2.1.x launches the Agent tool in the background; in `claude -p` the
  session waits at most 10 minutes after its last turn, then stops what is still running and drops its partial result
  (stderr: `Background tasks still running …`). On a large task the acceptance-test-writer of test-red was still
  writing when the cap came: the phase closed with no JSON block, a STOP, and the work of the phase parked in staging.
  `run-phase.sh` now launches every phase subsession with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` (documented by
  Claude Code: it removes `run_in_background` from the subagent tools and stops moving subagents to the background), so
  the subsession waits for its subagents as the workers always asked. A value already in the environment is kept. A STOP
  of `valida` after that stderr line now says that Claude Code stopped a background subagent at its wait cap (BG-CAP).
  Counterproof: without the export the fake subsession sees no value.
- **A stop that keeps its reason.** The acceptance-test check after implement and fix ran its analysis (prescribed
  change, functions unchanged) only for an OK outcome; on a phase that had already stopped it replaced the stop with
  «acceptance tests changed after test-red (files)», hiding why the phase had stopped (the pilot: an implementer that
  stopped on an acceptance test no correct code could pass, shown as five source files with inline Rust tests changed).
  The analysis now runs for a STOP too, never re-recording the fingerprint: every change prescribed by the plan → the
  STOP of the phase unchanged, with the usual `AVVISO` lines (STOP-INVARIATO); a real change of an acceptance test or a
  file outside every `scrive:` → the deviation as before, followed by «the phase had already stopped: <its reason>»
  (STOP REASON KEPT). Counterproofs: with the analysis back to OK outcomes only the prescribed case is the
  deviation again; without the suffix the reason is lost.

The harness fingerprint changes: update between cycles.

## 1.9.9 — the stops of benchmark v4 that came from Maat itself

A patch. Five of the runs of benchmark v4 (Maat 1.9.8) stopped with no defect in the code: on N4 because of how
test-red read a red and a deviation, on N6 because of the mutation the plan wrote.

- **A red at the position of a shared test helper (N4).** Go prints the `t.Errorf` position of the helper that fails,
  a sibling `_test.go` of the package outside the write scope of the plan, never the test file: test-red found no
  position and stopped with `rosso_senza_asserzione` although the red was on the declared text. `plan-check.sh rossi`
  now takes, only when the declared text matched and the test file is named nowhere in the message, the first
  `<path>:<line>` of another test file of the same test unit (Go: a `*_test.go` in the same folder; Rust: a `.rs`
  under the same `tests/` tree), with the reason «red on the declared assertion via shared test helper <file:line>»
  (POSIZIONE-HELPER). Never a production file, another folder or a traceback of another file. Counterproof: without
  POSIZIONE-HELPER the helper case is `rosso_senza_asserzione` again.
- **One deviation line for several tests (N4).** `test-data: T1, T3 — <what> — <why>` (ids separated by `,` or `/`)
  was refused as a line without its test ID. Each id now goes through the whole check as a line of its own — its rows,
  its own judge (the judge file of `plan-check.sh giudizio` for that id), `plan-check.sh deviazione` — with one row
  per id in `.deviazioni-test` and the first id that fails as the STOP (DEV-ELENCO-TN, GIUDIZIO-TN-ELENCO). The same
  for `defective-test: T1, T3 — <class> — <why>` in implement and fix (FORMA-ELENCO): proofs, judge and «corrected
  once per cycle» per test (GIA-ELENCO), one `Deviazione accettata` line per test in `driver.log`, counted per test
  by `cycle-report.py`. Counterproofs: checking only the first id lets a test without its judge pass; the old Tn check
  of the judge file refuses the line; forma with one id leaves the line out of its form; the register without the list
  corrects a test twice; `driver.py` and `cycle-report.py` reading «T5, T6» as one test.
- **A mutation that drops names (N6).** The plans replaced a condition with a bare literal (`if a > max {` →
  `if false {`): under Rust `deny(warnings)` the counterproof did not build, `rosso_raccolta`, and nothing was proven
  (correctly: a build error is never the mutation killed). The plan author and both plan reviewers now ask for a
  replacement that keeps the names (`<cond> && false`, `<cond> || true`), and `plan-check.sh lint2` prints an
  `AVVISO` naming the dropped names for `.go`, `.rs`, `.ts`, `.cs`, `.java` and C/C++ files (MUT-NOMI-PERSI; a warning,
  not a violation: a name may still be used elsewhere). Counterproof: without MUT-NOMI-PERSI no `AVVISO`.

The harness fingerprint changes: update between cycles.

## 1.9.8 — a test check that could not fail, and more time for the Linux CI groups

A patch with no change to how Maat behaves.

- **`run-phase-s2.test.sh`.** The check «pytest, nothing in `.visti`» (1.9.4) stayed in `run-phase-s3.test.sh` when
  1.9.7 split the file, but the case it looks at (`b1`) runs only in `run-phase-s2.test.sh`: there the file never
  existed and the check always passed. It moved next to the checks of `b1` and now also requires the file to exist
  (created empty for a pytest test).
- **CI.** The Linux groups took 900–1065 s of their 1200 s on the CI of 1.9.7: job limit 30 minutes (from 25), group
  limit 1500 s (= 30 × 60 − 300, as on macOS); the per-suite limit stays 1200 s.

The harness fingerprint changes: update between cycles.

## 1.9.7 — the slowest test suite split in two for the Windows CI

A patch with no change to how Maat behaves. On the CI of 1.9.6 the Windows job of `run-phase-s2.test.sh`, alone in its
group, stopped at 4501 s on the per-suite limit of 4500 s (TIMEOUT, no red case) and passed on the second attempt: the
suite had grown with the cases of 1.9.3 and 1.9.4 to the edge of the limit.

- **`run-phase-s3.test.sh`.** The second part of section 14 of `run-phase-s2.test.sh` (from the vitest case `v1`) and
  its section 16 moved to a new file, with the same preamble and the fixtures of sections 13 and 14 they use (copied,
  without their checks). Every case and counterproof is unchanged. In WSL, run side by side, the two files took 449 and
  588 s, from about 960 s for the old one (148 cases in both cases: 78 and 70).
- **CI.** `run-phase-s3` has a group of its own on every system: a ninth on Windows, a sixth on Linux and macOS (the
  two halves cost more than the whole file, each with its own preamble and fixtures, and with both in group 4 the
  Linux group passed its 1200 s). The limits stay.

The harness fingerprint changes: update between cycles.

## 1.9.6 — the counterproof selects the variants of a describe matrix

A patch. On a development benchmark round of 1.9.5 the cycle went through plan, test-red, implementation and review
(the hidden tests all green), then stopped at the final counterproof: the test of the plan, named
`<describe> > <title>` as 1.9.5 allows, was run with the `-t` filter `<describe> <title>`, which selects no case of a
describe matrix (`<describe> <target> <title> (<target>)`), so no case ran and the counterproof had nothing to prove.

- **`-t` takes one optional level before the title.** For a vitest name with ` > ` the filter of the counterproof is
  now `<describe> (?:.+ )?<title>` (PATTERN-VARIANTE): it selects the plain case and the variants of a matrix.
  Selecting more only runs more cases: which case belongs to the test is still decided by the rule of `nomi_test`, so
  no other case can be taken for the test. A bare title is unchanged.

The harness fingerprint changes: update between cycles.

## 1.9.5 — a describe matrix named with the describe of its source

A patch. On a development benchmark round of 1.9.4 the plan named the tests of a describe matrix as their source
reads, `<describe> > <title>`, and vitest prints them `<describe> > <target> > <title> (<target>)`: every case was
red and the whole-file record agreed with the log, but 1.9.4 accepted a variant only for the bare title or with the
`describe` of the variant itself in the name, so test-red stopped with `nome_non_attribuito` on every test of the
matrix. That form was left out of 1.9.4 on purpose, to be reviewed on a real case; this is the case.

- **The variant describe may sit between the describe of the plan and the title.** `nomi_test.variante` takes the
  plan name `D > foo` as the variant `v` of the case `D > v > foo (v)` (VARIANTE-INTERNA): the levels of the name
  before its title are the levels of the case just before `v`, `v` is the level just before the title. Every other
  condition of 1.9.4 stays as it was: at least two variants, no literal test of the name, the whole-file record of the
  counterproof complete and in agreement with the log of the gates, every variant red on the declared text. Without
  the record the name stays `nome_non_attribuito`, as before. A name whose describe is not the one before the
  variant (`x > foo`), or a level between the variant and the title, is not a variant.
- The writer of the acceptance tests and the author of the plan are told that the source title of such an `it` may
  carry the `describe` titles of the source.

The harness fingerprint changes: update between cycles.

## 1.9.4 — the names of vitest tests as vitest prints them, «green» only when seen

A patch. Defects of test-red and of the proofs of a test deviation seen on a development benchmark round of 1.9.3,
all on vitest. No check that guards against a false `IMPLEMENTED` is relaxed: a `verde` becomes a more precise STOP,
the `dimostrato` of a name that covers a describe matrix gets two more conditions, and the green of the proofs of a
vitest deviation must be seen. One new outcome of test-red for a name, `nome_non_attribuito`, and one for a variant,
`variante_verde`. The harness fingerprint changes: update between cycles.

- **A name no case of the log carries is `nome_non_attribuito`.** A vitest test named in the plan by a name that no
  FAIL block and no line of the tree of its file carries was `verde` (a STOP that said the test passes), while reds
  of the same file with a similar name (the same leaf, or the leaf with a suffix ` (<something>)`) stayed conflicts.
  Now the T is `nome_non_attribuito` (STOP, also for `esiti`): the reason names the similar reds and the name to
  write, as vitest prints it; those reds are taken by the T, not conflicts (`rossi.json`: `non_attribuiti`), and the
  summary starts with the remedy. A T green in the tree of its file stays `verde`; a red claimed by another T stays
  its own.
- **The source title of an `it` run by a describe matrix claims its variants.** A file that runs the same `it` once
  per target (one `describe` per target, the title with the suffix ` (<target>)`) can be named in the plan by the
  source title of the `it`: the name claims every variant, in the log of the gates and in the JSON report of the
  counterproof (`nomi_test.relazione`, with the structured chain of the case only). The name covers every variant, so
  each must be red on the declared text with its position (the first that is not decides the outcome, with its error
  line), and a variant green on the base, listed in the tree of the file, is `variante_verde` (STOP, with the name of
  the red variant to write) — unless the name already selects the variant with its describe. The claim needs the
  whole file: the text log of vitest never prints a green, skipped or todo case, so at the closing of test-red the
  driver runs each test file with such a claim once more, whole, with the counterproof (the run of the proofs below),
  and `rossi` reads its JSON (`--intero`; `rossi.json`: `intero_richiesto`). The claim holds only on a complete record
  with at least two variants and no case that is the literal test of the name in any state, and every variant of the
  name must be red there: one passed, skipped or todo is `variante_verde`. No record (no counterproof command, a
  crash, a timeout, an error of the file) = no claim, STOP; `esiti` never claims variants. The record and the log of
  the gates are two runs: the record counts only if the per-file line of the log declares the same number of tests
  and of failed tests as the record (one line only, or every line of that file the same: a test can print one), and
  its FAIL blocks are the red cases of the record, counted with their repetitions, and the counterproof keeps its own variables (`NOMI_TEST_PY`,
  `MAAT_MSG_PY`, `MAAT_CONFIG_PY`) out of the tests it runs. A case is the literal test of the name at the level of
  the string too: its titles joined by « > » equal to the name or ending with « > » + the name (a title that holds
  « > » itself). The counterproof judges a
  name that claims variants the same way: one variant passed is green, never a proof on the red ones.
- **«Green» in the proofs of a vitest deviation only when seen.** The vitest log never lists the cases of a green
  file, so a `defective-test` / `finding-test` deviation on a vitest file read its «green» from an absence. Now the
  counterproof runs the whole file and the green is read from its JSON: the old Tn on tree A, the new Tn in the two
  runs of the victim, the corrected Tn of a `finding-test`; the run must be complete, with no error of the file
  itself, and every case of Tn `verde`, otherwise STOP «not seen green». The whole-file result of `counterproof.sh`
  gives every vitest case its `segmenti` and the record a `file_fallito` (an error of the file itself, never a red
  case alone: a failed suite no red case explains, as vitest 1.6 and vitest 4 count them). The JSON files read enter the sha of the proofs of that deviation (pytest unchanged).
- **The summary of an unattributed red in a test file of the plan.** A red no acceptance test claims, in a test file
  of the plan, is summed up as «unattributed red (no acceptance test claims it)» instead of «conflict with the
  existing suite»; the `conflitto:` lines and `rossi.json` are unchanged.
- **Known limits.** A variant claim rests on two runs of the same file (the gates and the whole-file run of the
  counterproof): with the same number of tests and the same red cases, a green case of one run swapped for another
  green case in the other (a test that registers itself depending on the run) is not told apart. Deliberate: the red
  cases, the counts and the literal test are checked; the green cases of the gates are never printed by vitest.

## 1.9.3 — the reds of vitest read as vitest prints them, a ring's code judged on its code, `DEV_PENDING`

A patch. Three defects of test-red seen on a development benchmark round of 1.9.2 (a STOP on correct reds), plus the
reports of the user of a sibling harness. No check that guards against a false `IMPLEMENTED` is relaxed; several are
tightened: the code frame of vitest, a matcher source in a vitest `red if`, a ring's code changed after its closing,
the promotion of a review that only waited for the driver's gates (fail-closed), and the proofs of a test changed on a
finding of the review. One new outcome, `DEV_PENDING` (exit 5), with `--no-dev`. The harness fingerprint changes:
update between cycles.

- **Grouped FAIL headers of vitest share their body.** vitest prints the headers of the tests that fail with the same
  error one after the other, then one body: the first headers had an empty body and were `rosso_diverso`. Now the
  consecutive headers without a body share the body that follows; a separator closes the group.
- **The twin of a proven test in a describe matrix is not a conflict.** A file that runs the same `it` under several
  `describe` (one per target, the name with a suffix) has red twins that no plan row names. A red block is adopted by
  the only proven Tn of the same file whose name differs by one consistent substitution on a describe, red on a
  declared text of Tn in the error, with the same sequence of positions in the test file as a block Tn claims; zero or
  several candidates stay a conflict. `rossi` prints a `gemello:` line and `rossi.json` has the key `gemelli`.
- **A backslash-escaped backtick inside a code span of the plan.** Inside a span opened by one backtick, `` \` `` is
  read as a literal backtick for test names and paths (where a wrong reading fails closed), with a warning; in the
  assertion and mutation cells and in Strings and data-test the two readings must agree, otherwise a VIOLATION (the
  double-backtick span is the markdown form). `run-phase.sh` reads the expected texts and the touched files through the
  new `plan-check.sh attesi` and `toccati` instead of its own regex parsers; the paths of `Interface for:` and of the L6
  check are read the same way, fenced lines skipped, and a line that cannot be read makes the basis STALE.
- **The code frame of vitest does not prove a declared text.** The source lines vitest prints around a failure
  (`NN|` and the cursor line) no longer count as the text of the error: a declared text found only there is
  `rosso_diverso` with its own reason. The position is still read on the whole body; JUnit (pytest) is unchanged.
- **A vitest `red if` written as matcher source is refused.** `toBeDefined()`, `toHaveBeenCalledTimes(1)`,
  `expect(x).toBe(false)` never appear in the report a counterproof reads: `lint2` refuses them, with the text vitest
  prints when it is known; the matcherHint form (jest-dom, `expect.extend`) is a warning. An assertion cell of a vitest
  module whose texts are all matcher source is refused too. The comparison of the counterproofs is unchanged.
- **`copia_anche` in every copy.** The folders a module's tests read as data outside the module are now copied, with
  `--delete --checksum`, into the copy of `test-fast.sh` and into every private copy of the counterproofs (a copy,
  not a link: parallel copies never see each other's writes). A `copia_anche` that contains the module's
  `radice_pacchetti` is refused (`BLOCKED`, and by `maat-config.py valida`).
- **Never install inside a cycle worktree.** Documented in the reference and in `ciclo-worktree.sh`; a dependency link
  renamed by an install inside the worktree (`.<name>-*`) is a STOP on resume, a warning in `stato` and named by
  `rimuovi`; the session guard gives an install in a cycle worktree its own reason (the decision does not change).
- **The freshness of a ring's code is computed from the code, with the ring's base.** `plan-check.sh closed` called a
  ring closed on its sign-off alone, while cycle-state compared the code, so the two answers could differ, and a file
  of a previous ring changed after its closing reached the chain's closing without a review. Now one function
  (`driver.py codice`) answers for `closed`, cycle-state and the driver: ring k ≥ 2 is checked from the base ring k−1
  left (`review-surface.sh check --surface-base`); the files of the previous rings are always new surface, whatever
  list the reviewer chose (`--prev-file`); a superseded ring is judged on the tree it delivered (`--current-tree`); a
  previous ring signed again after ring k's review gives `RING-BASE-MOVED`. A chain whose code changed after its
  closing now waits, naming the files and the remedy, instead of closing on its gates alone.
- **`APPROVED` + `NEEDS_VERIFICATION` promoted in the same phase, without a new review.** A review `APPROVED` whose only
  open evidence was the driver's own gates ended `NEEDS_VERIFICATION` and asked for another review. Now `finalize.sh`
  promotes it to `IMPLEMENTED` in the same phase only when every condition holds: a format 2 plan with no DEV item
  and no obligation, the review's contract equal to the current Basis, the tree unchanged since the review, an
  evidence table that exists and whose open rows are all gates the driver verifies, the evidence complete, the code
  `FRESH`, no blocker/major finding. The check must exit 0 and say so explicitly: any error refuses. The reason of a
  refused promotion is in the driver's line.
- **L6: the plan of ring k goes STALE at k−1's closing only if the code it cites changed.** A plan approved while
  ring k−1 was reviewed `APPROVED` but still open went STALE (`touched`) when k−1 closed, even with its files
  unchanged. Now the plan phase records, by code, the content of every file the plan cites plus k−1's interface files
  (` · citati <fp>` in the `Approved basis:`), only if k−1 had the same reviewed snapshot at the start of every plan
  launch and at the end and those files did not change during the phase; at k−1's closing the same files are compared
  in its last `.post-tree`: equal → no STALE, different → `STALE (citati…)` (stricter than before for a cited file
  changed by someone else). Without `citati` the rule is the one of 1.9.2.
- **An acceptance test changed on a finding of the review is accepted with proof, without a STOP.** A fix that corrected
  a test because the review asked for it stopped on «acceptance tests changed after test-red», with a remedy in several
  steps by hand. Now the driver maps the blocker/major findings of the last review onto the acceptance tests
  (`plan-check.sh rilievi-test`, on the tree the review saw) and gives the fix one `RILIEVO SU TEST DI ACCETTAZIONE`
  line per pair; the fix declares `finding-test: <Tn> — <key> — <why>` (also `rilievo-test: `) and has it judged with
  the judge file of `plan-check.sh giudizio … --famiglia rilievo-test`. `run-phase.sh` proves it again (R1 the key and
  Tn recomputed from the review's `result.json`; R2 only the files of the declared tests; R3 `corretto --classe
  rilievo`: every protected assertion of test-red still there, `raises` with an expected text included, with the same
  chain of enclosing statements, no new `return`/`continue`/`break` before one, nothing changed outside the test but
  added imports of new names, and for vitest no change at all to the body of the test (comment and blank lines
  included: JS is not read reliably enough, any change stops the cycle); R4 red on its assertion on the stubs; R5 green
  twice and alone; R6 the judge, ACCEPT with every requirement and `Finding: <key>`), then records the fingerprints,
  `correzioni.json` and the register as for a defective test. A test is corrected at most once per cycle, whatever the
  family; the same switch `ciclo.correzione_test`; implement cannot use it. Its counterproof is never absorbed (L2), and a broader expected
  exception or a weakened test that passes on the stubs stays a STOP. A fix that changed the test without declaring it
  still stops, with a cause that says so, and the next fix gets `TEST CAMBIATO SENZA DICHIARAZIONE` to declare it
  without redoing it. The cycle report counts the third family.
- **`--no-dev` (so `--worktree`) with only DEV checks left: the distinct outcome `DEV_PENDING`, not `IMPLEMENTED`.** A
  ring whose only open evidence was a check on DEV stayed `NEEDS_VERIFICATION` and its chain never closed. The DEV items
  come from the approved plan only: its `[e2e-locator:` lines and the new `[dev: <ID>]` items of the test plan (at most
  3, each with `red if:` and an existing ID, `plan-check.sh lint`; `plan-check.sh dev` lists them). With the driver's
  `--no-dev` (a flag, never the environment: `FIC_NO_DEV` is always set by the driver), `finalize.sh --no-dev` signs
  `DEV_PENDING` (exit 5) only when the S7 promotion is refused for the DEV items alone: approval not stale (contract,
  tree, reviewed surface `FRESH`), every local gate and counterproof as for `IMPLEMENTED`, no blocker/major finding,
  and the open rows only the driver's gates plus exactly one `dev: <token>` row `NOT RUN` per item. The driver ends
  with `Driver result: DEV_PENDING` (exit 5), says it is not `IMPLEMENTED`, and without `--no-dev` makes the promotion
  attempt with the DEV verification (row 12d). In a chain a `DEV_PENDING` ring (`plan-check.sh closed --dev-pendente`
  exit 5) lets the next ring start with `--no-dev` only; the closing writes `Chiusura: DEV_PENDING` without the e2e
  sub-session, and a mother is never `DONE` while a ring is `DEV_PENDING`, even with an old `Chiusura: IMPLEMENTED`.
  `cycle-report.py` has the field `dev_pendente` (CSV unchanged); the benchmark records map it to its own outcome.

- **Hardening from the review of 1.9.3.** `comm` always runs with `LC_ALL=C` on data sorted the same way (a locale
  could hide a file of a previous ring), and a suite checks it; every plugin script is checked for syntax by the
  suites; `copia_anche` must be a relative path inside the repository (`test-fast.sh` and `maat-config.py valida`).
  For a test changed on a finding, R3 treats as a guard any code line before a protected assertion that does not end
  a statement (`;`, `{`, `}`) and is not as in test-red, and any change to the decorators of Tn: fail-closed, so a
  few correct changes stop and are decided by hand. The promotion of rule 1.4 refuses an empty evidence table or one
  it does not recognise, and `DEV_PENDING` is never signed after a failed check.
- **Known limits.** R3 checks only the body of the protected test: a change to helpers, mocks or fixtures outside Tn that
  makes its assertion trivially true is not detected by the script. The review is the safeguard.

## 1.9.2 — the counterproof mirror of a single-root Node project gets its node_modules (read-only)

A patch: one counterproof ended `BLOCKED` on a development benchmark round of 1.9.1, in a sandbox without network
(npm only-if-cached), on a single-root Node project with the vitest runner: `the runner produced no readable JSON
report`, the output `npm error code ENOTCACHED … request to https://registry.npmjs.org/vitest failed`. The cycle closed
`NEEDS_VERIFICATION` with correct code. No default changes and no check that guards against a false `IMPLEMENTED` is
relaxed.

- **The copy of a module without `copia` gets the module's `node_modules`.** The sync of the copy excludes
  `node_modules` and, for a module without `copia`, nothing brought it back: `npx vitest` in the copy found no local
  vitest and went to the registry (offline: no report, `bloccato`; online: a download of whatever version). Now, when
  the source folder of the module has a `node_modules`, the copy's `node_modules` is a real folder with one symbolic
  link per top-level entry of the source's (the `@scopes` included), marked `.fic-collegato`. Never one link to the
  whole folder: the vitest cleanup (`rm -rf node_modules/.vite`) and the caches the tools write there would land in
  the source. An entry starting with a dot is never linked (`.vite`, `.vitest`, `.cache`, `.vite-temp`, where Vite 5.1
  and later writes the compiled config, and any other: they stay real folders of the copy), except the read-only ones
  of the package managers: `.bin`, `.pnpm`, `.modules.yaml`, `.package-lock.json`. Links that no longer match the
  source are removed, all of them when the source has no `node_modules` any more. The `node_modules` of the module with
  `copia` is never linked (that module, and any module in its folder, is left out of this step); a `node_modules` of
  the copy without the marker, or one that is a symbolic link, is not touched. The mutations still touch only the
  copy's files of the manifest.
- **Limit: a monorepo without `copia`.** An entry of the source's `node_modules` that is a workspace link to a folder
  outside `node_modules` (`node_modules/@app/x -> ../../packages/x`) is linked to the SOURCE package, not the copy's:
  a mutation of that package is not seen by the runner. The outcome is a false negative (the mutation stays green,
  the counterproof `FAIL`), never a false `IMPLEMENTED`; such a monorepo wants `copia`, as before. Nested
  `node_modules` of a module without `copia` are not linked either.
- **Without symbolic links, `BLOCKED` with the reason.** On Git Bash without Developer Mode the link is not created
  (`MSYS=winsymlinks:nativestrict`, so MSYS does not copy instead): `node_modules di <cartella>: collegamenti in sola
  lettura non creati …`, exit 3, the runner is not started (never `npx` on the network).

## 1.9.1 — test-red judges a deviation on the right inputs, the guard reads its scope from the repository

A patch: three STOPs of test-red that no person needed to decide, seen on a development benchmark round of 1.9.0
(5 of 8 tasks closed `IMPLEMENTED` with every hidden test green, no false `IMPLEMENTED`, 3 STOPs in test-red). No
default changes and no check that guards against a false `IMPLEMENTED` is relaxed. The harness fingerprint changes:
update between cycles.

- **The judge of a test-data deviation sees the other planned tests of the same file.** The diff it judges is of the
  whole test file, so it also holds the changes another planned test of that file makes; with only the row of its own
  test the judge took them as unauthorized and stopped. `plan-check.sh deviazione` now prints an `other row:` line for
  every other test of the plan with the same file (both families), the fixed instructions say those changes are planned
  and not part of the deviation, and `run-phase.sh` counts those lines among the inputs the prompt must hold. The diff
  stays whole and recomputed; the new lines come from the approved plan.
- **The judge's inputs in one file composed by Maat** (`plan-check.sh giudizio <spec> <Tn> --run-dir <d>`, the
  deviation text on stdin, exactly one line). The session had to paste every block verbatim and rewrote the deviation
  text in prose, an input missing. `giudizio` writes `<d>/test-red/giudizio-<Tn>-<sha16>.md` (the lines of `deviazione
  -`, `deviation: <text>`, the diff of `diff-test`) and prints two lines, `judge file: <path> · sha256 <sha>` and a fixed
  sentence, which are the whole prompt. The driver accepts that form only when nothing else is in the prompt, the path
  is the one it computes for that test, the file has that sha256, holds one `deviation:` line and is byte for byte the
  blocks it recomputes now with that line and the recomputed diff, and the judge's sub-agent read it whole. Otherwise a
  STOP that names what failed (`frase`, `percorso`, `file`, `sha`, `contenuto`, `tn`, `read`), or «text beside the judge
  file» for anything more in the prompt. The inline form is unchanged. When the text in the result differs from the
  judged one, `.deviazioni-test` and `deviazioni-accettate.txt` keep the declared text and add
  `giudicato=<judged text>`. Only test-red: the defective-test family of implement/fix keeps its inline prompt; there a
  `judge file:` line gets the same check of the text beside it (`extra`, or the sentence missing) and, clean, is still a
  STOP (inputs missing).
- **The guard opens `FIC_SCOPE` from the repository root.** test-red received a scope file path relative to the root
  and the guard opened it against the current folder of the session: after a `cd` into the evidence folder an in-scope
  `Edit` was denied. `run-phase.sh` now exports it absolute, and the guard resolves a relative one on `FIC_REPO`, never
  on the current folder (relative without `FIC_REPO`: denied). Unreadable stays denied.

## 1.9.0 — the build at closing, defective acceptance tests corrected with a proof

**Why 1.9.0 and not a patch:** two defaults change. A `std` cycle no longer closes `IMPLEMENTED` without a build, and
a defective acceptance test written by test-red, which was a STOP for a person, can now be corrected in implement/fix
when scripts prove the defect. Both are on by default and can be switched off (`false` = 1.8). No format Maat reads
changes incompatibly; the new files appear only in a 1.9 run dir. The harness fingerprint changes: update between
cycles.

- **The build is required at closing** (`ciclo.build_chiusura`, default `true`; `false` = 1.8). At `std`, `full` and
  `legacy` (a plan without `Test level:`) `maat-config.py gate-richiesti` lists the `build` of every module with
  `comandi.build` that has a touched file under its `radice` or `radice_pacchetti`, whatever module the file is routed
  to (a shared package declared as a module of its own still builds the frontend that uses it), and of every such
  module for a touched file outside every module (fail-closed: a `tsconfig`, a lockfile, also a README); `gates.sh`
  gives that build the same files, and `finalize.sh` requires it like the other gates (missing → at most
  `NEEDS_VERIFICATION`, `FAIL` → `FAIL`). Up to 1.8 the build ran only where `gate.<level>` listed it (`full`) and
  `finalize.sh` never required it, so a `std` cycle closed `IMPLEMENTED` without one. `min` stays without a build
  (declared limit). The label count is over the modules that declare `comandi.build`, as before.
- **Switches.** `FIC_BUILD_CHIUSURA` (`0`|`1`) wins over the key; empty counts as unset (the key decides); any other
  value, or a key that is not a boolean, keeps the build on with an `AVVISO` line (on is the safe side here).
  `maat-config.py opzione build_chiusura` prints the value. A `maat.json` that sets the key declares `"harness":
  ">=1.9"` or newer (S14).
- **Cost.** One build more for each implement/fix that changes the tree; the review reuses the same evidence (no second
  build); no build in test-red nor on the proof trees of a corrected test. A module on the WSL copy builds on the tree
  (slower). A build that writes files git does not ignore changes the tree and makes the gates `BLOCKED`, now also at
  `std`.
- **`maat-doctor`**: `INFO` when a module declares `comandi.build` and `ciclo.build_chiusura` is not set;
  `WARNING` when a module has tracked files that compile (`.vue`, `.tsx`, `.go`, `.rs`, `.java`, `.kt`, `.cs`, a `.ts`
  that is not a test nor a `.d.ts`) but no `comandi.build`, and when a module with `comandi.build` has a build output
  folder (`dist/`, `.output/`, `.nuxt/`, `build/`, `target/`) in the tree that git does not ignore. Never `MISSING`.
- **A defective acceptance test is a deviation of implement/fix** (`ciclo.correzione_test`, default `true`; `false` =
  the STOP of 1.8, byte for byte). Seen on real cycles: test-red writes an acceptance test that leaks state into the
  other tests of its file (a patch never restored, shared test data changed in place), so a later test of the file can
  never turn green and fixing the test after test-red was the STOP «tg_deviation». The family is
  `test-difettoso: <Tn> — <class> — <why>` (`defective-test: `, the same token in every language), where `<Tn>` is the
  acceptance test that **pollutes**, not the one that fails; `<why>` (at most 200 characters) is for the person and
  the review and never reaches the judge. A STOP of `valida` whose only deviations are of this family (and defensive
  ones) enters the verification; `run-phase.sh` first runs the gates of the phase under the same lock (no evidence or
  `BLOCKED` → STOP), and the following review reuses that evidence.
- **Two classes, closed list**: `stato-condiviso`/`shared-state` and `patch-non-ripristinata`/`unrestored-patch`, Python
  with `pytest` or JS/TS with `vitest`. Any other class (after unmount, async, `expect` message, type), language or
  runner is the STOP `d_class`.
- **The proofs, all by script** (D1–D8), on the tree of the phase and on throw-away worktrees:
  - D1, nothing changes outside `<Tn>`: the changed acceptance files are files of the declared tests, the other files
    are in the plan, never a `conftest.py`, a `setup*`/`vitest.setup*` or a fixture file (`d_files`); Python: the
    module without the node of `<Tn>` has the same `ast.dump` (only `import copy` may be added); JS/TS: every byte
    outside the body of `<Tn>` is the same (`d_outside`); no skip marker added (`d_skip`).
  - D2, the assertions on the expected texts are identical: the protected nodes (Python: an `assert`, a comparison or
    an `assert*` call holding an expected text) or protected lines (JS/TS: `expect(`/`assert` with an expected text)
    of the old and new `<Tn>` are the same multiset, and the old one has at least one (`d_assert`).
  - D3, the defect is of the test: on tree **A** (the current tree with the file of `<Tn>` at its test-red version),
    two rounds of gates on that file (`.prova-a`, `.prova-a2`). The old `<Tn>` must be green in both; red on an
    expected text is the code's fault (`d_on_text`), an import, collection or missing-symbol red is `d_old_load`,
    any other red `d_proof`. Then the **victim V**: a case of the same file red in both rounds on A (at most 3 candidates, in the
    order of the report), green when run alone on A (`counterproof.sh --senza-mutazione`), and green in its file with
    the new `<Tn>` in two rounds on the tree of the phase (pytest: the gates; vitest: two runs of the whole file, since
    the text log of vitest does not list an all-green file). No such V → `d_victim`. V green alone proves an
    order dependency, not that the code is right: that is what D8 is for.
  - D4, red on the stub: on tree **B** (the post-tree of test-red with the new `<Tn>`) the new `<Tn>` is `dimostrato`
    (`.prova-b`, `d_stub`): a `return` or a `try` added before the assertion would make it green there.
  - D5, green on the code: the new `<Tn>` is green in its file on the gates of the phase and on a second round
    (`.verde2`), and green alone (`not_green`).
  - D6, once: one correction per test per cycle, counted from the `Deviazione accettata:` lines of `driver.log` and
    from `log/deviazioni-accettate.txt` (deleting the file does not lower the count; `d_once`).
  - D7, the judge (below). D8, the transformation (below).
  The proof trees are worktrees `fic-prova-<label>-<a|b>-<time>` next to the main tree (`worktree-lib.sh`:
  `wt_prova_crea`, `wt_prova_albero`, `wt_prova_rimuovi`, now shared with `corpus/replay.sh`, which keeps its
  commands): dependencies linked, never copied; the `preparati` of a module copied from the main tree, or produced by
  its `preparazione` only when they are missing there; removed at the end, on a STOP and on a signal. Their gates run
  without the build. Different dependencies, a worktree not created, missing `preparati` that the `preparazione`
  cannot produce, or gates `BLOCKED` → `d_tree`.
- **D8, a closed list of transformations, limited to the test's own state.** The diff from the test-red version must be
  exactly one of: pytest `X.attr = v` (or `setattr`) assigned in `<Tn>` → `monkeypatch.setattr(X, "attr", v)` with the
  fixture added; `patch(...).start()` without `.stop()` → the same call as a `with` around exactly the following
  statements, or `.stop()` in a `finally`; vitest `vi.spyOn` created in `<Tn>` → `.mockRestore()` or
  `vi.restoreAllMocks()` (only when no other `vi.spyOn` is in the file) in a `try/finally`; pytest
  `copy.deepcopy(NAME)`, vitest `structuredClone(NAME)`, `{ ...NAME }` or `[...NAME]`, where `NAME` is defined once in
  the test file by a literal, a constant or a built-in constructor that uses no imported name. Anything else is
  fail-closed `d_transform`: a write into the state of a production module (`setattr` on an imported name, a
  `reset`/`clear`/`cache_clear` of an imported object, `importlib.reload`), a copy of an object that is not defined in
  the test file, a new patch, two transformations, one more statement, a wrapper inside a protected assertion (that one
  is `d_assert`), or a form not recognised with certainty. The syntax analysis only recognises a transformation of the
  list; it is never on its own the proof that a change is safe.
- **The judge** (`maat:spec-plan-reviewer-light` in the foreground) gets only inputs the script recomputes: the blocks
  of `plan-check.sh deviazione - <spec> <Tn> --famiglia test-difettoso --classe <class>` (fixed instructions, test row,
  trace rows, the line `defect: <Tn> — <class>`), the line `trasformazione: …` of `plan-check.sh corretto`, and the diff
  of the test file from the post-tree of test-red (`diff-test … --dal-post`, or its `diff file:` line). Stricter than
  the judge of test-data: **every** call of that agent in the main session of the phase counts, complete or not, and
  each must be a complete foreground `Deviation verdict: ACCEPT`; one incomplete, refused or failing call → refused; the
  prompt, the inputs taken out once, must hold no other non-blank character (`judge_extra`); the answer names every
  requirement of `<Tn>` and `Defect class:` the declared class. The victim and the outcomes of D3 are computed after
  the phase, so they are script proofs, not inputs of the judge. The judge is no longer the only barrier: D2, D3 and
  D8 are.
- **The fingerprint is re-recorded only by the script.** On acceptance `run-phase.sh` keeps `test-red/tests.red.txt`
  (the test-red base), rewrites `test-red/tests.txt`, runs `plan-check.sh basis --write-tests` and `gen` (an approval
  `STALE` → STOP `not_recorded`), and writes `test-red/correzioni.json` (old and new sha256, outcomes on A and B, the
  victim, the transformation, for the review); `rossi.json` stays that of test-red. The guard now denies every phase
  any write under `<run>.run/test-red/`. The register: `log/<label>.deviazioni-impl` («text, verdict, sha256 of the
  proofs»), the same lines in `log/deviazioni-accettate.txt` (the review receives them, with a prompt that names both
  families), a note `note (corrected test, <label>)` in the changelog of the plan, outside the fingerprint, and the
  driver's line `Deviazione accettata: <label> · test-difettoso · <Tn> · sha=…`. The driver classifies the phase
  `OK-DEVIAZIONE` (rule `deviazione-impl`); a deviation not accepted is a human STOP with its cause.
  `cycle-report.py` counts accepted deviations per family (`Accepted deviations: test-data … · defective test …`),
  never among the human STOPs, and says when a project took the default without choosing it.
- **New options of the scripts.** `plan-check.sh esiti <spec> --evidence <dir> --out <file> [--run-dir <d>]`: the
  outcome of every test as `rossi` classifies it, plus `riga_errore` (only the line of the exception or assertion,
  never the test source printed in a traceback) and `casi` (every case of the files of the tests); it never writes
  `rossi.json`. `plan-check.sh corretto <spec> <Tn> --classe <c> --vecchio <file> --nuovo <file> --run-dir <d>`: the
  D1/D2/D8 comparison, lines `violazione <key>: …`, `zone protette: <n>` and `trasformazione: <class>/<runner> —
  <form>`. `plan-check.sh deviazione … --famiglia test-difettoso [--classe <c>]` and `diff-test … --dal-post`.
  `counterproof.sh --senza-mutazione`: entries without a mutation run the named test alone (or, with `"intero": true`,
  its whole file) with the `pytest`/`vitest` adapters in the mirror copy, with lock and manifest; outcome `verde`,
  `rosso`, `rosso_import`, `rosso_raccolta`, `bloccato` or `non_eseguita`; no mixed lists.
  `maat-config.py opzione correzione_test|build_chiusura` prints `1` or `0`. `FIC_CORREZIONE_TEST` (`0`|`1`) wins over
  the key; any other value, empty included, is unreadable and switches the family off with an `AVVISO` (off is the
  safe side here, the opposite of the build). A `maat.json` that sets `ciclo.correzione_test` declares `"harness":
  ">=1.9"` (S14). `maat-doctor`: `INFO` when the project takes the new default without having chosen it, `WARNING`
  when the `preparati` of a module are missing from the main tree (a proof worktree would have to run the
  `preparazione`).
- **Cost of a correction**: three targeted rounds of gates in proof worktrees (two on A, one on B, without build), a
  second round on the file of `<Tn>` in the tree of the phase, two to four single runs, and the copy of the `preparati`
  for each proof worktree. With the WSL `copia` the copy of the worktree must be ready, otherwise STOP.
- **Declared limits.** Only the two classes and only the transformations of D8; any other correction, even a right
  one, is the STOP of 1.8. A copy of the test data (`copy.deepcopy`, `structuredClone`) hides a code that changes the
  data it receives, and breaks or hides production state keyed on object identity (a `WeakMap`, a memo on `id()`):
  the judge is told to refuse that, and the review sees it. `<Tn>` must be an acceptance test of the table; a victim in
  another file (state shared between files) is `d_victim`; at most 3 victim candidates. In vitest a file with an
  error of the file (`afterAll`, a hook) and a red case is `rosso`, not `rosso_raccolta`: the error of the hook does
  not stop the victim there (only a file whose cases are all green is `rosso_raccolta`). Writes through Bash to
  `test-red/`, to the spec or to the live jsonl are still not seen by the guard (as in 1.7–1.8): the fingerprints and
  `basis` `FRESH` remain. A phase can write `.claude/maat.json` (for example `ciclo.build_chiusura: false` with
  `"harness": ">=1.9"`) and the closing would leave out the build, the same class as `gate.<level>` in 1.8: it stays
  visible in `touched.txt` and to the review, no new guard.
- **Postponed** after the benchmark: the contradictions of a spec that implement resolves on its own (S1) and the class
  `tipo`/type of a defective test.

## 1.8.2 — LF in the cycle worktrees, expected texts checked against the code

A patch: no default and no format Maat reads changes.

- **Cycle worktrees are checked out in LF** (`ciclo-worktree.sh crea`). When git could write CRLF there (`core.autocrlf
  true`, `core.eol crlf`, or on Windows `text` attributes without `eol=`), the new worktree gets its own
  `core.autocrlf false` and `core.eol lf` (`extensions.worktreeConfig`, turned on in the main repository only when
  `core.bare` is not true and `core.worktree` is not set; otherwise a warning and no config change) and is checked out
  again in LF if nothing changed in it yet. The main repository and the other worktrees keep their settings. A root
  `.gitattributes` that decides for `*` (`eol=`, `-text`, `binary`) is left to decide. `rimuovi` turns the extension
  off again when Maat turned it on and no other `config.worktree` is left (the main tree's included); ownership passes
  from one cycle to the next. While the extension is on, tools based on libgit2 or JGit may not read the repository.
  The copy of the spec into the worktree keeps the line endings of the main tree.
- **`maat-doctor`** warns (never blocks) when the project's checkouts can be written in CRLF and the `.gitattributes`
  does not decide for `*`.
- **The plan reviewers check expected texts against the code that produces them**
  (`spec-plan-reviewer-light` and `spec-plan-reviewer`, lens L1): a regex or expected literal that misses a form the
  code emits (singular and plural, numbers, units, language), or two parts of the spec that give different expected
  values for the same output, is a `major` finding with the code line quoted.

## 1.8.1 — three STOPs of 1.8.0 nobody could act on

A patch: no default changes and no format Maat reads changes incompatibly (`rossi.json` only gains fields). Found by
running 1.8.0 unattended on real tasks: three STOPs that no person could act on, each in a control point of the cycle.

- **An unstable existing test is not a conflict.** When the only cause of a test-red STOP is an existing test that is
  red, `run-phase.sh` runs the gates **once more** (the evidence of round 1 is kept, so the gates really run again).
  Red in both rounds: the STOP stays, with «(confirmed on two rounds)». Red in one round only: the test is reported as
  unstable (`AVVISO` in the outcome of the phase, `instabile:` in `.rossi` and `rossi.json`) and the phase goes on. The
  round that decides writes `.rossi`, `.gates` and `rossi.json`; round 1 stays in `.rossi1`, `.gates1` and
  `<evidence>.giro1`. If round 2 is blocked or an acceptance test has a different outcome, the STOP of round 1 stands
  (fail-closed). Declared limit: a real conflict that is also unstable is reported as unstable.
- **`plan-check.sh rossi`** writes a structured `conflitti_suite` (`id`, `testo`) next to `conflitti`, accepts
  `--instabili <file>`, binds the «did not run» tests of a Go package that fell to the one test that made it fall
  (one conflict, «(+N tests not run)»), and says when a red is claimed by no acceptance test.
- **The judge of a test-data deviation gets its inputs whole.** The deviation text may be pasted with or without its
  `test-data:` label; a diff longer than 200 lines (up to 2000) goes to the judge as a file
  (`plan-check.sh diff-test … --file`, one line `diff file: <path> · sha256 <sha>`), and `run-phase.sh` checks that the
  judge's own sub-agent read that file whole, with the same hash.
- **A usage limit is a STOP with its reason.** When a sub-session ends on an API error, the driver reads the last
  `result` event of its transcript: a usage or rate limit (429) gives «limite d'uso raggiunto (…)» and a line
  `Limite d'uso: <label> · <error> · <status>` in `driver.log`; other API errors name the error and status; an empty
  stderr is said as such. Running the driver again restarts the same phase. `cycle-report.py` counts these STOPs under
  a cause of their own, not among the human ones. The two Italian literals of these lines (`Limite d'uso: `, `limite
  d'uso`) are frozen (`protocol-strings.list`, section 13).

## 1.8.0 — a cycle that does not die on its own false STOPs

**Why 1.8.0 and not a patch:** the default behaviour changes. Until 1.7.0 any `PHASE RESULT … STOP` ended the cycle.
Measured on eight real tasks run unattended with 1.7.0 (Go, Rust, bats, Python, TypeScript): none reached
`IMPLEMENTED`; five died before any code on a STOP nobody could lift, and in two the delivered tree was worse than the
starting one. Now the driver classifies every finished phase and relaunches by itself one that can be resumed; test-red
accepts judged deviations of test data and writes stubs in existing files; the guard denies a use of the agents that
used to pass; `lint2` refuses a plan it used to approve; and on a module at the repository root the counterproof runs
and a cycle can reach `IMPLEMENTED` where it could not. No format Maat reads changes incompatibly; `ciclo.riprese: 0`
(or `FIC_RIPRESE=0`) gives back the STOPs of 1.7.

- **The outcome of a phase has a class**, decided by a script from the files of the phase (`driver.py`, `classifica`),
  never by the model: `OK`; `OK` with an accepted deviation (test-data, below); **resumable**; **human**; **technical**.
  Technical (exit of `run-phase.sh` ≠ 0, invalid output, a gate `BLOCKED`, a busy lock) is the STOP, WAIT or BUSY of
  1.7. Human is a final STOP (exit 1) whose line names its proof: a decision the code and the tests cannot take, a
  limit proved by a probe, a test deviation of another family or refused, a conflict with the suite, a review that
  asks for a human decision. Anything not classified stays a final STOP (fail-closed).
- **Resumes.** A resumable STOP makes the driver relaunch **the same phase** with the prompt line `RIPRESA (driver):
  <n>/<max> — <cause> — <open findings file>`. Resumable: a plan that stops (`STOP` line) with the spec still
  `DRAFT` (the reviews of round 1 not applied), an `Open decision:` that is not valid, a test-red with a missing stub
  (`rosso_simbolo`), and, only in plan and test-red, an agent or a job in the background not collected at the end. Limits, **per cycle** (counted from
  `driver.log`, so also across invocations of the driver): at most **2 resumes per phase type** (plan, test-red) and
  **3 per cycle**; every resume must **show progress** (another plan fingerprint or other open findings; in test-red
  another cause), otherwise it is a human STOP; over the limit, a human STOP («limite delle riprese»). The record is
  `log/<label>.ripresa` on the stopped phase and a `Ripresa:` line in `driver.log`; a `.ripresa` without its line is
  ignored (`AVVISO`), and deleting one does not lower the count. A second invocation after a final STOP stays stopped
  until the spec changes. A plan that prints `OK` on a spec still `DRAFT` or `NEEDS HUMAN DECISION` is not resumable:
  it is a final human STOP, registered as a `Stop umano: <label> · regola=… · state=<State>` line in `driver.log`, and
  it stays stopped until the State changes (approve the plan or change the spec). When the State cannot be computed
  the line records `state=sha:<12>`, the sha256 of the spec file, and stays a STOP while the file has that hash; when
  the spec cannot be read either, `state=-` stays a STOP (fail-closed) until a person, after checking the spec,
  deletes that line. `cycle-state.sh` has the matching rows. It applies in interactive use too. New optional key
  `ciclo.riprese` (integer ≥ 0, default 2; `0` = 1.7) and the environment variable `FIC_RIPRESE`.
- **Open decisions are typed and checked.** A plan that stops for a human decision writes `Open decision: <type> —
  <text>` (`Decisione aperta:`), type from a closed list. The driver checks what a script can check: `cut` (it runs
  `plan-check.sh skeleton` again), `budget` (the reviewer results in the transcripts of the plan phases, not the
  `giri=` the plan writes itself), `scope` (a quoted line of the spec's out-of-scope and a requirement id) and `proof`
  (`Executed proof: <command> → «<excerpt>»`, found in the transcript of the phase; a command that only prints, or an
  excerpt copied from the command or the spec, does not count). A claim about the code without an executed proof is
  not a human decision: the plan is resumed with it **declassified** to a risk line with a probe
  (`⚠️ Rischio da verificare in test-red: … — sonda: <Tn> — decisione: <key> — se vera: «…»`).
- **Probes in test-red.** `plan-check.sh rossi` runs the probe: red with the expected text → `limite_dimostrato` (a
  human STOP, now with its proof); green on the base → `sonda_smentita` (not a STOP: the claim was false; it is shown
  to the reviewer). A probe is valid only if a resume registered in `driver.log` declassified its key, once per key,
  and its expected text is not already in the red-if. `lint2` checks the same.
- **Weakened checks, declared.** The types `recurrence`, `dispute`, `partial` and `spec` have **no mechanical check**:
  the phase that writes the line could forge what a script would read. Such a STOP is valid, but it says «decisione non
  verificata da script: <type>», the review prompt flags it and `cycle-report.py` prints it (and
  `decisioni_non_verificate` in its JSON). After a resume that already declassified a decision in the same cycle the
  STOP adds «dopo la ripresa che aveva declassato <key>». The `proof` filter and the `budget` count can still be
  defeated with effort (a command that composes the excerpt; re-runs of a review count as reviewer results): their
  limits are declared, and the command is quoted in the STOP. A weaker, declared check was preferred to a forgeable one.
- **Test-data deviations are judged.** In test-red a deviation `test-data: <Tn> — <what> — <why>` (`dati-test:`) is
  allowed only for data, fixtures, internal names or the organisation of the tests, never an assertion, a requirement,
  a file or a test name. The worker asks `spec-plan-reviewer-light`, in the foreground, with the exact plan row, the
  traceability row, the deviation and the diff recomputed by `plan-check.sh diff-test` (it sees new untracked test
  files). The phase is accepted only if a script confirms it: no file outside the scope, every test red on its own
  assertion, the judge found in the transcript with that input and `Deviation verdict: ACCEPT`, and `plan-check.sh
  deviazione` finds every requirement of the row still covered. Recorded in `log/<label>.deviazioni-test` and
  `log/deviazioni-accettate.txt`, and passed to the review. Anything else is a STOP as in 1.7.
- **Stubs in existing files.** In compiled languages a new symbol on an existing type made the whole package fail to
  compile, and the red was on the compiler, not on the test. `plan-check.sh accept` now also prints `stub <path>` for
  the existing production files of the plan, and test-red may add stubs there, **only additive**: checked on the diff
  (`git diff -w`), a removed line is allowed only as a list statement that grows inside its last brackets
  (`export { a }` → `export { a, b }`, `__all__`, `pub use`); `if x {` → `if x && y {` or a changed signature is
  «stub non additivo». A collection or import error that names a missing symbol (a per-language table, extendable
  with the new `moduli[].simbolo_mancante`) is `rosso_simbolo` and is resumable. `lint2` refuses a plan whose red on
  the base is a compilation error. Stubs in existing files are not absorbed by L2.
- **A STOP of test-red leaves a clean tree.** Before a final STOP (a technical end, and an `OK` that becomes a STOP
  because the State cannot be read at the end of the phase, included) and before each resume, the files written by
  the phase move to `<run-dir>/staging/` (`staging.origine=stop`) and the tree goes back to the start; the next
  test-red copies them back and still launches its sub-session.
- **Names of nested tests.** One rule, in the new `scripts/nomi_test.py`, for `rossi` and the counterproof: a Go
  subtest (`TestX/case`, the space written `_`), a pytest parameter (`test_x[a]`) or class (`TestX::test_a`), a Rust
  `mod::t`, a vitest `describe` are attributed to the test the plan names, with the texts joined in report order; a
  parent whose subtests are green is `verde`, a red unrelated subtest is still a conflict. A prefix with a space is not
  a parent. Per-module separators: the new optional `moduli[].separatori_test`.
- **F11 ignores negated lists.** The plan template makes every plan write «…, permissions, …: no implication», which
  counted as a security word and sent small plans to the full size. In each sentence the list right before `: no
  implication` / `: nessuna implicazione` no longer counts; only those two canonical forms, the rest of the line and
  every other sentence count as before, and a declared `permissions` surface is still `piena`. `autore.md` says when
  to declare it.
- **Counterproof.** A module at the repository root (`"radice": "."`) without `copia` now runs its counterproofs: the
  mirror sync excludes `.git`, the cycles folder, `.fic-*` at any depth and the `collega_nel_worktree` folders of every
  module, and takes the lock of every module under one total `FIC_LOCK_WAIT`. A module **with** `copia` at the root is
  still not supported (exit 64 with the remedy; `maat-doctor` and `maat-config.py valida` say so before the cycle).
  The mutation **keeps the mode** (and owner) of the file and a **symbolic link stays a link** (one pointing outside
  the module is `bloccato`; a changed mode or type after the restore is exit 5). The runs are registered before they
  exist, and the cleanup waits at most 5 s for the process groups and the children, so a TERM burst no longer leaves
  stray processes or a copy behind.
- **Agents in the foreground.** The guard denies `Agent`/`Task` with `run_in_background` in a sub-session (also with
  `--universal`); the stop hook refuses to close a phase while an asynchronous agent has not notified. In the plan
  phase, reviewers launched in the background used to close the session on a STOP «reviews not collected», and the
  driver ended the cycle on it. The prompts now ask for several calls in one message instead.
- **The static absence conflict.** `rossi` no longer counts, as a conflict with the existing suite, an absence
  assertion inside the body of an acceptance test of the plan itself (`ESCLUDI-ACCETTAZIONE`); the same assertion in
  any other test is still a conflict, and a dynamic title or an unreadable file keeps the conflict.
- **CI and test harness.** `tools/suite.sh`: a limit per suite (`MAAT_SUITE_TIMEOUT`, default 5400 s) and for the whole
  group (`MAAT_GRUPPO_TIMEOUT`, set below the job's limit; the suites not started are `NON ESEGUITA`), a `suite: avvio
  <name>` line before each suite, a `TIMEOUT <name> dopo <s> s` line with the tail of its log, and the `FAIL` lines of
  a failed suite in the output and in `riepilogo.txt`. CI: five groups on Linux and macOS (before, three), seven on
  Windows (before, five), re-balanced on measured times. `counterproof.test.sh`: a deadline per run with the case's
  line number, deterministic cases for the TERM burst, lock holders that say when they hold the lock, input files that
  no longer collide on a case-insensitive filesystem; `senza_wsl` (the PATH without `wsl` for the tests) is decided by
  bash and by Python together, before each case. New suites `nomi_test.test.sh`, `transcript.test.sh` and
  `driver-esiti.test.sh` (the 1.8.0 sections of `driver.test.sh`, split off: the whole file no longer fitted the
  per-suite limit of the Windows runner).

**Compatibility.** Nothing Maat reads changes incompatibly: `phase-result.schema.json` is the same (an accepted
deviation is a prefix of a string), and so are the words of `Next:`, `Finalize:`, `touched.txt`, `.gates` and the
output of `route`, `skeleton` and `taglia` (only the value of F11 changes on some lines). New files appear only in a
1.8 run dir (`log/*.ripresa`, `log/*.deviazioni-test`, `log/deviazioni-accettate.txt`, `staging.origine`). New
tokens: `rosso_simbolo`, `limite_dimostrato`, `sonda_smentita`, `Open decision:`, `Executed proof:`, `Deviation
verdict:`, `Requirements still covered:`, `test-data: `, the line `stub <path>`, and the commands `plan-check.sh
diff-test` and `deviazione`.

- **A run dir of 1.7** has no `.ripresa`, so no resume is counted; a STOP left by 1.7 stays a STOP at the next
  invocation (except a plan that stopped on `DRAFT`, which already gave `PLAN`; a plan that printed `OK` on `DRAFT`
  is a final STOP only in a 1.8 run dir, where its `Stop umano:` line exists). **Approved 1.7 plans** are accepted
  by `lint`; `lint2` refuses an «undefined» red on the base only on a plan still to be approved or reopened; the
  fingerprint of an approved plan does not change.
- **The fingerprint of the harness changes** (every script and prompt of the plugin is part of it): update the plugin
  **between cycles**, not during one; a cycle in progress stops with «harness changed» and the usual remedy.
- **`maat.json`:** new optional keys `ciclo.riprese`, `moduli[].simbolo_mancante` (a list of regexes) and
  `moduli[].separatori_test` (a list among `/`, `::`, `[`: any other value is refused). A file that uses them declares
  `"harness": ">=1.8"`: an older Maat refuses the keys, and `maat-config.py valida` enforces it, with the check S12
  for `ciclo` and S13 for `moduli[].simbolo_mancante` and `moduli[].separatori_test`.
- **The guard** has one new denial, only in sub-sessions (`FIC_PHASE`): `Agent`/`Task` in the background.
- A module with `radice_pacchetti` in a subfolder syncs the counterproof mirror exactly as before.

**Tests.** Each rule has its counterproof on a mutated copy of the plugin that must turn its test red:
`driver-esiti.test.sh` (classes, limits, progress, the second invocation, each open-decision type valid and forged),
`cycle-state.test.sh`, `plan-check.test.sh` (probes, stubs, additive check, F11, absence conflict, nested names),
`run-phase.test.sh` (through the real `valida`: accepted and refused deviations, stubs, parking), `counterproof.test.sh`
(root module, mode, link, cleanup), `guard.test.sh`, `stop-hook.test.sh`, `cycle-report.test.sh`,
`maat-config.test.sh`, `maat-doctor.test.sh`, `suite.test.sh`, and the new suites above.

## 1.7.0 — the size of the cycle, decided by a script

**Why 1.7.0 and not a patch:** the default behaviour changes. On a small plan a new cycle now takes a lighter flow by
itself, with no flag: one plan-review round instead of the fan-out and the S2 loop, one implement lane, one
code-review round. Measured on the benchmark v2 (frozen at 8 runs of 30): the plan phase was 58–73% of the cost of a
cycle, and the review was always approved in one round. The guarantees do not change: the red tests before the code,
the gates outside the sub-session, the counterproofs, an independent review and the signature of `finalize.sh`;
`IMPLEMENTED` needs the same evidence. No format Maat reads changes incompatibly, and a cycle started with 1.6 goes on
in the full flow. `--full` gives the flow of 1.6.

- **`plan-check.sh taglia <spec> [--diff <file>] [--override full|light]`.** One fact per line, the line `Fatti: F1=…`
  and last `Taglia: piccola | piena — <reasons>` (exit 0). `piccola` only if every fact is under its threshold: F1
  source files ≤ 3 (Touched files minus the tests of the test table), F2 new ≤ 1, F3 steps ≤ 6, F4 requirements ≤ 12
  (the maximum of the traceability ids and of the ids in the spec above the plan, which the plan phase cannot touch),
  F5 tests ≤ 10, F6 plan lines ≤ 250, F7 no critical surface declared or detected, F8 no `api-contract`, F9 no
  migration, F10 no destructive word, F11 no security word, F12 no deleted file and F13 at most 2 new public symbols
  (with `--diff`: Python, JS/TS, Go; another language is not measurable), F14 no `Size request: full`; with `--diff`
  also no path outside the plan. A fact that cannot be measured is `piena` (fail-closed). `shared-logic` and `import`
  alone do not make it `piena`. `route` and `skeleton` print as before.
- **The flow.** T1 in the plan phase (`plan-review-cycle`, after `route`): small → one round of
  `spec-plan-reviewer-light`, then `plan-check.sh e1` on its reply (a blocker, more than 2 majors or a partial reply →
  the full branch from Step 2; a human-decision request stays a stop), the verified majors applied without a second
  round. The metric line of the plan ends with `taglia=piccola|piena`. T2 in `driver.py run` on the approved plan: a
  plan approved small whose facts are above the thresholds is reopened in the full branch (E2, the plan phase with
  `--full` and `RIAPERTURA (driver):`). T3 after every implement/fix, on the diff of `touched.txt`: a file outside the
  plan or a fact above → full (E3). After every review: gates not green (E4) or `NEEDS_CHANGES` (E5) → full. A `FIX`
  with the small size and no escalation is a STOP: its budget is one round.
- **`<run-dir>/taglia.txt`**, new, append-only: one line per decision, from full it never goes back. Absent = full:
  a run dir of 1.6 goes on exactly as before (see below). The driver prints `driver: Taglia: …` and
  `driver: Escalation: piccola → piena — <cause> (after <label>)`; `cycle-report.py` prints `Size: …`; the final
  response of the orchestrator has a `Size:` line.
- **Overrides.** `--full`: always full. `--light` (it contains the `--light` of 1.6): small above the numeric
  thresholds (F1–F6, F13), never above the barriers (F7–F12, F14, a file outside the plan). Both together: usage error
  (exit 2) before any phase. The model has no flag: a `Size request: full — <reason>` line in the plan, and `lint`
  refuses any other value.
- **`maat.json`:** optional key `piano.taglia` (`automatica`, default `true`; `soglie`; `parole_sicurezza`, added to
  the built-in list). A file that uses it must declare `"harness": ">=1.7"` (new semantic check S11), so that an older
  Maat refuses it with a clear error. The defaults are written in the schema descriptions and in `plan-check.sh`, not
  as `default` keywords: the resolved configuration of an existing `maat.json` stays byte for byte the same.
- **`lint2`: a file declared new in a new folder.** A path `` `lib/x.js` (new) `` in a step, a test or a mutation
  passed only if `lib/` existed, and the plan phase cannot create it (a run of the benchmark stopped there). Now a
  path declared new needs only to be a valid relative path; a path not declared new still needs its first folder.
- **What the agent writes cannot keep the small size** (two independent reviews before the release). Only the driver
  writes `taglia.txt`: the guard denies it, `taglia.sha` and the phase logs and prompts (`log/`, `prompts/`) to every
  phase, case-insensitive on the normalised path; the driver keeps the sha256 it expects in its own memory, compared
  at every start of its loop and after every phase (a change by a phase, even with `taglia.sha` recomputed in Bash, a
  rewrite, or both files deleted is an escalation, `E0`); `taglia.sha` serves only the first check of a new
  invocation (weaker: it needs a deliberate rewrite of two files between invocations), and a run dir whose
  `driver.log` has the `Taglia: avvio` line is never treated as a cycle of 1.6. With `Percorso: leggero` (the light
  rounds of 1.6) the light round is the proof of the plan review only if the reply of its last
  `spec-plan-reviewer-light` call says `Decision: APPROVED`; any proof since the last T2 counts. A run dir with no size
  at the first check stays watched: a `taglia.txt` a phase creates later is `E0`. `driver.log` is denied to the phases
  too. Note for run dirs of a work-in-progress build of 1.7.0 (a `taglia.txt` without `taglia.sha`): their next
  run gives `E0` and the full size, fail-closed. A full size after the plan needs a proof that the full
  branch ran, read right after each plan phase from THAT label's log only, as JSON: at least 3 `tool_use` calls
  (Task/Agent) of `spec-plan-reviewer` (never `-light`; a text naming it does not count; a missing log is no proof),
  recorded as `P <label> · prova=sì|no`; T2 reads the last `P` line, never the metric line or the folder, and the
  reopening needs a `prova=sì` after it. Only a run dir with no `P` line at all (a plan approved outside the cycle) is
  exempt. Limit: a Bash append to the live log of a phase is not seen by the guard (as every Bash write it documents);
  the JSON parse and the three-call minimum make a forgery costlier, not impossible. T2 runs again when the plan gets a new metric line. `e1` reads the severity in any markdown form (`**Severity**: major` too), and a
  `NEEDS_CHANGES` with nothing counted is full. `taglia`: the out-of-plan check also reads `touched.txt` (paths with
  spaces), a diff header it cannot read is not measurable, a rename counts as the deletion of the old path; a file of
  the test table that does not follow the test convention counts as a source file (limit: a source module whose name
  looks like a test, `test_x.py`, is still subtracted); a source path not in the repo or
  `new file mode` is new even without `(new)`; a plan that `lint2` refuses, or with no backticked path in Touched
  files, is not measurable. A review counts as passed only with `APPROVED`. A cycle started with 1.6 gets
  `FIC_TAGLIA=off` and its flags unchanged: `taglia` answers «off» and the plan skill applies the 1.6 rule, identical.
- **Tests.** `plan-check.test.sh` (a section for the size: each fact at the threshold and above it, `e1`, `Size
  request:`, fail-closed, overrides, `piano.taglia`, the new folder), `driver.test.sh` §13 (T2/E2 and the reopening,
  E3, E4, E5, one way, append-only, one lane, `--full`/`--light`, a run dir of 1.6), `maat-config.test.sh` (S11),
  `guard.test.sh` (the scope of test-red in a folder that does not exist), `test-review-surface.sh` (the files of a
  new untracked folder one by one), `cycle-report.test.sh` (`Size:`): each rule with a counterproof on a mutated copy
  that must turn it red. The expected outputs of the public examples do not change (`next` and `valida` are the same).

## 1.6.1 — chains in a worktree, a build left in the copy, `(empty)` between backticks

A patch: fixes found on a real chain of nine rings and in the CI; no format Maat reads changes.

- **`ciclo-worktree.sh` takes a chain's rings with the mother.** `crea` copied only the given spec and its run dir;
  the rings of a mother spec (its `Figlie:`/`Children:` line) are gitignored, so the checkout did not bring them and
  the driver stopped in `WAIT` on the first ring. Now `crea` reads that line as `driver.py` does (outside the
  fences, above the plan) and copies every `spec-<ring>.md` and its `spec-<ring>.run/`, if any, from the mother's
  folder, with the mother's rules (on resume the worktree's copies win). A ring listed but missing there is a `STOP`
  before anything is created. `riporta` brings back the mother and every ring, each with its run dir; the check
  «changed in the main tree after the copy» is made for each file, all of them before any copy. `rimuovi` also stops
  on a ring not brought back, or on a live or unclosed phase in a ring's run dir; `stato` prints a line per ring.
- **`counterproof.sh` no longer stops on a build left in the mirror.** At step 2 (private copies) the nested
  `node_modules` were listed without the copy's exclusions, so one under `apps/admin/.output/server/` (from a build
  gate) was synced into a `.output` the copy does not have: `esito=BLOCKED (… non copiato)`, and an intermittent
  `NEEDS_VERIFICATION` on the final verification. The list now skips the folders the copy excludes, read from the
  same list (`FIC_MIRROR_EXCL` plus the module's `collega_nel_worktree`) with the rsync rules of `fic__escludi`.
- **`plan-check.sh lint2`: `(vuoto)`/`(empty)` between backticks is a `VIOLAZIONE`.** The form to delete a line is
  `` `search` → (vuoto) ``; written `` `search` → `(vuoto)` `` the mutation inserted the literal text `(vuoto)` in
  the source (a red of collection, a `FAIL` of the final verification). Now `lint2` says so before the reviewers
  see the plan: «(vuoto) va scritto senza backtick: fra backtick è il testo letterale da inserire».
- **`maat-doctor` reads `CLAUDE_CONFIG_DIR`.** The user settings and `known_marketplaces.json` come from
  `CLAUDE_CONFIG_DIR` when it is set, as Claude Code reads them, not always from `~/.claude` (a false `WARNING` on a
  dedicated configuration, and a real one missed).
- **Tests.** `counterproof.test.sh` case 11b waits up to 15 s for the killed runs to go away instead of one second
  (a red of the CI on a loaded Linux runner), and its cleanup no longer makes the later cases fail; new cases, each
  with its counterproof: the chain in `ciclo-worktree.test.sh`, the build in the mirror in `counterproof.test.sh`,
  `(vuoto)` between backticks in `plan-check.test.sh`, `CLAUDE_CONFIG_DIR` in `maat-doctor.test.sh`.

## 1.6.0 — one engine, proven on expected outputs; CI on Linux, Windows and macOS

**Why 1.6.0 and not a patch:** with an intact plugin and `FIC_DRIVER` not set, a cycle does and prints the same as
1.5.1, as in a patch, except the fixes of block Z (below): `plan-check.sh lint2` refuses two kinds of plans (a red
that holds only with a signature stub in an existing file; a Python test id `file.py::Class.method`) and gives an
`AVVISO` for a module with `report` none, the `BLOCKED` reason of test-red for that module is longer (it says the
remedy), `maat-doctor` gives a `WARNING` (`ATTENZIONE` in Italian) for it, and the «harness changed» remedy ends with
a note for Windows. But documented interfaces are removed (`FIC_DRIVER=0`, `driver.py equiv` and `certificato`,
`driver.equiv`, `run-phase.sh --valida`, `tools/certifica.sh`); the proof behind the driver changes nature, from the
certificate to expected outputs, which is the reason 1.5.0 was a minor too; and a new platform (macOS) is a new
feature. Not 2.0.0: no format Maat reads (specs, plans, run dirs, `maat.json`) changes, and the removal was announced
in 1.5.1 (its roadmap: 1.5.2 removes the bash code, 1.5.3 the multi-platform CI; both are this release).

- **The bash engine is gone.** `driver.py` is the only engine of `next` and `valida`. `cycle-state.sh` is a wrapper
  of `driver.py next` (Python present and at least 3.10, then the driver; a STOP when the driver fails), with the
  same `State`/`Next` contract; its header still documents the table, implemented by `driver.py` `_cycle_state`.
  `run-phase.sh` validates the outcome only with `driver.py valida`: the internal validator (`VALIDA_PY`) and
  `run-phase.sh --valida` are gone. **`FIC_DRIVER`** set to any value that is not empty no longer changes anything:
  `driver.py run` prints one `AVVISO: FIC_DRIVER=<value> no longer has any effect …` per invocation (also in
  `driver.log`), the wrappers say nothing. The remedies of the two STOPs of a failed driver (`driver.py next failed`,
  `driver.py valida failed`) now say that there is no other engine since 1.6.0, instead of `FIC_DRIVER=0`. In
  `driver.py run`, `FIC_CYCLE_STATE` (a hook of the tests, like `FIC_RUN_PHASE`) now replaces the internal `next`
  whenever it is set.
- **The certificate is gone; the proof is expected outputs.** `tools/esempi-equiv/attese/` holds, for every spec of
  the public examples, the whole output of `cycle-state.sh` in `it` and `en`, and for every counted jsonl the whole
  output of `driver.py valida` with both validators in both languages (six files), plus `STORIA`, one line per
  writing with its reason. They were written once with the plugin of `v1.5.1` and checked against its bash table
  (`FIC_DRIVER=0`) and its internal validator (`run-phase.sh --valida`): no difference. So they are the outputs of
  the bash table of 1.5.1, except the lines rewritten since, listed in `attese/STORIA`. `tools/esempi-equiv/attese.sh`
  compares the driver with them (or rewrites them: `--scrivi --motivo "<reason>"`, refused without both validators
  or with a `jsonschema` other than the CI's); the normalizations are a closed list (the roots of the mini-repo and of
  the plugin in their Windows and macOS forms, the current harness fingerprint), each with a counterproof that a real
  difference in the same line stays red. `tools/esempi-equiv.test.sh` runs the comparison; with
  `MAAT_ATTESE_RICHIESTE=1`, set by the CI at **every** push (stricter than `MAAT_CERT_RICHIESTO`, which was on only
  for `main`, tags and pull requests to `main`), a validator `SALTATO` is red, and so is a file of `attese/` changed
  without a new line in `STORIA`. A change of `driver.py` or of the catalog that does not change an output no longer
  needs a rewrite from Linux; one that does shows its diff in the pull request.
- **Removed:** `driver.py equiv` and `certificato`, `plugins/maat/scripts/driver.equiv`, `tools/certifica.sh`,
  `FIC_DRIVER_CERT`, `MAAT_CERT_RICHIESTO`, `run-phase.sh --valida`, `plugins/maat/scripts/rollback.test.sh` (the
  switch to bash in the middle of a cycle is gone with bash), section 9 of `driver.test.sh` (the driver against the
  bash table on every case of `cycle-state.test.sh`) and `DRIVER_TEST_RAPIDO` (the suite takes about 1–1.5 minutes on
  Linux). `driver.py equiv --impronta` is now **`driver.py impronta <folder|spec.md>…`**.
- **Oracle:** `tools/oracolo.sh --motore bash|predefinito` now chooses the engine of the **old** side only; the new
  side always decides with its default engine. The line at the top is `oracolo: lato <side> · motore <m>`, with the
  verdict of the certificate only for a side that still has one. `tools/suite-parallelo.sh` does not start while
  `attese.sh --scrivi` is running (it was `tools/certifica.sh`).
- **CI on three platforms, at every push and pull request** (and by hand, `workflow_dispatch`). Linux and macOS run
  the three groups of `tools/suite-gruppi.list`, Windows the five of the new `tools/suite-gruppi-windows.list`, all
  jobs at the same time; the final jobs `linux`, `macos`, `windows` succeed only if all the groups of their platform
  do, and `ci` only if all three do: `ci` is the required check. On a branch a new push stops the run still going;
  on `main` and on tags every commit has its own run, never cancelled. Windows runs in Git Bash with `FIC_PYTHON` = the Python 3.10 of `setup-python`,
  complete at every push (5 jobs of about 16–22 minutes; the rule: complete if it fits in at most 8 jobs of at most
  45 minutes). Left out on Windows, written with their reason in its groups file: `test-fast`, `counterproof`,
  `vitest-classify`, `comandi-equivalenza` (they need `rsync` and `flock`, which on Windows run in WSL, and the runner
  has no WSL: they run locally from WSL before each release) and `tools/oracolo.test.sh` (its logic does not depend
  on the platform: it runs on Linux and macOS). macOS runs with bash and the GNU tools of Homebrew first in `PATH`
  (`awk` = gawk) and is blocking. The longest job: Linux about 12 minutes, macOS about 16, Windows about 22.
  `tools/suite.sh --gruppi <file>` reads another groups file, with lines `- <entry> <reason>` (left out, printed as
  `ESCLUSA` in the summary) and `<group> VAR=value <entry>`.
- **`counterproof.sh` on macOS:** without `/proc/meminfo` the free memory that limits the parallel copies comes from
  `vm_stat` (free, inactive and speculative pages); on Linux and Windows nothing changes. The suites run on macOS too:
  the fake commands of the tests call the `rsync`, `cp` and `mv` found in `PATH`, and the cases that need what a
  machine lacks (step 2 in parallel with fewer than 4 CPUs; a git that does not follow junctions) are `SALTATO` with
  the reason.
- **`maat-doctor`:** the Python line uses the threshold of `python.sh` (`fic_py_min_ok`), so 3.10 is written in two
  places instead of three; `FIC_DRIVER` set and not empty gives a `WARNING` («no longer has any effect … for the bash
  engine reinstall Maat 1.5.1»); on macOS only, GNU `sed`, `grep` and `stat`, `sha256sum`, `timeout` and `flock` are
  checked, and a missing one (or a BSD one) is `MISSING` with the `brew install` command (on Linux and Windows no
  line about them).
- **Fixed — found by the real cycles before the release (block Z).**
  - A format-2 plan whose test calls an *existing* function with a parameter it does not have yet (or with more
    positional arguments) is now stopped by `plan-check.sh lint2`, with the red to write: on the base that test fails
    with the `TypeError` of the call, because the test-red phase writes stubs only in the files the plan declares
    new. The plan reviewers treat it as major.
  - A Python test id in the unittest form `file.py::Class.method` is refused in the plan, with the form that matches
    the report (`file.py::Class::method`).
  - A module with tests and `report` none: `maat-doctor` gives a `WARNING` with the remedy, `/maat:setup` proposes
    `pytest --junitxml {report}` (it also runs unittest tests), `lint2` warns once per module, and the `BLOCKED`
    reason of test-red says the remedy.
  - The position of a red is also read from a Python traceback in the JUnit report (runners other than pytest).
  - The «harness changed» remedy ends with «(on Windows: in Git Bash)»: there the command mixes `C:/…` and `/tmp/…`
    paths. The note is printed on every platform, so the output of `next` does not depend on the OS; in the STOP of
    `run-phase.sh` it is a shell comment (`# (on Windows: in Git Bash)`), so the command still runs when pasted.
- **Proof of compatibility:** the expected outputs written from `v1.5.1` and anchored to its bash table and its
  internal validator (six files out of six equal, both validators, `it` and `en`); the driver of 1.6.0 gives them
  with no difference, and the fingerprint of the examples is unchanged (`6b484b23826a`). The oracle `v1.5.1` (bash
  table, `--motore bash`) against 1.6.0 gives the same result for all 65 specs, in `it` and in `en`, and the same with
  `--motore predefinito`. Real cycles with 1.5.1 before the work found the defects of block Z (fixed above). TODO
  blocco H: the CI green on the three platforms on the final commit, the final real cycle through the fixes of block
  Z, and the way back 1.6.0 → 1.5.1 on a run dir created by 1.6.0.
- **Upgrading:** as with every release, a cycle in progress stops with «harness changed». Remedy:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp` (on Windows in Git Bash), then run the
  cycle again. Who had `FIC_DRIVER=0` set now gets the driver, with an `AVVISO` at each `driver.py run` and a
  `WARNING` from `maat-doctor`.
- **Going back to 1.5.1** (README, «Going back to 1.5.1»): `claude plugin marketplace add
  https://github.com/Diegoiorio/maat.git#v1.5.1 --scope project`, then `claude plugin update maat@maat --scope
  project` (it accepts a lower version: proven from 1.5.1 to 1.5.0 and back), then restart Claude Code; a cycle in
  progress stops with «harness changed», with the same remedy. With 1.5.1 the bash engine is back with `FIC_DRIVER=0`.

## 1.5.1 — the Python driver always decides; bash only on request

**Why a patch:** with an intact plugin a cycle does and prints the same as 1.5.0: the certificate was VALIDO, so the
driver already decided. What changes is what happens when something is wrong.

- **The driver decides** `next` and `valida`, always. The bash table of `cycle-state.sh` and the internal validator
  of `run-phase.sh` decide only with `FIC_DRIVER=0`:

  | `FIC_DRIVER` | 1.5.0 | 1.5.1 |
  |---|---|---|
  | unset or empty | certificate VALIDO → Python, otherwise bash | Python |
  | `1` | Python | Python (the same as the default) |
  | `0` | bash | bash |
  | any other value | the certificate decides | Python, with a line `AVVISO: FIC_DRIVER=<value> …` |

  The choice is the same in the three places (`cycle-state.sh`, `run-phase.sh` for `valida`, `driver.py run`) and it
  is inherited: in one invocation one engine decides. With `FIC_DRIVER=0`, `driver.log` says `motore bash` at the
  first entry into each spec.
- **No silent fallback.** A driver that fails, no Python, or a Python older than 3.10 now give a `STOP` with the
  reason and the remedy, instead of the bash code with a warning. The Python check holds with either engine, also
  with `FIC_DRIVER=0` (the bash table needs Python too); its remedy is `FIC_PYTHON=<python 3.10 or newer>`. The remedy
  of a failed driver is `FIC_DRIVER=0`. A failed `valida` leaves no `result.json` behind. Inside `run-phase.sh` the
  four readers of `cycle-state.sh` see such a `STOP` (it is the only output without a `State:` line): a phase not
  launched (exit 7, at the start and at the review of a ring) or a `STOP` outcome (at the end of a phase and of the
  `chiusura`), never an `OK` outcome with an empty `state=`.
- **The certificate no longer switches anything at runtime.** `driver.equiv` is the proof, at each release, that the
  fallback is equivalent to the driver. The strict check in CI does not change (VALIDO on `main`, on tags and on pull
  requests to `main`). `driver.py certificato` still shows its status. Its header still says that the wrappers call
  the driver only with valid hashes: that was the 1.5.0 behaviour, and the header is a frozen line, rewritten in 1.5.2.
- **Going back to bash in the middle of a cycle, and forth again, needs no confirmation:** `FIC_DRIVER` is not part
  of the harness fingerprint. `plugins/maat/scripts/rollback.test.sh` proves it with the real `run-phase.sh`: a cycle
  started with one engine and resumed with the other, after each phase that writes to disk, continues with the same
  run dirs, the same `harness.fp`, the same `Next` and the same end, in both directions (17 resumes, plus five
  counterproofs). **Limit:** it covers a format-1 cycle (plan, implement, review, fix) and a STOP with its recovery,
  in Italian. The rollback is not proven on a chain (mother and rings) nor on a format-2 cycle with lanes, nor in
  English: there the equivalence of the two engines rests on `driver.equiv` and on the old-against-new oracle.
- **Oracle:** `tools/oracolo.sh --motore bash|predefinito` (default `bash`, the 1.5.0 behaviour: `FIC_DRIVER=0` on
  both sides, it proves the bash table did not change). `predefinito` unsets `FIC_DRIVER`, so each side decides with
  its default engine: it proves the real decider did not change. At the top one line per side shows the verdict of
  its certificate (informative, it never changes the exit code).
- **Faster proofs.** The CI runs the suites in three jobs at the same time, one per group of `tools/suite-gruppi.list`
  (`tools/suite.sh --gruppo <k>/<n>`); the check «linux» is green only when all three are, and each job has a limit
  of 30 minutes instead of 45 for the single job. On a Linux machine, `tools/suite-parallelo.sh` runs the same groups
  on three clones at once and runs a suite red in parallel again alone before calling it red; it does not start while
  `tools/certifica.sh` or a Maat cycle on Windows is running; it is not yet accepted on the real suites (the
  comparison with the run one at a time on the same machine is still to be done), so it is not for a release yet.
  `tools/giro-completo.sh` gains `--linux-parallelo` and
  `--windows-breve`: the short proof on Windows, `tools/prova-breve-windows.list`, about 50 minutes in Git Bash
  instead of the whole Windows part.
- **Proof of compatibility:** the certificate is rewritten (the hashes of `driver.py`, `cycle-state.sh`,
  `run-phase.sh` and `messages.tsv` changed; same examples, same fingerprint `6b484b23826a`): VALIDO in `it` and `en`
  with both validators. The oracle 1.5.0 against 1.5.1 gives the same result for all 65 specs of the examples, in `it`
  and in `en`, with both engines (`--motore bash` and `--motore predefinito`). `rollback.test.sh` is green on Linux
  (17 resumes); the full run is the CI in three groups on Linux, plus the short proof on Windows.
- **Upgrading:** as with every release, a cycle in progress stops with «harness changed». Remedy:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp`, then run the cycle again; from then
  on the driver decides. Who set `FIC_DRIVER=0` keeps bash. Who had modified the plugin by hand (certificate SCADUTO)
  now gets the driver; before, bash in silence. Any other value of `FIC_DRIVER` now prints an `AVVISO`.
  `FIC_DRIVER_CERT` no longer affects the wrappers nor `run` (it stays for `certificato`, `equiv` and
  `tools/certifica.sh`). A Python 3.8 or 3.9, outside what is supported, now stops the cycle.
- **Roadmap:** 1.5.2 removes the bash code (after a period without regressions and one real minimal cycle on
  Windows); 1.5.3 multi-platform CI, with the Windows proof that today runs by hand.

## 1.5.0 — the driver certified on public examples, reproducible

**Why 1.5.0 and not a patch:** the proof behind the driver certificate changes nature. Until 1.4.0 it was made on 15
closed cycles of a private project, which nobody else could run again. Now it is made on public examples in this repo,
anyone can repeat it in a few minutes, and the CI repeats it at every push. The format of the certificate changes
(its `corpus` line says on which examples and with which validators), and `driver.py equiv` prints new lines. What a
cycle does and prints does not change, with one exception: `MAAT_LINGUA` set by hand now reaches WSL (below).

- **Public examples:** `tools/esempi-equiv/`, seven small git repositories built from models by
  `tools/esempi-equiv/costruisci.sh`: 65 specs and 49 jsonl, in the Italian 1.2.x and the English 1.3+ formats,
  single cycles and chains. Two closed lists say what they cover: `righe.list`, every row of the resume table of
  `cycle-state.sh` (49 labels), and `rami-valida.list`, every branch of the outcome validator and every phase (28
  labels). `tools/esempi-equiv.test.sh` fails if a label has no case, if a spec changes its word of `Next`, if a
  counted jsonl is empty, or if no jsonl labelled with a branch really goes through it (`run-phase.sh --valida`
  against the expectation written in `rami-valida.list`). The builder is deterministic (no git configuration of the machine, fixed identity, dates,
  permissions and line endings). The test checks it on the same machine, in two folders and at two different seconds:
  on Linux two builds of the whole corpus give the same fingerprint; on Windows (a whole build costs ~15 min) the
  check is reduced to the one mini-repo whose files carry the sha of the base commit, built again against its
  fingerprint in the first build. Across platforms it was compared by hand for this release: a whole build in Git
  Bash on Windows and one on Linux give the same fingerprint (`6b484b23826a`).
- **The certificate in one command:** `bash tools/certifica.sh` builds the examples and proves the driver on them;
  `--scrivi` also writes `plugins/maat/scripts/driver.equiv`, from Linux only. The `corpus` line gains, at its end,
  ` · impronta <12 hex> · validatori minimo,jsonschema`: the fingerprint of the examples and the validators proven
  (the part before is that of 1.4.0).
- **Two validators:** the outcome validator uses `jsonschema` when the interpreter has it, a minimal one otherwise.
  Both are now proven, in CI too (a venv with `jsonschema==4.23.0`). Writing the certificate needs both interpreters;
  preparing them is a one-time installation, described in `docs/TESTING-harness.md`.
- **Strict check in CI:** on pushes to `main`, on tags and on pull requests to `main`, the certificate must be VALIDO
  and carry the fingerprint of the examples. A pull request to `main` that touches a certified file (`driver.py`,
  `cycle-state.sh`, `run-phase.sh`, `messages.tsv`, `maat-msg.sh`, `maat_msg.py`) or changes the examples is red
  until it also commits the certificate rewritten with `tools/certifica.sh --scrivi`. Other branches: no strict check.
- **Warnings of `equiv`:** for each spec whose `Next` is not `DONE`, a line `equiv: AVVISO — …` says what the proof on
  it covers (the row that decides that word; only the fingerprint branch, when its `harness.fp` is not `UGUALE`).
  Each pass ends with `equiv: aperte=<n> · impronta-non-uguale=<k>`, after the summary line, which does not change.
  The warnings do not block `--certifica`. `driver.py equiv --impronta <folders>` prints only the fingerprint.
- **`MAAT_LINGUA` reaches WSL:** `run-phase.sh` adds it to `WSLENV`, so a value set by hand also reaches the commands
  that the phase session and each lane run in `wsl`. Before, inside WSL the `lingua` of `.claude/maat.json` was read
  again; it mattered only when the two differed.
- **The old-against-new oracle is in the repo:** `bash tools/oracolo.sh <old> <new> <project>…` compares two
  versions of the plugin (folders or git refs) on the same projects, in `it` and in `en`, without writing them;
  `tools/oracolo.test.sh` runs it on the examples.
- **`comandi-equivalenza.test.sh` runs again.** It compares the commands of the gates with a reference harness of the
  private history, and since 1.1.0 it was skipped everywhere that history was missing. The reference side is now
  frozen in `plugins/maat/tests/comandi-equivalenza/riferimento.txt`, with no value of the machine in it: the test
  runs in WSL and on Linux, in CI included.
- **More checks in the suites:** section 10 of `messages.test.sh` runs `lingua-converti.py copertura` and `check` on
  the conversion tables (not skipped in CI); section 9 of `driver.test.sh` compares driver and bash in both languages
  at every call, and a comparison where a side prints no `Next:` line fails.
- **Guard of the full run:** `tools/giro-completo.sh` and `tools/suite.sh` mark `PLUGIN CAMBIATO` when a file of the
  plugin changes during the run, and `giro-completo.sh` warns when the Linux clone and the worktree are not the same
  tree. `tools/suite.list` accepts the tests of the repo (`tools/<name>.test.sh`).
- **Times:** on Linux the proof on the examples takes about 2 minutes. In Git Bash on Windows it is slow
  (`tools/esempi-equiv.test.sh` from about 1 to 1 h 45 min, the oracle on the examples about 70 min): the examples
  are kept whole, the certificate is written from Linux, and in the Windows part of the full run the oracle runs in
  WSL. `tools/esempi-equiv.test.sh` stays in Git Bash there: it is the proof for Windows. In Git Bash
  `tools/giro-completo.sh` now gives each suite up to 5 hours instead of 90 minutes (`driver.test.sh` took about
  4 hours there for this release).
- **Proof of compatibility:** the certificate on the public examples is VALIDO in `it` and `en` with both
  validators (65 specs, 49 jsonl, no difference; minimal validator 155 s, `jsonschema` 175 s on Linux). The oracle
  1.4.0 against 1.5.0 gives the same `Next` for all 65 specs of the examples, in `it` and in `en`. On the private
  corpus of 1.4.0, proven once more for this release: the oracle gives 15 specs equal out of 15 in both languages,
  and `driver.py equiv` finds no difference (15 specs, 83 jsonl), but its new warnings say that all 15 cycles are
  open and 11 have a `harness.fp` that is not `UGUALE`: on those the two sides stop on the same branch, so that
  corpus proves less than it seemed. The public examples are now the proof that counts.
- **Upgrading:** as with every release, a cycle in progress stops with «harness changed». Remedy:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp`, then run the cycle again.

## 1.4.0 — runtime messages in English, `"lingua": "it"` keeps them Italian

**Why 1.4.0 and not a patch:** the output changes for whoever has no `lingua` in `.claude/maat.json`. The messages
that the scripts print for a person are now **English by default**: the text after `STOP — `, the explanation after
`VIOLAZIONE` and `AVVISO`, usage errors, remedies, progress lines, the reports of `maat-doctor`, `cycle-report` and
`phase-usage`. **Remedy, to keep Italian:** add `"lingua": "it"` to `.claude/maat.json`; the output is then byte for
byte the one of 1.3.0. No behaviour changes: only the text.

- **The language:** `MAAT_LINGUA` (`it` or `en`, for one command or a test run) wins over `"lingua"` of
  `.claude/maat.json`, which wins over the default `en`. `guard.py` follows the same order. This is what the 1.3.0
  entry announced for «1.3.1»: it happens here, in 1.4.0.
- **One catalog:** `scripts/lib/messages.tsv` (`key<TAB>en<TAB>it`), read by `lib/maat-msg.sh` (bash) and
  `maat_msg.py` (Python) with the same bytes. A missing key or catalog prints the key between `‹ ›` and one warning on
  stderr; the exit code does not change.
- **Frozen on purpose** (the same in every language, listed with their reason in
  `scripts/lib/protocol-strings.list`): a protocol prefix stays, the human text after it follows the language.

| what | examples |
|---|---|
| the whole stdout of `plan-check.sh basis` (it enters `State`) and of `contract` (its keys are read by the skills) | `Catena: anello k/n di …`, `Recorded: assente`, `Superfici a rischio:`, `Pavimento:` |
| chain state, closing line, lines of `cycle-state.sh` read by other scripts | `assente;` `chiuso;` `aperto;`, `Chiusura: IMPLEMENTED — `, `Base anello:`, `STOP — catena`, the step word `CHIUSURA` of `Next:` |
| harness fingerprint and lock tokens | `UGUALE` `CAMBIATO` `ILLEGGIBILE` `NON-CALCOLABILE`; `--lock-status`: `libero` `occupato` `dentro il ciclo` `sconosciuto` |
| `key: esito=` lines, block lines, plan fingerprint, markers inside the prompts | `rossi: esito=`, `posteriori: esito=`, `blocco <id>: scrive=… · dopo=…`, `Impronta piano:`, `EVIDENZE DEI GATE`, `DEVIAZIONI DIFENSIVE` |
| values read by another script | `(assente)`, `(nessuno)`, `nessuna`, `(vuoto)`; the prefixes `finalize non eseguito (` / `finalize fallito (`, `modo=`, `scartato: ` |
| driver certificate output | `UGUALE` / `DIVERSO`, `certificato: VALIDO\|ASSENTE\|SCADUTO` |
| identifiers | keys and values of `.claude/maat.json`, run dir file names, sub-commands, the phase name `chiusura` |

- **Keywords that stay Italian:** `VIOLAZIONE`, `AVVISO`, `ERRORE DURO`, `Percorso:`, `Scheletro:`, `S2:` are read by
  the skills and the tests, so they do not change; the explanation after them follows the language. Moving them to
  English, with both forms read, is a separate change.
- **Read in both languages:** where one script reads the message of another, the reader accepts the Italian and the
  English form («python non trovato» / «python not found», «non coperto» / «not covered»). `maat-doctor` prints
  `OK` · `WARNING` · `MISSING` in English, `OK` · `ATTENZIONE` · `MANCA` in Italian. The `STOP — ` classes of
  `cycle-report` recognise the English texts too; on the Italian texts they give the same class as in 1.3.0.
- **Lines written into the spec** (`Verification:`, `Finalize:`, the requirement evidence) follow the language; their
  prefixes stay, and every reader reads lines written in either language.
- **Unchanged:** the header and the values of `metrics.csv`, the keys and values of the JSON of `cycle-report`, the
  keys of the phase result JSON and of `.claude/maat.json`.
- **Prompts:** where a prompt quotes a message that now follows the language, it quotes both forms. The agents write
  their free text (after `STOP — `, in the reports) in the language of `lingua`, like the `▶ ` lines; the report
  keywords stay those of 1.3.0.
- **The language is part of the harness fingerprint** (the resolved one: `MAAT_LINGUA`, otherwise `lingua`).
  Changing `lingua`, or running with another `MAAT_LINGUA`, in the middle of a cycle stops it with «harness
  changed», like any change of the harness. The key of the gate evidence contains the translated reasons, so after a
  change of language some gates run again.
- **Tests:** every suite runs with `MAAT_LINGUA=it` and keeps its Italian assertions; English cases are added next
  to them. `scripts/messages.test.sh` checks the catalog and the anti-leak rule: no literal that its scanner recognises
  as Italian in a plugin script outside the catalog and `protocol-strings.list` (in the repo only: installed in the
  cache, that part is skipped). `tools/lingua-inventario.py` measures what is left
  (`docs/TESTING-harness.md`, «The two languages»).
- **Driver certificate:** it also covers `messages.tsv`, `lib/maat-msg.sh` and `maat_msg.py`, and `driver.py equiv`
  runs the proof in both languages.
- **Proof of compatibility:** on the 15 closed cycles of the driver certificate (all Italian), the 1.3.0 code and
  the 1.4.0 code with `MAAT_LINGUA=it` give the **whole** `cycle-state.sh` output and the output of `plan-check.sh
  basis` and `contract` identical, cycle by cycle; with `MAAT_LINGUA=en` the `State`, the last code phase, the step
  of `Next`, `basis` and `contract` are identical (each side run from its own plugin tree, with the harness
  fingerprint of the run dirs regenerated for that tree and language). The driver certificate is regenerated in both
  languages: `spec=15 diverse=0 · jsonl=83 diversi=0` in each.
- **Roadmap:** what was planned as 1.4.x moves to 1.5.x: multi-platform CI is now 1.5.3, and the benchmark comes
  after it.
- **Upgrading:** as with every release, a cycle in progress stops with «harness changed». Remedy:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp`, then run the cycle again. Set
  `"lingua"` **before** recording the fingerprint, or the next change of language stops the cycle again.

## 1.3.0 — formats in English, Italian still read

The formats that people and agents write and Maat reads are now written in English. Every reader accepts **both**
forms, so specs, approved plans and run dirs made with earlier versions keep working without changes.

| Italian (still read) | English (written from now on) |
|---|---|
| `## Piano di implementazione` · `## Review implementazione` · `### Changelog revisione piano` | `## Implementation plan` · `## Implementation review` · `### Plan review changelog` |
| `### Piano di test` · `Tracciabilità requisiti` · `File toccati` · `Passi` · `Decisioni` · `Stringhe e data-test` | `### Test plan` · `Requirement traceability` · `Touched files` · `Steps` · `Decisions` · `Strings and data-test` |
| `#### Blocco` · `scrive:` · `dopo:`, table headers and cells (`asserzione`, `rosso se:`, `(nuovo)`, `verificato`…) | `#### Block` · `writes:` · `after:`, `assertion`, `red if:`, `(new)`, `verified`… |
| `Superfici a rischio:` (`permessi dati contratto-api …` / `nessuna`), `[pavimento: …]`, `⚠️ Rischio aperto` | `Risk surfaces:` (`permissions data api-contract …` / `none`), `[floor: …]`, `⚠️ Open risk` |
| `Figlie:` · `Dipende da:` · `Interfaccia per:` · `Taglio: rifiutato` | `Children:` · `Depends on:` · `Interface for:` · `Split: rejected` |
| `Requisiti funzionali` / `Criteri di accettazione`, ids `RF1` / `CA1` | `Functional requirements` / `Acceptance criteria`, ids `FR1` / `AC1` |
| `ESITO FASE <fase>: OK\|STOP — …` · `Esito driver:` (`OCCUPATO`, `IN CORSO`) | `PHASE RESULT <phase>: OK\|STOP — …` · `Driver result:` (`BUSY`, `RUNNING`) |
| agent report lines (`Esito:`, `Deviazione dal piano:`, `Bloccato su:`…), `difensiva: `, `(provvisorio: …)`, `nessuno` | `Result:`, `Plan deviation:`, `Blocked on:`…, `defensive: `, `(provisional: …)`, `none` |

- **Existing sections keep their heading**: the prompts write English only for sections they create. The same
  section in both languages is an error (plan-check violation; a spec with both review headings stops the cycle).
- A child spec uses the id family of its parent; `RF1` and `FR1` are different ids.
- **Don't translate an approved plan**: the headings are part of its fingerprint, the approval would expire.
- **Unchanged on purpose:** the lines that scripts pass to each other, the run dir file names, the keys of the phase
  result JSON and of `.claude/maat.json`, the `metrics.csv` header. The text after `STOP — ` and the other runtime
  messages are still Italian, so a line can be mixed (`PHASE RESULT implement: STOP — …` in Italian): they become
  English in 1.3.1.
- **Proof of compatibility:** the Italian test fixtures all stay; English twins give the same results. On the 15
  closed cycles used for the driver certificate (all in the Italian format) the 1.2.1 code and the 1.3.0 code give
  the same `State`, `Next` and plan checks, cycle by cycle (each side run from its own plugin tree, with the harness
  fingerprint of the run dirs regenerated for that tree) (`MAAT_ORACOLO_121=1` runs the same comparison on the
  plan-check fixtures). The driver certificate is regenerated.
- **Upgrading:** as with every release, a cycle in progress stops with «harness changed». Remedy:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp`, then run the cycle again.

## 1.2.1 — cost summary, Linux CI, what is proven

- **Cost summary at the end of every full cycle.** `phase-usage.py --summary <run dir>` prints total cost
  (API-equivalent), minutes, phases and 5h quota, then one row per phase; the final response of
  `/maat:full-implementation-cycle` carries it as printed, instead of figures copied by hand. The two lanes of a split
  implementation count as one phase (minutes = the longer lane); a review relaunched in the same log counts both
  sessions; a phase still running makes the total «at least»; a reset of the 5h window is stated. The output without
  `--summary` and the `--json` output do not change. Test: `scripts/phase-usage.test.sh`, with counterproofs.
- **Linux CI** on GitHub Actions (`.github/workflows/ci.yml`): every suite at every push and pull request, with
  Python 3.10. The suites are listed once, in `tools/suite.list`, read by the new `tools/suite.sh` (CI) and by
  `tools/giro-completo.sh`; `tools/suite.sh` refuses a list that misses a suite. `bash-node.test.sh` no longer
  drops from `PATH` the whole directory that holds `shellcheck` (on the CI runner, `/usr/bin`): it replaces it with a
  copy without `shellcheck`.
- **README:** «Verified AI development for Claude Code»; new sections «When to use Maat» and «What is proven and what
  is not», each claim with the file that supports it; CI badge. The same line opens the plugin and marketplace
  descriptions (the marketplace one was still in Italian).
- **Benchmark protocol** (`docs/BENCHMARK-PROTOCOL.md`), fixed before any run: does Maat complete a change on its own,
  and is the result better than Claude Code alone, measured first of all by the defects its own report does not
  disclose. Not run yet.
- `driver.py`, `cycle-state.sh` and `run-phase.sh` are unchanged: the driver certificate stays valid.

## 1.2.0 — English, explained permission requests, chain rings no longer stale

- **English everywhere except the formats:** documentation (README, flows guide, testing guide), code comments,
  agent and skill prompts, schema descriptions and help texts are now in English. Not yet translated, on purpose:
  runtime messages and the formats Maat reads (spec and plan headings, `.claude/maat.json` keys). They change in
  1.3.0, which will keep accepting the Italian forms.
- **English is the default language.** `lingua` in `.claude/maat.json` now defaults to `en` (was `it`), for the
  guard's reasons and for the explanations below. Set `"lingua": "it"` to keep Italian; `/maat:setup` writes `en`.
  Progress lines of a cycle follow the same setting; new specs are written in the language of the request
  (default English), with the parsed headings still in Italian.
- **Every permission request is explained.** A new `SessionStart` hook (`scripts/session-start.sh`) loads the
  command-description rule (`docs/descrizione-comandi.md`, now in English) into every session of the project, in
  the configured language: Claude writes, under each Bash or PowerShell command it asks to run, one sentence on what
  it does and where, the main commands, and a warning when the action cannot be undone or leaves the machine.
  Before, the rule applied only inside the Maat flows. Test: `scripts/session-start.test.sh`.
- **Fix: rings k>1 of a chain no longer stay STALE.** Reviewers write the files of previous rings in `Excluded:`
  with a note (`<path> — stessa catena, anello precedente (<spec>)`); the note made the path match no file, so those
  files counted as new surface, the ring stayed STALE and the driver stopped on its anti-loop even with an
  APPROVED review. `cycle-state.sh` and `review-surface.sh` (`read_paths`, the single reader, also for manual
  `/maat:implementation-review-cycle` runs) now drop the note after « — »; the reviewer instructions state the
  format `<path> — <reason>`. Tests in `cycle-state.test.sh` and `test-review-surface.sh`, red without the fix.
- The driver certificate (`scripts/driver.equiv`) is regenerated: `driver.py`, `cycle-state.sh` and
  `run-phase.sh` changed (comments and the fix above).

## 1.1.0 — first public release

First published release, under the MIT license. The plugin code is that of 1.0.0, used privately until now; for
publication the license, author, examples and test data change.

- **MIT license**, author Diego Iorio; a «Disclaimer» section in the README.
- **Examples and tests without data from real projects:** test hosts, IP addresses and paths are fake (`example.com`,
  `example.org`, `example.internal`, RFC 5737 documentation addresses and private networks). The examples are named
  `examples/nuxt-fastapi.maat.json` and `examples/bash-node.maat.json`; the guard fixture
  `tests/guard-esempio.cases`; the suite `scripts/bash-node.test.sh`.
- **`genericita.test.sh`:** the proper names of the guide project are read from an untracked local file
  (`.genericita-nomi`, or `MAAT_NOMI_RISERVATI`); the counterproofs use a fake name.
- **`tools/giro-completo.sh`:** the full run of the suites (Linux, then Windows), with mandatory worktree and branch.

### What it contains

- **Full cycle** `/maat:full-implementation-cycle <spec>`: plan reviewed until approved, implementation,
  independent review, fixes, sign-off (`IMPLEMENTED`, `NEEDS_VERIFICATION` or `STOP` with the reason). Each phase in a
  separate subsession; automatic resume by running the same command again; spec chains; `--worktree`.
- **Single cycles:** `/maat:plan-review-cycle`, `/maat:plan-review-cycle-light`, `/maat:implementation-review-cycle`.
- **Guided setup** `/maat:setup` and **diagnostics** `scripts/maat-doctor.sh`.
- **Per-project configuration** in `.claude/maat.json` (modules, test and lint commands, guard, paths not to
  touch), with a schema, ready-made profiles and examples.
- **Session and phase guard:** blocks production, git that changes state, installations, remote access.
- **Gates and counterproofs:** the tests chosen for the touched files, mutation counterproofs, sign-off with the
  evidence.
- **Python driver** certified equivalent to the bash code on real cycles (`scripts/driver.equiv`).
- **Platforms:** Windows with and without WSL, Linux; paths with spaces and accented letters.
- **Documentation:** README, flow guide (`docs/GUIDA-FLUSSI.html`), test guide (`docs/TESTING-harness.md`),
  flow H for developing Maat (`.claude/skills/flusso-h/`).
