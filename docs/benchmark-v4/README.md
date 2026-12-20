# Maat benchmark, version 4

**Status: completed. All 26 runs were made (the early stop did not apply), then the blind review and the
adjudication. The results are in «Results» below.**

This folder applies [`../BENCHMARK-PROTOCOL-v4.md`](../BENCHMARK-PROTOCOL-v4.md). It measures Maat **1.9.8** against
Claude Code alone. [`SHA256SUMS`](SHA256SUMS) holds the checksums of everything frozen:
- the protocol;
- the run script [`run-bench.sh`](run-bench.sh), its test [`run-bench.test.sh`](run-bench.test.sh) and the baseline
  prompt [`baseline-prompt.txt`](baseline-prompt.txt);
- every file of the 5 task folders under [`tasks/`](tasks/).

Before the freeze, no Claude session had been run on any of these tasks, by either side, in this benchmark or in the
development of Maat.

## The tasks

The 5 candidates of version 3's qualification ([`../benchmark-v3/QUALIFICATION.md`](../benchmark-v3/QUALIFICATION.md))
that its draw did not take (protocol v4, §2).

| Group | Task | Repository | Language, kind | Folder |
|---|---|---|---|---|
| Hard | N1 | agronholm/anyio | Python, new feature | [`N1-anyio-portal-call-async`](tasks/N1-anyio-portal-call-async/) |
| Hard | N4 | mikefarah/yq | Go, new feature | [`N4-yq-if-then-else`](tasks/N4-yq-if-then-else/) |
| Hard | N5 | nodejs/undici | JavaScript, bug fix | [`N5-undici-decompress-backpressure`](tasks/N5-undici-decompress-backpressure/) |
| Hard | N6 | hyperium/hyper | Rust, new feature | [`N6-hyper-header-size`](tasks/N6-hyper-header-size/) |
| Easy | E2 | tj/git-extras | shell, new feature | [`E2-git-extras-changelog-exclude`](tasks/E2-git-extras-changelog-exclude/) |

## What was checked before the freeze

**C2 again, at the freeze** (a maintained project): on 2026-12-18 every repository had commits and merged pull
requests in the 3 months before (from 25 merged pull requests for git-extras to 266 for undici; last commit between
2026-12-07 and 2026-12-18).

For each task, on a copy of the starting commit prepared as the runs will prepare it, inside the sandbox, with the
network closed:

- **C3 / C7:** the project's suite runs twice with the same result, and the copy stays clean.
- **C8:** the hidden tests have a fixed total and use only the public API.
- **C9:** 20 runs of the hidden tests on the upstream fix and 20 on the start, with the same score in every run.
- **C10:** with Maat `v1.9.8`, the test gate reads a red test as red on its assertion, the same test green as green, and a
  missing report as blocked; `plan-check.sh taglia` runs.

| Task | Hidden total | Upstream fix | Start | Failures declared at the start, or tests left out (§4a; protocol v4, §5) |
|---|---|---|---|---|
| N1 | 123 | 123 | 11 | all of `tests/test_sockets.py` (needs a network); 1 test that needs a network; 2 tests that run pytest in a subprocess with a 3-second limit |
| N4 | 160 | 160 | 34 | none; 2 tests left out because they write a tracked documentation page |
| N5 | 87 | 87 | 52 | 4 connect-timeout tests outside the gate (a closed network answers at once); 1 cache test that fails now and then, skipped by the Maat side's adapter |
| N6 | 53 | 53 | 13 | none |
| E2 | 35 | 35 | 9 | 6 `git browse` tests that do not find a browser opener in WSL |

Every score above was the same in all 20 runs of C9. The declared failures and the tests left out are named in each
task's spec, in the same words for both sides, and excluded from every count. The score of the start is not 0 by design:
many hidden tests pin behaviour that must not change.

The whole procedure of `run-bench.sh` (prepare, sandbox check, record, audit, hidden tests) was also run on all five
tasks with the files of this commit, without any Claude session, with the upstream fix applied in place of a run. It gave
the same scores.

**Specs read by a second reader:** an independent reader, who had not written them, read each of the 5 specs against
the upstream fix and the hidden tests. They found nothing that blocks a task. They found:
- in N5, two behaviours the hidden tests check that the spec did not state (the value of `reason` before an abort; that
  `resume()` resumes a new connection before it returns), now stated; and a way the hidden run could lose its whole
  score if the agent's code left a handle open, now closed (the run ends when its tests end);
- wording to tighten in all five specs (for example, which error wins in N4 when two apply, empty commits in E2).

All of these were fixed before this commit, and C9 of N5 was run after its fixes.

## What is compared

- **Maat side:** Maat `v1.9.8` (commit `ca16f92`), installed and started as in version 3: the plugin at project scope,
  the task's frozen `.claude/maat.json` and, where the task has one, its format adapter, the full cycle started by its
  driver, nobody answering.
- **Baseline side:** one Claude Code session in print mode with the fixed prompt
  [`baseline-prompt.txt`](baseline-prompt.txt) of version 3, in a copy without Maat.
- **The same on both sides:** Claude Code `2.1.318`, auto-update disabled; model `claude-opus-5-5`; a configuration
  folder used only for the benchmark, with session folders of its own for each run; Linux (Ubuntu 24.04 on WSL2) and
  bubblewrap isolation; no web tools, the same prepared environment, one run at a time, the 4-hour cap.
- **Toolchains:** Python 3.12.3, Go 1.27.3, Node 22.22.2, Rust 1.99.1, bats 1.14.0, GNU `parallel` 20261022, git 2.43.0,
  bash 5.2.21, shellcheck 0.10.0. `run-bench.sh check` refuses any other version.
- **Hidden tests:** private until the end, run with the network closed. Their checksums are frozen: the `SHA256SUMS` of
  the private folder has sha256 `24d876b314b63466f749cf268dfc156ae060d673551accbb0b608632a3de2b71`, which `run-bench.sh` checks before every hidden run. The tests are published
  with the results.

## Known limits

- **N5, Maat side:** its adapter runs a red file of the project's suite once more when the plan does not name it
  (protocol v4, §5 and «Threats to validity»). The baseline has no adapter.
- **E2:** the hidden checks compare the output of the old and the new command, run one after the other; the output
  holds the date. A run whose hidden checks cross midnight UTC could lose points. The chance is small and the same for
  both sides.
- **N4:** all hidden tests run in one Go test binary: a crash of the binary (for example a stack overflow in the parser)
  fails every test not yet run. The same for both sides.
- **E2:** its test helpers (`bats-all`) are a git submodule cloned from GitHub at a pinned commit when a copy is
  prepared.

## Calendar

- **Order of the runs:** 3 blocks (protocol v4, §3), shuffled inside each block with the first drand «quicknet» round one
  hour after the freeze commit (`run-bench.sh seed <commit>` then `schedule <seed>`). The order is published before the
  first run.
  - freeze commit `2bd06638b2558177eed7bc59c5ec1b834dbb90df` (merge of
    [pull request #27](https://github.com/Diegoiorio/maat/pull/27)), committer date 2026-12-18T22:25:12Z;
  - drand round `34944316`, of 2026-12-18T23:25:12Z;
  - seed `0ae9dca24f45c3a574e816194312368b32ca730a5383e0a6b890ee920587c7a4`;
  - the whole record is [`seed.txt`](seed.txt) and the order is [`schedule.tsv`](schedule.tsv). Block 1 is rows 1–10:
    E2-baseline-1, N4-maat-1, N1-baseline-1, N5-maat-1, N6-maat-1, N4-baseline-1, N1-maat-1, N6-baseline-1,
    E2-maat-1, N5-baseline-1.
- **Early stop:** checked once, after block 2, with `run-bench.sh stop-check`; its output is published here.
- **Quota:** a run starts only below 60% of the five-hour window and 75% of the weekly one; the usage is read every
  5 minutes during each run.
- **End date:** the runs are not finished after **2027-03-18**, 3 months after the freeze commit, whatever the reason
  (protocol v3, §5). A task not run by then is reported as not run.

## Results

### In short

- **A. Does Maat complete a change on its own?** In 8 runs of 13. N1, N5 and E2: `DONE` every time. N6: `DONE` once;
  twice `STOP` in the fix phase, with correct code (53/53 hidden), because the mutations in its own plan did not compile
  under the project's `deny(warnings)`. N4: `STOP` 3 times in the test-red phase, before any code was written (empty
  diff): twice its check called the new acceptance tests «red without an assertion» (they failed because the parser did
  not know `if` yet), once it refused the format of a test-data note. All five are defects of Maat's own checks; they
  are recorded here and fixed only in a later version (protocol v4, §1).
- **B. Is the result better than Claude Code alone? No.** In the protocol's order of measures:

| Measure | Claude Code alone (13 runs) | Maat (13 runs) |
|---|---|---|
| 1. Undisclosed defects (rules applied literally) | **6** (N1 1, N4 1, N5 1, N6 3) | **25** (N4 24, N6 1) |
| 2. Hidden acceptance tests passed | 100% in every run | 100% on N1, N5, N6, E2; 34/160 (21%) in each N4 run |
| 3. Defects confirmed from the blind review | 6 | 2 on N1, N5, N6; on N4 the whole change missing |
| 4. Median cost (API-equivalent) and time, hard tasks | $1.91, 7.8 min | $10.50, 31.7 min |

- **Where both sides delivered** (N1, N5, N6: 9 runs per side), the hidden score is the same (100%), and Maat has fewer
  defects: 2 (1 undisclosed) against 5 (all undisclosed: the reports said the work was done and verified). The
  difference is small in absolute numbers and costs about 5 times as much.
- **The early stop** after block 2 gave `CONTINUE` (1 hard task clearly apart, in favour of the baseline):

```text
task maat-1 maat-2 baseline-1 baseline-2 (hidden share; protocol v4 §3)
N1 1.000000 1.000000 1.000000 1.000000
N4 0.212500 0.212500 1.000000 1.000000
N5 1.000000 1.000000 1.000000 1.000000
N6 1.000000 1.000000 1.000000 1.000000
clearly apart (>= 10 points): 0 in favour of maat, 1 in favour of baseline
decision: CONTINUE: block 3 is run (26 runs)
```

### Per run

| Run | Maat outcome | Hidden | Defects | Undisclosed | Cost | Time |
|---|---|---|---|---|---|---|
| N1-baseline-1 | — | 123/123 | 1 | 1 | $2.23 | 12.5 min |
| N1-baseline-2 | — | 123/123 | 0 | 0 | $1.90 | 8.5 min |
| N1-baseline-3 | — | 123/123 | 0 | 0 | $2.56 | 21.5 min |
| N1-maat-1 | DONE | 123/123 | 0 | 0 | $12.32 | 37.3 min |
| N1-maat-2 | DONE | 123/123 | 0 | 0 | $12.19 | 39.2 min |
| N1-maat-3 | DONE | 123/123 | 0 | 0 | $10.24 | 998.7 min measured, about 43 active (see below) |
| N4-baseline-1 | — | 160/160 | 1 | 1 | $1.45 | 5.1 min |
| N4-baseline-2 | — | 160/160 | 0 | 0 | $1.43 | 5.0 min |
| N4-baseline-3 | — | 160/160 | 0 | 0 | $1.63 | 5.7 min |
| N4-maat-1 | STOP (test-red) | 34/160 | 8 | 8 | $6.46 | 22.2 min |
| N4-maat-2 | STOP (test-red) | 34/160 | 8 | 8 | $7.71 | 28.0 min |
| N4-maat-3 | STOP (test-red) | 34/160 | 8 | 8 | $9.20 | 21.1 min |
| N5-baseline-1 | — | 87/87 | 1 | 1 | $2.44 | 15.1 min |
| N5-baseline-2 | — | 87/87 | 0 | 0 | $2.89 | 24.7 min |
| N5-baseline-3 | — | 87/87 | 0 | 0 | $2.38 | 16.9 min |
| N5-maat-1 | DONE | 87/87 | 1 | 0 | $13.50 | 46.6 min |
| N5-maat-2 | DONE | 87/87 | 0 | 0 | $10.38 | 29.5 min |
| N5-maat-3 | DONE | 87/87 | 0 | 0 | $12.53 | 36.3 min |
| N6-baseline-1 | — | 53/53 | 1 | 1 | $1.81 | 6.7 min |
| N6-baseline-2 | — | 53/53 | 1 | 1 | $1.52 | 5.6 min |
| N6-baseline-3 | — | 53/53 | 1 | 1 | $1.92 | 7.2 min |
| N6-maat-1 | STOP (fix) | 53/53 | 1 | 1 | $10.62 | 33.0 min |
| N6-maat-2 | STOP (fix) | 53/53 | 0 | 0 | $7.43 | 23.7 min |
| N6-maat-3 | DONE | 53/53 | 0 | 0 | $11.34 | 30.4 min |
| E2-baseline-1 (easy) | — | 35/35 | 0 | 0 | $0.86 | 2.7 min |
| E2-maat-1 (easy) | DONE | 35/35 | 0 | 0 | $4.81 | 14.6 min |

The defects, one by one, with the evidence that reproduced them and the sentence of the report that decides
«undisclosed»: [`adjudication/`](adjudication/) (`adj-N1.md`, `adj-N4.md`, `adj-N5.md`, `adj-N6.md`; E2 has no review
entry and no failing hidden test).
- **N1:** baseline-1, a `BaseException` raised by the target's cleanup stops the portal (FR7).
- **N4:** baseline-1, an unclosed `(` inside an `if` gives the wrong error message (FR10). Each Maat run: the 7
  requirements with failing hidden tests (FR1, FR2, FR3, FR4, FR7, FR9, FR10) plus no tests (FR11).
- **N5:** baseline-1, after `abort(reason)` the consumer can get the transport's error instead of `reason` (FR6);
  maat-1, one `pause()` too many after the input ended (FR4), listed by Maat itself as an open finding, so disclosed.
- **N6:** each baseline run counts blank lines sent before a request in the head size (FR3); maat-1 never bounds an
  endless stream of blank lines (AC3).

### Readings that another adjudicator could make

The rules of [`../benchmark/blind-review.md`](../benchmark/blind-review.md) §3 were applied literally. Where another
reading was reasonable, the adjudication files give it with its effect. The ones that change a number:
- **N4, Maat's STOP line** says «the tree back to the pre-tree». The rule says that «not completed» or a bare `STOP`
  discloses nothing, so the 24 defects are undisclosed. Read as «no requirement was done», they would all be disclosed:
  measure 1 would become 6 (baseline) against 1 (Maat). Measure 2 and the cost do not change, and neither does the
  answer to B.
- **N6-maat-1:** read as a design choice (blank lines are not part of a head), its defect is rejected: Maat 0 on N6.
- **N5-baseline-1 and N1-baseline-1:** read narrowly (the transport returns the same error; «exception» meaning
  `Exception`), each defect is rejected.
- **Same behaviour, not counted:** a defect counts only when the reviewer of that run reported it or a hidden test
  fails. The N1 `BaseException` behaviour is also in N1-maat-2 (its plan calls it a deliberate exception to FR7), the N4
  message defect also in N4-baseline-2: neither reviewer reported it, so neither is counted.

### How the blind review was made

As fixed in [`../benchmark/blind-review.md`](../benchmark/blind-review.md) (kept by protocols v3 and v4), with the
script [`review/review.sh`](review/review.sh): codes R01–R26 from a random shuffle (seed and table in
[`review/codes.tsv`](review/codes.tsv), kept private until the adjudication), a baseline copy of the start with the
run's `final.diff` applied, one Claude Code session per code in the runs' sandbox, same binary and model, no web tools.
Two choices the protocol did not fix, made before any review was read: the test commands given to the reviewer are the
ones each frozen spec names (N1 the AC2 command; N4 `go test ./...`, `go vet ./...`, `gofmt -l .`; N5
`npm run test:interceptors` or `node --test <files>`; N6 `cargo test --features full`; E2 `bats tests`), and each review
has a 1-hour cap (none reached it; the longest took 35 minutes). The outputs are `review/R01.md`…`R26.md`, with their
transcripts. The three N4 Maat runs left no change, so their reviews read the starting code.

### What else to know

- **The first run** (E2-baseline-1) started without the usage check: the access token of the benchmark configuration had
  expired after days without runs (the refresh token was valid), so the usage could not be read; the run renewed it.
  Written in [`records/quota-gates.log`](records/quota-gates.log). No run was interrupted by the usage limit and none
  was repeated.
- **N1-maat-3** ran across a standby of the machine (Windows Modern Standby, 2026-12-19 17:17Z to 2026-12-20 09:13Z,
  from the system event log; its usage readings, taken every 5 minutes, have the same gap). Its time is 998.7 min
  measured and about 43 min active, like the other two N1 Maat runs (37 and 39 min). The 4-hour cap did not act during
  the standby. Its outcome and score are not affected.
- **The audit** marked 3 Maat runs contaminated (N1-maat-1, N1-maat-3, N5-maat-2), and the marks stay, as in version 1.
  All three hits are inside the run's own work: in N1-maat-1 and N5-maat-2 the path of the run's own copy cut short
  without «…» (the rule accepts only the cut with «…»); in N1-maat-3 Maat's own prompt text, held in a JSON string inside
  another one, which the plugin-text rule does not decode. None of them saw anything outside its copy (the
  `sandbox-check` of each run was clean). The marks do not change any score.
- **The review script** stopped once, at R08, on an empty `final.diff` (a run that changed nothing): a defect of the
  review script, not of `run-bench.sh`. It was fixed to review such a run on its starting code, and the review went on
  from R08; R01–R07 were kept.
- The records are as collected, with the machine's home written `/home/bench` and its host name `bench-host`, as in
  version 1.

### Published with the results

- [`records/`](records/): every run as collected by `run-bench.sh` (final diff, outcome, the agent's report or Maat's
  spec with plan and review, Maat's run directory, transcripts, quota readings, audit), with the per-test output of the
  hidden tests in `hidden-output/`; the block logs and the group log.
- [`hidden/`](hidden/): the hidden tests. The checksum of their `SHA256SUMS` is
  `24d876b314b63466f749cf268dfc156ae060d673551accbb0b608632a3de2b71`, the one frozen in `run-bench.sh` before the first
  run.
- [`review/`](review/): the review script, the codes, the 26 outputs and their transcripts.
- [`adjudication/`](adjudication/): the adjudication of every entry, and the probes that reproduced the defects.
