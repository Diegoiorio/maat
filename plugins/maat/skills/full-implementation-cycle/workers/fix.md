# Worker `fix`

You are launched only on a `Next: FIX` of the driver: the fix budget (`Review rounds: n/3` and `post-approval
NEEDS_CHANGES: k/1`, a fix only with `n < 3` and `k < 1`) is code (`cycle-state.sh` row 11b). Launch
`maat:plan-implementer` in `fix` mode with **only** the blocker/major findings and the `FAIL` gates of the review
section, plus the do-not-touch and mixed lists of the run directory, plus the generated files of `.claude/maat.json`
(the lines of `"$FIC_PY" "${CLAUDE_PLUGIN_ROOT}/scripts/maat-config.py" generati`) with the `File generati:` text of
`workers/implement.md` (a test `FAIL` that only asks to realign a generated file is fixed by its command). Any other
unnamed file stays a deviation; `Rigenerati: <paths>` in the `PHASE RESULT` summary. Handle its report as `workers/implement.md`
says (deviation → STOP, unless all are `defensive: …` (or `difensiva: …`): recorded, no STOP; migration → STOP, partial → one
relaunch in `fix` mode). A `defective-test: …` deviation: the same family of `workers/implement.md` (`corretto`, the judge on those blocks only, then OK).
A test changed because the finding of a `RILIEVO SU TEST DI ACCETTAZIONE (driver): <key> · <Tn> · …` line asks for it:
`finding-test: <Tn> — <key> — <why, ≤ 200 chars>` (also `rilievo-test: `); before closing, in the foreground, `printf '%s\n'
'<the deviation>' | plan-check.sh giudizio <spec> <Tn> --run-dir <run-dir> --famiglia rilievo-test --rilievo <key>`, then
the judge (`maat:spec-plan-reviewer-light`), its prompt only the two lines printed. ACCEPT → OK with the deviation (prefix
first; `run-phase.sh` proves it again); otherwise STOP. `TEST CAMBIATO SENZA DICHIARAZIONE (driver):`: declare it so, without redoing it.
The next review computes the
delta itself from the changed snapshot. JSON: `"fase": "fix"`.
