<p align="center">
  <img src="plugins/maat/assets/maat-logo-orizzontale-chiaro.svg" alt="Maat — Multi-Agent Assurance Toolkit" width="360">
</p>

# Maat — Multi-Agent Assurance Toolkit

[![CI](https://github.com/Diegoiorio/maat/actions/workflows/ci.yml/badge.svg)](https://github.com/Diegoiorio/maat/actions/workflows/ci.yml)

**Verified AI development for Claude Code.**

**Maat is a Claude Code plugin that makes agents work like a good team.** You describe the change you want. Maat
carries it all the way to written and reviewed code, and stops when it needs a decision from you.

## What it does

You give it a **spec**, a text file that describes the change. With a single command Maat runs five stages, in
order:

1. **Plan.** One agent writes the plan, another one critiques it. This repeats until the plan is approved.
2. **Code.** An agent writes the code following the plan and runs the project's tests.
3. **Review.** A different agent compares the code with the plan and the spec.
4. **Fixes.** If the review finds serious problems, the code is fixed and reviewed again.
5. **Sign-off.** The final outcome: everything done, or what is left to verify.

Each stage runs in a separate Claude session: no agent judges its own work.

While it works, Maat:

- **blocks dangerous commands**: production, push and git commands that change state, installations;
- **never commits**: the code stays modified in the folder, and you make the commit after looking at it;
- **resumes where it left off**: if it is interrupted, you run the same command again.

- Author: [Diego Iorio](https://github.com/Diegoiorio). [MIT](LICENSE) license: free to use, modify and
  redistribute.
- Full guide to the flows, with diagrams: [`docs/GUIDA-FLUSSI.html`](docs/GUIDA-FLUSSI.html) (open it in a browser).
- What's new in each version: [`CHANGELOG.md`](CHANGELOG.md). Current version: **1.9.0**.

## When to use Maat

Maat fits when:

- the change can be described in a spec, with requirements you can verify;
- the project has tests, or at least checks that can be run;
- you want a second agent to check the work, and a written record of what was verified and what was not.

Maat is not the right tool for:

- one-line fixes: a single Claude Code session is faster;
- exploratory prototypes, or requirements you are still discovering: there is no spec to verify against yet;
- projects without tests: Maat still works, but the best outcome is `NEEDS_VERIFICATION`, because nothing can be
  run to prove the change.

A cycle starts several Claude Code sessions and takes from minutes to hours. At the end, Maat prints its cost and
duration, phase by phase.

## Before you start

| You need | Version | How to check |
|---|---|---|
| Claude Code | 2.1.285 or newer | `claude --version` |
| git | 2.35 or newer | `git --version` |
| bash (on Windows: Git Bash, included in Git for Windows) | 4 or newer | `bash --version` |
| Python | 3.10 or newer | `python --version` (on Windows: `py -3 --version`) |
| on a Mac: the GNU tools from Homebrew | `bash` 4 or newer, GNU `sed`, `grep` and `stat`, `sha256sum`, `timeout`, `flock` | `maat-doctor` (below) checks them |

On Windows **WSL is not required**: it only speeds up JavaScript tests.

On a Mac, `/bin/bash` is 3.2 and the system `sed`, `grep` and `stat` are the BSD ones, while Maat's scripts use the
GNU options. Install the GNU tools with [Homebrew](https://brew.sh) and put their `gnubin` folders first in `PATH`
(for example in `~/.zshrc`):

```bash
brew install bash coreutils gnu-sed grep flock
export PATH="$(brew --prefix)/opt/coreutils/libexec/gnubin:$(brew --prefix)/opt/gnu-sed/libexec/gnubin:$(brew --prefix)/opt/grep/libexec/gnubin:$(brew --prefix)/bin:$PATH"
```

`maat-doctor` checks these tools on a Mac only, and for a missing one prints the `brew` command. The Mac is verified
in CI: the suites of Maat run on macOS at every push with the same tools plus `findutils`, `gawk` (as `awk`) and
`rsync` (`docs/TESTING-harness.md`, «CI»).

For the full cycle the tests must leave a **report Maat can read**: JUnit XML (pytest `--junitxml`, which also runs
`unittest` tests) or the output of vitest. Before the code, the cycle proves that each new test fails on its own
assertion, and it reads that from the report. Without one (`"report": "nessuno"`, the default) the full cycle stops
at the `test-red` phase; `maat-doctor` warns about it and `/maat:setup` proposes the report.

## Installation

Maat is installed **once for each project** you want to use it in.

**1. Install the plugin.** Open a terminal in the **main folder of the project**, that is the root of the git repo,
and run these two commands, copying them exactly as they are:

```bash
claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v1.10.0 --scope project
claude plugin install maat@maat --scope project
```

- The first command tells Claude Code **where to get Maat from**: the GitHub repo, at version `v1.10.0` (the part
  after `#`). This address is the "source".
- The second one installs the `maat` plugin from that source.
- `--scope project` saves the choice in the project's `.claude/settings.json` file. If you commit that file, whoever
  clones the project finds Maat already configured.

You can also give the same commands inside Claude Code: type `/plugin` instead of `claude plugin`.

**2. Restart Claude Code** in the project folder, or type `/reload-plugins`.

**3. Configure the project.** Inside Claude Code type:

```text
/maat:setup
```

The setup:

1. looks at the project **without changing anything** and recognizes languages, tests and lint;
2. shows you, in a table, the modules, commands and test reports it will use: you confirm or correct them;
3. asks you only what it cannot guess, that is:
   - the production address;
   - the release script;
   - how you access the servers;
   - the files that must never be touched;
4. writes `.claude/maat.json` **only after you confirm**, tests the guard and runs a final check.

**4. Add to `.gitignore`** Maat's working folder, where specs, plans and cycle logs go:

```text
.claude/.ai-workflow/
```

**Check, whenever you want.** From the project folder:

```bash
bash ~/.claude/plugins/cache/maat/maat/1.10.0/scripts/maat-doctor.sh
```

The check changes nothing and prints one line per verification:

- `OK`: all good;
- `WARNING`: it works, but there is something you should know;
- `MISSING`: needs fixing, and the line says how.

With `"lingua": "it"` (see «Language») the same lines say `OK`, `ATTENZIONE` and `MANCA`.

## Usage

### 1. Write the spec

The spec is a Markdown file in the `.claude/.ai-workflow/` folder, with a name like `spec-<name>.md`, for example
`spec-export-csv.md`. It describes **what** you want, not how to do it:

```markdown
# Spec: export customers to CSV

## Context
Why it is needed and how it works today (useful files and lines, if you know them).

## Functional requirements
FR1. What it must do, point by point, in a way that can be verified.

## Out of scope
What must not be touched.

## Acceptance criteria
AC1. How you can tell it is done, for example which tests must pass.
```

Maat reads two of these headings: `Functional requirements` and `Acceptance criteria`, whose ids (`FR1`, `AC1`…)
the plan must cover. Specs written for earlier versions, with Italian headings (`Requisiti funzionali`, `Criteri di
accettazione`, ids `RF1`, `CA1`), keep working: Maat reads both languages.

Don't know where to start? Ask Claude: "use the `maat:spec-author` agent to write the spec for: …", and describe
the change. The agent reads the code, asks you questions if something is unclear and writes the file.

### 2. Run the cycle

```text
/maat:full-implementation-cycle .claude/.ai-workflow/spec-export-csv.md
```

In the chat you only see the progress lines. Depending on the change, the cycle takes from a few minutes to a few
hours.

### 3. Read the outcome

| Outcome | What it means | What you do |
|---|---|---|
| `IMPLEMENTED` | Code written, reviewed and verified. | Look at the changes and commit. |
| `NEEDS_VERIFICATION` | The review is approved, but a required check was not run, for example because the module has no tests. The message says which one. | Run that check yourself, then commit. |
| `DEV_PENDING` | Since 1.9.3, with `--no-dev` (so with `--worktree`): every local check passed, only the DEV items of the plan are missing (its `[e2e-locator:` and `[dev: <ID>]` lines). **Not** `IMPLEMENTED`: the DEV verification is missing. The message lists the items. | Integrate the code, then run the cycle again from the main tree without `--no-dev`: the DEV verification promotes it, or brings it back to a fix. |
| `STOP` | Maat stopped because a person is needed, or a technical block. The message says why and what to decide. | Decide, then run the same command again: it resumes from there. Since 1.8.0 a STOP that a script judges resumable does not reach you: see below. |

### The size of the cycle (since 1.7.0)

On a small change Maat chooses a lighter flow **by itself**. A script measures the plan once it is written: source
files (at most 3), new source files (at most 1), steps (6), requirements (12, counted in the plan and in the spec),
acceptance tests (10), plan lines (250), and no critical surface (permissions, data, destructive), no `api-contract`,
no migration, no destructive word, no security word (`password`, `token`, `sql`, `session`, …). If **every** fact is
under its threshold the size is **small** (`piccola`), otherwise **full** (`piena`, the flow of 1.6). A fact the
script cannot measure counts as full. The model never decides it: at most it can ask for the full size.

- **Small:** the plan is reviewed in **one** round by one reviewer, the code is written in one lane and reviewed in
  **one** round. What does not change: the tests red before the code, the gates, the counterproofs, the signature.
  `IMPLEMENTED` needs exactly the same evidence.
- **Escalation**, always small → full, never back: a plan-review round with a blocker or more than 2 majors, an
  approved plan that grew above the thresholds, code that touches a file the plan does not name (or adds a migration,
  deletes a file, adds more than 2 public symbols), a gate not green, a review that asks for changes. From there the
  cycle goes on as the full flow, without redoing what is done.
- You see the size in the progress lines (`driver: Taglia: piccola — file 2/3 · …`, `driver: Escalation: piccola →
  piena — …`) and in the final response (`Size: …`); the record is `<run-dir>/taglia.txt`.
- Thresholds, extra security words, or the automatic size off: the optional key `piano.taglia` of `.claude/maat.json`
  (`docs/GUIDA-FLUSSI.html`); a file that uses it declares `"harness": ">=1.7"`.

### When a phase stops: resumes (since 1.8.0)

After every phase a script (never the model) gives its outcome a class, and the driver acts on it:

| Class | Example | What the driver does |
|---|---|---|
| OK | the phase did its job | goes on |
| OK with an accepted deviation | test-red changed only test data, and an independent reviewer and a script agreed; since 1.9.0, implement/fix corrected a defective acceptance test with a proof (below) | goes on; the deviation is shown to the code review |
| Resumable | a plan that stops with the spec still `DRAFT`; an `Open decision:` that is not proved; a test that needs a stub (a missing symbol); a background agent not collected | **relaunches the same phase** with the open findings in its prompt |
| Human | a real decision the code and the tests cannot take, with its proof; a limit shown by a probe; a refused deviation; a conflict with the suite; a plan that prints `OK` on a spec still `DRAFT` or `NEEDS HUMAN DECISION` | final STOP (exit 1), the line says why and where the proof is; a plan `OK` on `DRAFT` is registered (`Stop umano:` in `driver.log`) and stays stopped until the State changes (approve the plan or change the spec) |
| Technical | a failed run, invalid output, a blocked gate, a busy lock | STOP, WAIT or BUSY, as before |

Limits, counted per cycle and also across invocations: at most **2 resumes per phase type** (plan, test-red) and **3
per cycle**, and every resume must show progress (another plan, other findings, another cause); otherwise it is a human
STOP. A phase that is not classified stays a STOP. After a final STOP of test-red the files it wrote are moved to
`<run-dir>/staging/`: the tree you get back is the one you started from. `driver: …` and `Ripresa: …` lines in
`<run-dir>/driver.log` and `log/<phase>.ripresa` record each resume.

Some human decisions are **not verified by a script** (the types `recurrence`, `dispute`, `partial` and `spec` of an
`Open decision:`): the STOP says «decisione non verificata da script» and the review and `cycle-report.py` flag it.
To get the STOPs of 1.7 back, set `"ciclo": { "riprese": 0 }` in `.claude/maat.json` (or `FIC_RIPRESE=0`); a file
that uses the key declares `"harness": ">=1.8"`.

**Deviations accepted with a proof (1.9.0).** Sometimes test-red writes an acceptance test that leaks state into the
other tests of its file: a patch never restored, shared test data changed in place. No code can make the victim test
green in that file. Up to 1.8 that was a STOP for a person. Now implement (or fix) may declare
`defective-test: <Tn> — <class> — <why>` (Italian `test-difettoso: `), where `<Tn>` is the test that pollutes, and
correct it inside its own body. Only two classes are admitted, `shared-state` and `unrestored-patch` (pytest or
vitest), and only with one transformation of a closed list (`monkeypatch.setattr`, `with patch`, `.stop()` or
`mockRestore()` in a `finally`, `copy.deepcopy`, `structuredClone`, a spread). `run-phase.sh` accepts it only when its
scripts prove it in throw-away worktrees: nothing changed outside `<Tn>`, its assertions on the expected texts are
identical, a victim test of the same file is red with the old `<Tn>`, green alone and green with the new one, the new
`<Tn>` is still red on the test-red tree and green on the code, and an independent judge said ACCEPT on inputs the
script recomputes. Any check that fails or cannot be made is the STOP of 1.8. One correction per test per cycle. To
switch it off: `"ciclo": { "correzione_test": false }` (with `"harness": ">=1.9"`) or `FIC_CORREZIONE_TEST=0`.

### Useful options

- `--worktree`: the cycle works in a separate copy of the repo, on its own branch, so you can keep working in the
  main folder. Run it from the main folder of the repo. If Git could check it out with CRLF (`core.autocrlf=true`, the
  default of Git for Windows), the worktree alone gets `core.autocrlf false` and `core.eol lf` and its files come out
  with LF; an `eol=` in `.gitattributes` still decides.
- `--tests=min|std|full`: how many tests to run, from a few to all of them. Since 1.9.0 `std` and `full` (and a plan
  without `Test level:`) also run the **build** of every module with `comandi.build` whose files the cycle touched
  (under its `radice` or `radice_pacchetti`; every such module for a file outside every module), and the closing
  requires it: a cycle no longer ends `IMPLEMENTED` without a build. `min` has no build. To get 1.8 back set
  `"ciclo": { "build_chiusura": false }` (with `"harness": ">=1.9"`) or `FIC_BUILD_CHIUSURA=0`.
- `--full`: always the full size (the flow of 1.6), whatever the size of the plan.
- `--light`: the small size even above the numeric thresholds (files, steps, tests…), never above a critical
  surface, a migration, a destructive or security word. Not together with `--full`.
- **Large specs:** they are split into smaller specs, which Maat runs in order. `maat:spec-author` prepares them.
- **Without the full cycle:** `/maat:plan-review-cycle <spec>` only makes the plan; then
  `/maat:implementation-review-cycle <name>` reviews the code you wrote yourself.

## Configuration

Everything about your project lives in `.claude/maat.json`, written by `/maat:setup`. Usually you don't need to
edit it by hand. If you want to:

- ready-made profiles for common stacks: `plugins/maat/profiles/`;
- complete examples: `plugins/maat/examples/`;
- all the keys: `plugins/maat/schemas/maat-config.schema.json`.

## Language

English is the default language. It covers what Maat prints for a person: the explanation shown under each
permission request, the guard's reasons, the progress lines of a cycle and, since 1.4.0, the messages of the scripts
(the text after `STOP — `, errors and remedies, the reports of `maat-doctor`, `cycle-report` and `phase-usage`).
For Italian, add `"lingua": "it"` to `.claude/maat.json`: the output is then the same as in 1.3.0. A project with
no `lingua` gets English: since 1.4.0 this changes the output of projects that never set it.

The environment variable `MAAT_LINGUA` (`it` or `en`) wins over `.claude/maat.json`, for one command or one test run:
`MAAT_LINGUA=it bash <MAAT_ROOT>/scripts/maat-doctor.sh`. The order is `MAAT_LINGUA`, then `lingua` of
`.claude/maat.json`, then English.

Some words stay Italian in every language, because scripts, skills and tests read them: `VIOLAZIONE`, `AVVISO`,
`ERRORE DURO`, `Percorso:`, `Scheletro:`, `S2:`, and the lines the scripts pass to each other (the full list is
`plugins/maat/scripts/lib/protocol-strings.list`). The explanation after them follows the language.

The language is part of the harness fingerprint: changing `lingua` (or running with a different `MAAT_LINGUA`)
while a cycle is in progress stops it with «harness changed», as an update does (see «Updating to a new version»).

Since 1.3.0 the formats Maat reads are written in English: spec and plan headings, the outcome line of each phase
(`PHASE RESULT <phase>: OK`), the report lines of the agents. The Italian forms of earlier versions are still read,
so existing specs, approved plans and cycles keep working; don't translate an approved plan, or its approval expires.

## Updating to a new version

Maat never updates itself: it stays at the version written in the source. To move to a new version, for example
`v1.10.0`, from the project folder:

```bash
claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v1.10.0 --scope project
claude plugin update maat@maat --scope project
```

Then restart Claude Code and run the check: the version line must say OK. Don't update while a cycle is running. If
you do, the cycle notices, stops and asks you to confirm.

From 1.9.9 to 1.10.0 one default changes: the phase subsessions run with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, so
their subagents work in the foreground and are never stopped at Claude Code's wait cap (a value you set yourself is
kept). A phase that had already stopped keeps its own reason when the acceptance-test check adds its own, and a change
the plan prescribes in a file holding acceptance tests (tests inline in a source file, as in Rust) no longer turns
that stop into «acceptance tests changed». The harness fingerprint changes: update between cycles. See `CHANGELOG.md`.

From 1.9.8 to 1.9.9 no default changes: a red printed at the position of a shared test helper of the same test unit
counts as proven, one `test-data:` or `defective-test:` line may name several tests (each judged on its own), and
`lint2` warns about a mutation that drops names the counterproof needs to build. The harness fingerprint changes:
update between cycles. See `CHANGELOG.md`.

From 1.9.7 to 1.9.8 no default changes and no change in behaviour: a test check that could not fail now checks the
right run, and the Linux CI groups have more time. The harness fingerprint changes: update between cycles.

From 1.9.6 to 1.9.7 no default changes and no change in behaviour: the longest test suite is split in two for the
Windows CI. The harness fingerprint changes: update between cycles. See `CHANGELOG.md`.

From 1.9.5 to 1.9.6 no default changes. The counterproof selects the variants of a describe matrix for a test named
`<describe> > <title>` (one optional level before the title in its `-t` filter). The harness fingerprint changes:
update between cycles. See `CHANGELOG.md`.

From 1.9.4 to 1.9.5 no default changes. The source title of an `it` run by a describe matrix may also carry the
`describe` titles of the source (`<describe> > <title>` for `<describe> > <target> > <title> (<target>)`), with the
same proofs as in 1.9.4. The harness fingerprint changes: update between cycles. See `CHANGELOG.md`.

From 1.9.3 to 1.9.4 no default changes. A vitest test named by the source title of its `it` covers its variants (an
`it` run once per target by a describe matrix, the title with the suffix ` (<target>)`): each variant must be red on
the declared text, as the JSON of one more whole-file run of the counterproof at test-red shows (the text log never
prints a green, skipped or todo case). A name that matches no case of the log but looks like reds of its file is the STOP
`nome_non_attribuito`, with the name to write. The harness fingerprint changes: update between cycles. See
`CHANGELOG.md`.

From 1.9.2 to 1.9.3 no default changes, and one new outcome. With `--worktree` (so `--no-dev`) a cycle whose only
open checks are the DEV items of its plan (`[e2e-locator:` lines and the new `[dev: <ID>]` items of the test plan)
ends `DEV_PENDING`, exit 5, instead of `NEEDS_VERIFICATION`: it is never counted as `IMPLEMENTED`, and a chain with a
`DEV_PENDING` ring never closes as done. A test changed on a finding of the review is accepted with proof, under the
same switch `ciclo.correzione_test`; for a vitest test any change to the body of the test stops the cycle. The reds
of vitest are read as vitest prints them, and a ring's code is judged on its code: a chain whose code changed after its
closing waits instead of closing. The harness fingerprint changes: update between cycles. See `CHANGELOG.md`.

From 1.9.1 to 1.9.2 no default changes. The counterproof of a module without `copia` (a single-root Node project, for
example) now finds the dependencies in its copy: the copy's `node_modules` holds one read-only link per entry of the
project's own, so `npx vitest` runs the local vitest instead of going to the network. See `CHANGELOG.md`.

From 1.9.0 to 1.9.1 no default changes. In test-red the judge of a test-data deviation also receives the plan rows of
the other tests of the same file, and its inputs can go in one file that `plan-check.sh giudizio` composes, so the
session copies nothing by hand; the guard reads the phase scope from the repository root. The harness fingerprint
changes: update between cycles. See `CHANGELOG.md`.

From 1.8.x to 1.9.0 two defaults change. At `std` and `full` (and for a plan without `Test level:`) the cycle runs the
**build** of the modules it touched that declare `comandi.build`, and the closing requires it: a cycle that closed
`IMPLEMENTED` without a build now ends at most `NEEDS_VERIFICATION` (above, «Useful options»). A defective acceptance
test written by test-red can be corrected in implement/fix with a proof (above, «Deviations accepted with a proof»)
instead of stopping. `ciclo.build_chiusura: false` and `ciclo.correzione_test: false` (or `FIC_BUILD_CHIUSURA=0`,
`FIC_CORREZIONE_TEST=0`) give back 1.8; a `maat.json` that sets either key declares `"harness": ">=1.9"`. `maat-doctor`
says, with an `INFO` line, when a project takes these defaults without having chosen them. The harness fingerprint
changes: update **between** cycles, never during one. Specs, approved plans, `maat.json` and the run dirs are read as
before; the new files appear only in a run dir of 1.9. See `CHANGELOG.md`.

From 1.7.x to 1.8.0 the default changes: a STOP that a script judges resumable is relaunched by the driver (above,
«When a phase stops: resumes»), test-red accepts judged deviations of test data and writes additive stubs in existing
files, the guard denies an `Agent`/`Task` launched in the background in a sub-session, `lint2` refuses a plan whose red on the base is
a compilation error, and a module at the repository root runs its counterproofs. `ciclo.riprese: 0` gives back the
STOPs of 1.7. The harness fingerprint changes: update **between** cycles, never during one (a cycle in progress stops
with «harness changed»). Specs, approved plans and `maat.json` are read as before, and a 1.7 run dir goes on: no
resume is counted in it. See `CHANGELOG.md`.

From 1.6.x to 1.7.0 the default changes: a **new** cycle on a small plan takes the small size by itself (above, «The
size of the cycle»); `--full` gives the flow of 1.6. A cycle started with 1.6 goes on exactly as in 1.6, flags
included, after the usual «harness changed» confirmation (its run dir has no `taglia.txt`: no size is measured). Specs, approved plans, `maat.json` and the
run dirs are read as before. See `CHANGELOG.md`.

From 1.5.1 to 1.6.0, with the plugin as installed and `FIC_DRIVER` not set, a cycle does and prints the same, except
the fixes found by the real cycles (`CHANGELOG.md`, block Z): `plan-check.sh lint2` refuses a plan whose red holds
only with a signature stub in an existing file and a Python test id `file.py::Class.method`, and warns (`AVVISO`) for
a module with `report` none; the `BLOCKED` reason of test-red for that module is longer (it says the remedy);
`maat-doctor` gives a `WARNING` for it; the «harness changed» remedy ends with «(on Windows: in Git Bash)», a shell comment in `run-phase.sh`. The
Python driver already decided, and it is now the only engine. The bash code that decided with `FIC_DRIVER=0` is gone:
`FIC_DRIVER` set to any value no longer changes anything, and `driver.py run` and `maat-doctor` say so (an `AVVISO`,
a `WARNING`). The remedies of the two STOPs of a failed driver no longer suggest `FIC_DRIVER=0`. If you need the
bash engine, go back to 1.5.1 (below). See `CHANGELOG.md`.

From 1.5.0 to 1.5.1, with the plugin as installed, a cycle does and prints the same: the Python driver already
decided. What changes is the case where something is wrong: a driver that fails, no Python or a Python older than
3.10 stop the cycle with the reason and the remedy, instead of going on with the bash code (see `CHANGELOG.md`).

From 1.4.x to 1.5.0 a cycle does and prints the same: the release is about how the driver is proven. The one change
of behaviour: a `MAAT_LINGUA` set by hand now also reaches the commands a phase runs in WSL (see `CHANGELOG.md`).

From 1.3.x to 1.4.0 the messages of the scripts become English; to keep them Italian, add `"lingua": "it"` to
`.claude/maat.json` (see «Language»).

## Going back to 1.5.1

Going back is the same as updating, with the tag of the older version. From the project folder:

```bash
claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v1.5.1 --scope project
claude plugin update maat@maat --scope project
```

Then restart Claude Code and run the check: the version line must say OK with version 1.5.1. `claude plugin update`
accepts a lower version (no need to uninstall and install again). To come back to 1.9.3, the same two commands with
`#v1.9.3`.

- **A cycle in progress** stops with «harness changed», as after any change of version, with the remedy of always:
  `bash "<MAAT_ROOT>/scripts/run-phase.sh" --harness-fp > <run dir>/harness.fp`, run from the project folder (on
  Windows in Git Bash), then the cycle again. A cycle that was already stopped on a STOP of its own shows that STOP
  first; «harness changed» comes after it is solved.
- **With 1.5.1 the bash engine is back on request:** `FIC_DRIVER=0` makes the bash table of `cycle-state.sh` and the
  internal validator of `run-phase.sh` decide (in 1.5.1: `docs/TESTING-harness.md`, «Going back to the bash
  engine»).
- **Proven:** these commands from 1.5.1 to 1.5.0 and back, on a small example project with a cycle in progress,
  before 1.6.0; and, before this release, from 1.6.0 to 1.5.1 and back on a run dir written by a real 1.6.0 cycle
  (at its end, `NEEDS_VERIFICATION`): `maat-doctor` OK at 1.5.1, «harness changed» with its remedy, and after the
  remedy, run as printed, the same `Next` with and without `FIC_DRIVER=0`.

## Uninstalling

From the project folder:

```bash
claude plugin uninstall maat@maat --scope project
claude plugin marketplace remove maat --scope project
```

Two empty keys remain in `.claude/settings.json` (`enabledPlugins` and `extraKnownMarketplaces`): they are harmless.
`.claude/maat.json` and the `.claude/.ai-workflow/` folder also remain: if you no longer need them, delete them
yourself.

## Platforms

| Platform | Status |
|---|---|
| Linux | verified with all tests at every push (the CI, on a Linux with no Windows tools) |
| Windows with WSL | verified in CI at every push, in Git Bash, in 7 jobs, the longest about 25 minutes; left out there, with the reason in `tools/suite-gruppi-windows.list`: the oracle (its logic does not depend on the platform; it runs on Linux and macOS) and the four suites below. The four suites that need `rsync` and `flock` (`test-fast`, `counterproof`, `vitest-classify`, `comandi-equivalenza`) run in WSL, which the CI runner does not have: they are run by hand from WSL before each release |
| Windows without WSL | verified by the same CI: the runner has no WSL, so the fallbacks without WSL are what runs there |
| Mac | verified in CI at every push, with bash and the GNU tools from Homebrew (see «Before you start»); `counterproof` itself runs there, in its serial mode; only the tests of its parallel step need at least 4 CPUs, and on a smaller runner those tests are `SALTATO` with the reason |

Paths with spaces and accented letters work. One limit only: in plans, project file names must not contain
spaces.

## What is proven and what is not

Proven, and where to check it:

- **The automated suites pass** on Linux at every push ([CI](https://github.com/Diegoiorio/maat/actions/workflows/ci.yml));
  on Windows and macOS too, at every push: on Windows all but the oracle and the four suites that need WSL, which run
  locally before each release (`tools/suite-gruppi-windows.list`, with the reasons).
- **The guard blocks dangerous commands**: behaviour tests on production, push, state-changing git, installations and
  remote access (`plugins/maat/scripts/guard.test.sh`, `plugins/maat/tests/guard-esempio.cases`).
- **One engine, the Python driver, and it decides like the bash code of 1.5.1** (since 1.6.0 the bash code is
  gone). The proof is a set of expected outputs on public examples (`tools/esempi-equiv/`): for every spec stdout and
  exit of `cycle-state.sh`, for every jsonl the whole output of the outcome validator, in Italian and in English,
  with both validators (`tools/esempi-equiv/attese/`). The examples cover every row of the resume table and every
  branch of the outcome validator. The expected outputs come from the bash table and the internal validator of 1.5.1:
  written once with the plugin of `v1.5.1` and checked against its bash engine, with no difference; except the lines
  rewritten since, listed in `tools/esempi-equiv/attese/STORIA` with their reason. `bash tools/esempi-equiv/attese.sh`
  compares the driver with them in about 2 minutes on Linux, and the CI does it at every push (on Linux, macOS and
  Windows). An intended change of an output is a rewrite with its reason, visible in the diff of the pull request
  (`docs/TESTING-harness.md`, «The expected outputs»). Going back to the bash engine is reinstalling 1.5.1 («Going
  back to 1.5.1»).

One example, not a measurement: on a second private project, which has no tests, a pilot cycle of an early version
(0.3.0) went from the spec to `NEEDS_VERIFICATION` with no human step during the cycle: plan and review approved at the
first round, 22 minutes, $5.23 API-equivalent cost. A first attempt with `--worktree` had stopped on a defect, fixed
since; the cycle that completed ran without it. It cannot be reproduced from this repo.

Not proven yet:

- that Maat produces better code than Claude Code alone. Version 4 of the benchmark
  ([`docs/benchmark-v4/`](docs/benchmark-v4/README.md), 26 runs, protocol fixed in advance) found the opposite for
  1.9.8: Claude Code alone passed every hidden test; Maat completed 8 runs of 13, failed one task 3 times out of 3
  because of its own checks, and cost about 5 times as much. Where both delivered, Maat had fewer defects (2 against 5)
  and disclosed more of them. Versions 2 and 3 were stopped by the author after 8 and 3 runs
  ([`docs/benchmark/`](docs/benchmark/README.md), [`docs/benchmark-v3/`](docs/benchmark-v3/README.md));
- that Maat finds, on its own, defects nobody had described: in the pilot above the defect the cycle fixed was
  already described in the spec;
- how often a cycle completes without help, across different projects;
- on Windows, in CI, the four suites that need WSL (they run locally, by hand, before each release); on a Mac, the
  parallel step of `counterproof` when the runner has fewer than 4 CPUs; very large projects.

## Developing Maat

This part is only for people who modify Maat:

- changes are made with **flow H** (`.claude/skills/flusso-h/SKILL.md`), running `claude` from this repo's
  folder;
- firm rule: **the Maat you are modifying is tested, not used for development**. To try it by hand:
  `claude --plugin-dir <repo folder>/plugins/maat`;
- the tests are described in [`docs/TESTING-harness.md`](docs/TESTING-harness.md).

Reports and proposals: open an issue on GitHub.

## Disclaimer

Maat runs artificial intelligence agents that read and modify your project's code and run commands on your
machine. The guard reduces the risks, but does not eliminate them.

- **You use it at your own risk.** Always check the changes before committing, and don't run it on projects or
  machines where a mistake cannot be undone.
- Maat is provided **"as is", without warranties of any kind**. The author is not liable for damages, data loss or
  other consequences of its use: see the [license](LICENSE).
- The cost of the Claude Code sessions that Maat starts is borne by whoever uses it.
- Maat is an independent project, not affiliated with Anthropic. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE) © 2026 Diego Iorio.
