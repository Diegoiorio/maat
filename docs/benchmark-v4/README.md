# Maat benchmark, version 4

**Status: frozen; the runs have not started.**

This folder applies [`../BENCHMARK-PROTOCOL-v4.md`](../BENCHMARK-PROTOCOL-v4.md). It measures Maat **1.9.8** against
Claude Code alone. [`SHA256SUMS`](SHA256SUMS) holds the checksums of everything frozen:
- the protocol;
- the run script [`run-bench.sh`](run-bench.sh), its test [`run-bench.test.sh`](run-bench.test.sh) and the baseline
  prompt [`baseline-prompt.txt`](baseline-prompt.txt);
- every file of the 5 task folders under [`tasks/`](tasks/).

No Claude session has been run on any of these tasks, by either side, in this benchmark or in the development of Maat.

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

None yet.
