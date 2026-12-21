# Updating Maat: what changes from one version to the next

Most recent first. The commands are in the [README](../README.md#updating-to-a-new-version); the full list of changes is in
[`CHANGELOG.md`](../CHANGELOG.md). «Above» refers to the sections of the README.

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
