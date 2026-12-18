# Benchmark protocol, version 4

This document fixes what version 4 of the Maat benchmark measures and how. It measures
Maat **1.9.8** (release tag `v1.9.8`). It does not change after the freeze commit (see «Pre-registration»). The status of
the benchmark, and later its results, are in [`benchmark-v4/README.md`](benchmark-v4/README.md).

Version 3 ([`BENCHMARK-PROTOCOL-v3.md`](BENCHMARK-PROTOCOL-v3.md), applied in [`benchmark-v3/`](benchmark-v3/README.md))
stays as it is: it was interrupted after 3 of 48 runs, and none of its runs is reused here.

## What stays from version 3

The two questions (A: does Maat complete a change on its own; B: is the result better than Claude Code alone), the
baseline (one Claude Code session in print mode, same model, same Claude Code binary, same project, the fixed prompt of
version 3), the measures and their order (undisclosed defects, hidden acceptance tests, defects found by a blind review,
cost and wall-clock time), the procedure of a run (a clean copy without history, the environment prepared before the run,
one command per side, nobody intervenes, the 4-hour cap), the isolation (bubblewrap; the hidden tests, the mirrors and the
records never visible to a run), the hidden tests run right after each run with their rule for infrastructure errors, the
blind review and the adjudication only after all runs, the criteria C1–C10 and D1–D5, specs written like an issue (§2 of
version 3), easy tasks reported apart (§4), failures already present at the start declared (§4a), the stop rule (§5), the
audit with its plugin-text rule (§6), groups of at most 4 runs, one run at a time. Where this document says nothing,
version 3 applies.

## What changes, and why

### 1. A development benchmark and an evaluation benchmark, kept apart

**Why.** After version 3 was interrupted, Maat was developed from 1.7.0 to 1.9.8 by running its full cycle on the 8 tasks
drawn in version 3, reading why it stopped, and fixing it. Those tasks now favour Maat: its fixes were made on them.

**What.** Two benchmarks, never mixed:

| | Development benchmark | Evaluation benchmark (this version) |
|---|---|---|
| Purpose | find and fix defects of Maat and of the tooling | measure Maat against Claude Code alone |
| Tasks | the 8 tasks drawn in version 3 | tasks never used to develop Maat (§2) |
| Changes | any time | none from the freeze to the verdict: Maat's version, tooling, tasks, hidden tests, criteria |
| Defects found | fixed | recorded, not fixed; fixed after the verdict, in a new version measured by a new benchmark |
| A fault of the tooling | repaired | the evaluation is void and restarts under a new version of this protocol, published before its first run |

The fixes to the tooling found during development were made **before** the freeze (§5); none is made after it.

**Readiness, checked before the freeze.** Maat 1.9.8 behaves as 1.9.7 (1.9.8 changes only tests, CI and documents).
On the development benchmark, 1.9.7 completed all 8 tasks (`IMPLEMENTED`, no `STOP`), each with its full hidden score,
and no `IMPLEMENTED` was false. These are development results, on tasks Maat was fixed on: they are not a measure and are
not reported as one.

### 2. Tasks: the candidates version 3 did not draw

**What.** The 5 candidates of version 3's public qualification that its draw did not take, all of them, with no new
draw: **N1** (anyio, Python, new feature), **N4** (yq, Go, new feature), **N5** (undici, JavaScript, bug fix), **N6**
(hyper, Rust, new feature) as the hard tasks, and **E2** (git-extras, shell, new feature) as the easy task. Their
qualification (C1–C7, D1, D4) is the one published in [`benchmark-v3/QUALIFICATION.md`](benchmark-v3/QUALIFICATION.md);
C2 is checked again at the date of the freeze. The checks that depend on the spec and the hidden tests (C8, C9, C10, D2,
D3, D5) are made now, before the freeze, as version 3 made them on its drawn tasks.

**Why these.** They were never used to develop Maat: no Claude session, of either side, was ever run on them, in either
benchmark. Which candidates were left out of version 3 was decided by its public random draw, made before any of the
development that followed, so the choice does not lean towards tasks where Maat is expected to do well. The 5 meet the
variety rule of version 3 on their own: 4 languages for the 4 hard tasks, one per repository, at least one bug fix and
one new feature, and backward compatibility named as the trap of N4.

**No reserves.** There is no candidate left to replace a task that fails a check made before the freeze. Such a task is
replaced by a targeted search, under the same criteria and with no trial run, and the replacement, its evidence and the
reason are published before the freeze. A task that turns out easy stays, marked «not discriminating» (version 3, §3.6).

**No trial runs.** As in version 3, no Claude session is run on a task before the benchmark, not even a baseline trial
to drop easy tasks: it would keep exactly the tasks where the baseline fails.

### 3. Runs: blocks, and a stop rule decided in advance

**Why.** Version 3 planned 48 runs. With the quota of a subscription that takes weeks; and once the two sides are clearly
apart, further runs add cost, not information. Stopping when a result looks good is exactly what a pre-registration
must exclude, so the only early stop allowed is the one written here, before the first run.

**What.**

- At most **26 runs**: each hard task 3 times per side (24) and the easy task once per side (2).
- The runs go in **3 blocks**. Block 1: one run per side of each hard task and the 2 runs of the easy task (10 runs).
  Blocks 2 and 3: one run per side of each hard task (8 runs each). Inside a block the order is shuffled with the public
  seed of the freeze (§6); the blocks follow each other, never overlap.
- **Early stop, checked once, after block 2** and only on complete blocks: for each hard task, its 2 runs per side have
  a hidden score each (the share of hidden tests passed). A task is **clearly apart** when both runs of one side score at
  least **10 percentage points** above both runs of the other side. If at least **3 of the 4** hard tasks are clearly
  apart **in favour of the same side**, and none in favour of the other, block 3 is not run (18 runs). Otherwise block 3
  is run (26 runs). A run «not completed» (§4) makes its task not clearly apart; a run interrupted and not yet
  repeated, or not yet scored, means the check waits. The check is computed by `run-bench.sh stop-check` from the
  records, and its output is published.
- The rule uses only the hidden score, the one measure known right after each run. The undisclosed defects, the blind
  review, cost and time are reported on the runs made, whatever the outcome of the check.
- **The easy task** has one run per side: it is a declared check of Maat's light flow (cost and time, and that it keeps
  the full hidden score), reported apart, never a measure of quality and never part of the stop rule. This departs from
  «at least 3 runs per task and side» of the original protocol, and is said so.
- With 2 or 3 runs per side the results show a spread; they do not support a statistical test.

### 4. Quota

- The usage of the subscription is checked before each run: above **60% of the five-hour window** the next run waits for
  the reset (75% in version 3: one development run took 26 points of the window and was cut by the limit). No group
  starts with the weekly window above 75%.
- **During each run** the usage is read every 5 minutes and written to its record. The readings never stop, slow or
  restart a run.
- **A run interrupted by the usage limit** (recognised as in version 3, and by the readings) is not a `STOP` of Maat or a
  failure of the baseline. Its record stays, with the time, cost and phase reached, and enters the raw data. It is run
  **once more**, from the start, from the same commit, in a new clean copy; the rule depends on the cause the tooling
  recorded, never on the result. A second interruption of the same run counts it as «not completed» for that side. The
  number of interruptions and the usage of each side are reported: they are part of its efficiency. This replaces «not
  repeated» of version 3, §7, for interruptions by the usage limit only.

### 5. Tooling fixed before the freeze

- The mirror of a repository is fetched at every use (version 3 cloned it once and never fetched: a new Maat tag was not
  found, and a development round ended after 9 s). Every copy still starts from the fixed starting commit.
- The audit no longer counts as contamination the run's own copy when Claude Code shortens its path with «…» in the
  description of a sub-agent's events (a prefix of the copy's own name followed at once by «…»); any other name, or a
  prefix followed by anything else, still counts.
- The test-format adapters on the Maat side (Go, Rust and the others the new tasks need) are those corrected during
  development and published with the freeze; they are proven before it as in version 3 (§8), with no agent working on a
  task. Two changes made while preparing the new tasks:
  - The Go adapter counted `func TestMain(m *testing.M)` as a test: when a package failed to build, it reported it as a
    red test «that did not run», and Maat's gate read a conflict with the existing suite. It no longer counts it.
  - The Node adapter of N5 runs **once more** a test file of the project's suite that stays red and that the plan does not
    name; a file the plan names is never run again. Some cache and retry tests of undici fail now and then under load,
    already at the starting commit (one of them 1 time in 30 alone); without the second run they stopped Maat's gate on a
    failure that is not the agent's. The one known unreliable test is also named in the spec and skipped by the adapter.
- Tests of a project's own suite that cannot pass in the sandbox, or that change a tracked file, are left out of the gate
  and of the hidden score, and named in the spec, so both sides know: in N1, all of `tests/test_sockets.py` (it needs a
  network) and 3 tests (one needs a network, two run pytest in a subprocess with a 3-second limit and failed under load);
  in N4, the 2 tests that write the path of `echo` into a tracked documentation page. Failures already present at the
  start are declared as in version 3 (§4a).

### 6. Pre-registration

There is no draw, so one public commit is enough: the **freeze commit**, with this protocol, the tasks with their specs,
`maat.json`, adapters, the hash of the hidden tests, the run script, the versions and the end date of the calendar
(3 months after the freeze, as in version 3, §5). The first drand «quicknet» round at least one hour after it gives the
seed of the order of the runs inside each block. After it nothing changes except the «Results» section of the README
(and the status line); a flaw found once the runs have started restarts the benchmark under a new version of this
protocol.

## Threats to validity (specific to version 4)

- **The tasks were not drawn for this version.** They are what version 3's public draw left, taken whole. The draw was
  made before Maat's development and did not depend on any result, but these 5 were never chosen by a draw of their own.
- **Maat was developed on tasks of the same kind,** in the same tooling, with the same adapters for Go and Rust. What it
  learned there (for example, how a Rust test binary that dies is reported) helps it on the new tasks of the same
  languages. The baseline gets nothing comparable, because the adapters are used only on the Maat side.
- N5 is close to the line of the hard group (the qualification file says why); if it turns out easy it stays, marked «not
  discriminating».
- **On N5 the Maat side gets a second chance the baseline does not get:** its adapter runs once more a red test file the
  plan does not name (§5). This helps only Maat's own gate, never the hidden score, which is the same for both sides. It is
  kept because without it an unreliable test of the project stops Maat for a reason that is not the agent's; every
  second run is printed by the adapter («run once more») in the gate output that the record keeps, and they are reported.
- The early-stop rule makes 18 runs possible instead of 26. Its threshold (10 points, 3 of 4 tasks, same side) was fixed
  before any run; a different threshold could stop in a different place.
- The easy task has one run per side: it says whether the light flow keeps quality on that task, not how often.
- The specs and hidden tests are written by the author of Maat; before the freeze they are read by an independent reader,
  as in version 3.
