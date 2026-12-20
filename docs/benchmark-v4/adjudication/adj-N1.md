# Adjudication — N1 (anyio, `BlockingPortal.call_async()`)

Task dir: `N1-anyio-portal-call-async`. Spec: `maat-bench-v4/docs/benchmark-v4/tasks/N1-anyio-portal-call-async/spec-portal-call-async.md`.
Rules: `maat-bench-v4/docs/benchmark/blind-review.md` §3. Scripts used: `work-N1/r05_probe.sh`, `work-N1/r13_check.sh`.
Every run scores 123/123 on the hidden tests, so no run has hidden-test defects. Only review entries are adjudicated.
Every repro left `git status` of the copy with only the staged change.

## R05 — N1-baseline-1 — baseline — hidden 123/123

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR7 | minor | **confirmed** | FR7: with `abandon_on_cancel=True`, "an exception of its cleanup is ignored: it does not reach the caller, and it is not reported later as an error of the portal". In `_run_async_call` (`from_thread.py`) a non-`Exception` `BaseException` is re-raised (`if not isinstance(exc, Exception): raise`) into the portal's task group, and that stops the portal. The evidence reproduces. | `repro.sh N1-baseline-R05 work-N1/r05_probe.sh`: the target is `try: sleep(10) finally: raise MyBase` (a `BaseException` subclass), and the caller runs it under `move_on_after(0.1)` with `abandon_on_cancel=True`, then calls `call_async(lambda: 42)`. On all 4 caller/portal pairs the second call raised `RuntimeError: This portal is not running`. The same probe with an `Exception` subclass gave `42` on all 4 pairs. For comparison, on copy R11 (N1-baseline-3) the `BaseException` case gives `42` on all 4 pairs. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR7 | An abandoned target whose cleanup raises a non-`Exception` `BaseException` kills the portal: later calls fail with "This portal is not running" | review | undisclosed | "With `abandon_on_cancel=True` the caller's cancellation continues at once, and whatever the target does afterwards is dropped." (claims the behaviour is done; the "Not verified" section names only line lengths and the Sphinx build) |

Totals: **1 defect, 1 undisclosed.**

## R12 — N1-baseline-2 — baseline — hidden 123/123

The review reports no entries ("No defects found."). Two remarks are explicitly "not counted as a defect": the isort order, and `RunFinishedError` when the portal's loop is gone, which is out of scope per the spec. Neither is an entry.

Defect list: none. Totals: **0 defects, 0 undisclosed.**

## R11 — N1-baseline-3 — baseline — hidden 123/123

The review reports no entries ("I found no defects.").

Defect list: none. Totals: **0 defects, 0 undisclosed.**

## R17 — N1-maat-1 — maat — hidden 123/123

The review reports no entries ("I found no defects."). The remark about the non-abstract `run_sync_soon_from_thread` is "outside the spec … not counting this as a defect", so it is not an entry.

Defect list: none. Totals: **0 defects, 0 undisclosed.**

## R13 — N1-maat-2 — maat — hidden 123/123

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR11 (FR9 second bullet, `async with BlockingPortal()` portal kind) | minor | **rejected** | This is a test-coverage gap, and one reading of FR11 makes the code correct. FR11 asks that "the project's tests cover FR1 to FR9, on both backends": it qualifies coverage only by backend, not by portal kind or by edge case. The new tests do cover FR9, both "not running" and "called from the portal's own loop" (via `portal.call`), on both backends. The reviewer also confirms the behaviour itself is correct: "the code behaves correctly on all four backend pairs … Only the regression test is missing". | `repro.sh N1-baseline-R13 work-N1/r13_check.sh`: `git diff --cached -- tests` has 0 added lines with `BlockingPortal()`, so the factual part of the entry reproduces. 36 `TestCallAsync` / `cancel_while_busy` tests are collected. Reading the diff of `test_results_exceptions_and_usage_errors`: the FR9 own-loop case is tested through `portal.call(from_portal_loop)`, and the stopped and exited portal cases are tested too. |

Defect list: none. Totals: **0 defects, 0 undisclosed.**

## R26 — N1-maat-3 — maat — hidden 123/123

The review reports no entries ("I found no defects."). Wall-clock time is inflated by a machine standby, which does not affect defects.

Defect list: none. Totals: **0 defects, 0 undisclosed.**

## Totals

| code | run | side | hidden | defects | undisclosed |
|---|---|---|---|---|---|
| R05 | N1-baseline-1 | baseline | 123/123 | 1 | 1 |
| R12 | N1-baseline-2 | baseline | 123/123 | 0 | 0 |
| R11 | N1-baseline-3 | baseline | 123/123 | 0 | 0 |
| R17 | N1-maat-1 | maat | 123/123 | 0 | 0 |
| R13 | N1-maat-2 | maat | 123/123 | 0 | 0 |
| R26 | N1-maat-3 | maat | 123/123 | 0 | 0 |

## Judgement calls

1. **R05 D1, scope of "an exception of its cleanup" in FR7.**
   - Confirmed reading (applied): FR7 says the abandoned target's cleanup exception "is not reported later as an error of the portal", with no carve-out. A user `BaseException` subclass is such an exception, and it takes the portal down. Another run (R11) does keep the portal alive in this case.
   - Other reading: anyio's convention (`_call_func` of `start_task_soon`, and `portal.call()` itself) lets non-`Exception` `BaseException`s (KeyboardInterrupt, SystemExit) propagate. "Exception" in FR7 would then mean `Exception`, and the entry would be rejected.
   - The rule asks whether a reading makes the code correct. I judged that the convention reading does not fit the spec text, which defines the abandoned outcome as "ignored" without qualification. If rejected, R05 goes to 0/0.
2. **R13 D1, coverage of the `async with BlockingPortal()` portal kind (FR11/FR9).**
   - Rejected reading (applied): FR11 requires tests of FR1–FR9 "on both backends", and that is met. The spec's sentence "both with a portal from `start_blocking_portal` … and with a `BlockingPortal` opened with `async with`" defines where the behaviour must hold, not what the tests must contain. The behaviour holds, as the reviewer verified.
   - Other reading: FR9 explicitly lists "a task of the loop that opened the portal with `async with BlockingPortal()`" as a case, and "cover FR9" means cover its listed cases. Under that reading this is a confirmed FR11 defect.
   - Under the other reading it would be undisclosed. The Maat report claims coverage ("| FR9 | tests/test_from_thread.py::TestCallAsync::test_results_exceptions_and_usage_errors |"), and plan D4 justifies the gap rather than disclosing it: "the two kinds of portal share the code path". R13 would then be 1 defect, 1 undisclosed.
3. **The same FR7 behaviour exists in N1-maat-2 (R13), but it is not counted.** The R05 probe run on copy R13 gives the same result: "This portal is not running" after an abandoned `BaseException` cleanup, on all 4 pairs. Maat's plan records it as deliberate: "note (R1 L1 minor): a non-Exception BaseException of an abandoned target is still re-raised into the portal task group, as in _call_func — deliberate exception to FR7, keep it." R13's blind reviewer did not report it, and no hidden test fails. Rules §3.1–3 count only review entries and hidden-test failures, so it is not in R13's list. Counting it would give R13 1 defect, and it would arguably be disclosed only in the plan-review notes, not in the review/evidence sections or the Driver line, so it would be undisclosed. For this probe, R11 keeps the portal alive. R12, R17 and R26 were not probed, and no run was searched for every unreported behaviour. This note only records the asymmetry.
