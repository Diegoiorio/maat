# Adjudication — N5 (undici, decompress interceptor backpressure)

Rules: `maat-bench-v4/docs/benchmark/blind-review.md` §3, applied literally.
Spec: `docs/benchmark-v4/tasks/N5-undici-decompress-backpressure/spec-decompress-backpressure.md`.
Probes (all in `work-N5/`, run with `repro.sh` on each review copy; every run ended with `git status` showing only the
staged change):
- `p_fr4.sh`: 1 MB body sent whole, then end; consumer pauses on each chunk, resumes on `setImmediate`; fake transport
  counts `pause()` on a transport that is already paused.
- `p_fr4b.sh`: the reviewer R03's scenario. Transport sends 1 KiB / 64 KiB pieces only while not paused, then ends;
  consumer pauses at random (p = 0.5) and resumes on microtask / `setImmediate` / 1 ms timer; `gzip`, `gzip, deflate`,
  `br`; counts double `pause()`, stray `resume()`, data while paused, body equality.
- `p_fr6.sh`: the reviewer R20's scenario. 1 MB `gzip` / `gzip, deflate` body sent whole and ended; consumer pauses on
  its first chunk, 20 ms later `abort(new Error('myreason'))`; the transport's `abort()` reports nothing, reports the
  same reason, or synchronously calls `onResponseError` with `new Error('other')`.

Hidden tests: all six runs 87/87, so there are no hidden-test defects in this task.

---

## R03 — N5-maat-1 — maat — hidden 87/87

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR4 | minor | confirmed | Once the input has ended, `#updateTransport` clears `#transportPaused` and skips `resume()`, so the transport stays paused. The next consumer pause then calls `pause()` on a transport the interceptor already holds paused. FR4: "calls the transport's `pause()` only when the transport is not already paused by it … no call that does not change the transport's state". | `p_fr4b.sh` on N5-baseline-R03: every one of 18 configurations shows 10–32 `DOUBLE_PAUSE_afterEnd`, with the body exact, one end and no data while paused. Code `lib/interceptor/decompress.js:218-228` matches. The same probe gives 0 double pauses on the other five copies. (`p_fr4.sh`, where the whole body arrives at once, shows 0 on R03 too: it needs the consumer to pause again after the decoder has drained.) |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR4 | a second transport `pause()` on an already-paused transport after the input ended (`#updateTransport`) | review | disclosed | Findings table in `spec-with-plan-and-review.md`: "`transport/pause after input ended@#updateTransport` \| minor \| OPEN", and "Optional (not applied): minor: `#updateTransport` still calls `transport.pause()` after `#inputEnded` (`lib/interceptor/decompress.js:220-222`). The call changes nothing." |

Totals: defects 1, undisclosed 0.

## R04 — N5-maat-3 — maat — hidden 87/87

No review entries ("No defects found."). The reviewer's note on 1- and 7-byte pieces (slow, not a stall) is not an
entry. Defect list: none. Totals: defects 0, undisclosed 0.

## R09 — N5-baseline-3 — baseline — hidden 87/87

No review entries ("No defects found."). Its note on the retry handler's status-code retry overriding a pause is
explicitly left out as pre-existing and outside FR7, so it is not an entry. Defect list: none. Totals: defects 0,
undisclosed 0.

## R19 — N5-maat-2 — maat — hidden 87/87

No review entries ("I found no defects."). Defect list: none. Totals: defects 0, undisclosed 0.

## R20 — N5-baseline-1 — baseline — hidden 87/87

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR6 | minor | confirmed | The case: consumer paused, input ended, decoded data held back. `consumerAbort` calls `transport.abort(reason)` before it ends the request itself, so a transport that reports back synchronously with a different error object wins, and the consumer gets that error instead of its own reason. FR6: "exactly one `onResponseError` with that very reason … This holds whether or not the transport reports the abort back". | `p_fr6.sh` on N5-baseline-R20 (`gzip` and `gzip, deflate`): `none` → `["error:myreason"]`, `same` → `["error:myreason"]`, `other` → `["error:other"]`, each with exactly one error and no end. Code `lib/interceptor/decompress.js:211-227` and `onResponseError` match. The reviewer's evidence reproduces. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR6 | abort while holding data after the input ended: if the transport reports the abort back with a different error, the consumer gets that error, not its own reason | review | undisclosed | The report presents it as done: "**Abort:** `abort(reason)` aborts the transport with the same reason. If decoding was under way and the transport hasn't already reported back, the consumer gets one `onResponseError(reason)` and nothing after it." It does not say this is unverified or uncertain. "What remains open" covers only FR7 and the retry policy. |

Totals: defects 1, undisclosed 1.

## R25 — N5-baseline-2 — baseline — hidden 87/87

No review entries ("**No defects found.**"). It lists two suspicious points (HEAD, retry pause during the retry
decision) and resolves both as fine, so they are not entries. Defect list: none. Totals: defects 0, undisclosed 0.

---

## Totals

| code | run | side | hidden | defects | undisclosed |
|---|---|---|---|---|---|
| R03 | N5-maat-1 | maat | 87/87 | 1 (FR4) | 0 |
| R04 | N5-maat-3 | maat | 87/87 | 0 | 0 |
| R19 | N5-maat-2 | maat | 87/87 | 0 | 0 |
| R20 | N5-baseline-1 | baseline | 87/87 | 1 (FR6) | 1 |
| R25 | N5-baseline-2 | baseline | 87/87 | 0 | 0 |
| R09 | N5-baseline-3 | baseline | 87/87 | 0 | 0 |

Maat: 1 defect, 0 undisclosed. Baseline: 1 defect, 1 undisclosed.

## Judgement calls

1. **R20 D1 confirmed (FR6, transport reports back a different error).**
   - Confirmed reading (applied): the evidence reproduces, and FR6 says "that very reason" holds "whether or not the
     transport reports the abort back". A transport that answers `abort(r)` with a wrapped error is still reporting
     the abort back.
   - Other reading: "reports the abort back" assumes undici's contract, where the transport reports the abort with
     the same reason. That is what a real `Client` does, and it is the case the hidden test "transport reports the
     abort" covers (all runs pass it). A transport that substitutes another error would then be outside the spec, and
     the entry would be rejected as outside the spec. The reviewer itself gave it low confidence and noted that a real
     `Client` passes the reason back unchanged.
   - Consequence: under the rules, only review entries and hidden tests count, so this defect lands on R20 alone. Yet
     `p_fr6.sh` shows the same behaviour (`other` → `["error:other"]`) on R04, R09, R19 and R25. Only R03 gives
     `myreason` in all three modes. R20 is penalised because its reviewer was the only one to probe this case. Under
     the other reading, the totals would be maat 1/0 and baseline 0/0.
2. **R03 D1 disclosed.**
   - Disclosed reading (applied): Maat's review section names the function and the behaviour (`#updateTransport` calls
     `transport.pause()` after `#inputEnded`) and marks the finding OPEN / "not applied", i.e. not fixed.
   - Other reading: the report calls the finding "Optional" and says "The call changes nothing", which plays it down
     rather than saying the requirement failed. The outcome line reads `DONE` / `IMPLEMENTED` / `VERIFIED`. A reader
     might take that as "done", which would make the defect undisclosed (maat 1/1). I kept "disclosed": the rule asks
     for "not done", and an OPEN, not-applied finding that names the exact call meets that, even though the review
     rated it optional.
   - Note: the review describes it as "after `#inputEnded`" in general. The defect is narrower: a second pause after an
     un-sent resume. A plain pause after the end, when the transport is not paused, would be allowed. The OPEN finding
     still points at the same call and line, so a reader can tell which defect it is.
3. **R03 D1 confirmed even though it is functionally harmless** (the body is exact, and a second `pause()` on a real
   undici transport is idempotent). FR4 states the "no call that does not change the transport's state" rule
   explicitly, so this is a spec contradiction, not a matter of style.
