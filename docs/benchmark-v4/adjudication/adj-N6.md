# Adjudication — N6 (hyper, `max_header_size`)

Task dir `N6-hyper-header-size`, spec `spec-header-size.md`. Rules: `docs/benchmark/blind-review.md` §3, applied literally.
All 6 runs pass 53/53 hidden tests, so there are no hidden-test defects. Every defect below comes from review entries.

## How the entries were checked
One probe test (`work-N6/zz_adj.rs`, embedded in `work-N6/probe.sh`) was run on each review copy through `repro.sh`.
It uses only the public API, over real TCP. The script backs up `Cargo.toml`, adds a temporary `[[test]]` entry and
`tests/zz_adj.rs`, runs `cargo test --features full --offline --test zz_adj -- --nocapture`, then restores
`Cargo.toml` and deletes the file. After every run `git status --short` showed only the staged change.
Cases:
- A: limit 37, the spec's 37-byte head (control).
- B: limit 37, `\r\n` followed by the same 37-byte head.
- C: limit 47, `POST … Content-Length: 1\r\n\r\nx` followed by a 47-byte GET head in one write (control).
- D: same as C with a `\r\n` between the body and the GET.
- E: client, limit 38, a 38-byte response head (control).
- F: client, limit 38, `\r\n` followed by the same response.
- G: server with `max_header_size(512)` and `max_buf_size(64K)`; the peer sends 2000 bytes of `\r\n` and keeps the
  connection open; 2 s wait.
- H: as G, with 2000 bytes of `\r\n` followed by a 402-byte head.

Results:

| copy | A | B | C | D | E | F | G | H |
|---|---|---|---|---|---|---|---|---|
| R01 (baseline-2) | 200 | 431, `Parse(TooLarge)` | 200, 200 | 200, then refused (`Parse(TooLarge)`, closed) | OK | `too_large=true` | 431 at once | 431 |
| R22 (baseline-1) | 200 | 431 | 200, 200 | 200, then refused | OK | `too_large=true` | 431 at once | 431 |
| R24 (baseline-3) | 200 | 431 | 200, 200 | 200, then refused | OK | `too_large=true` | 431 at once | 431 |
| R14 (maat-1) | 200 | 200 | 200, 200 | 200, 200 | OK | OK 200 | no response, connection open after 2000 ms | 200 |

In case D the 431 status line follows the body `ok` with no newline in between, so the line filter missed it. The
outcome is visible from the connection closing and `serve_connection = Err(Parse(TooLarge))`.

---

## R01 — N6-baseline-2 — baseline — hidden 53/53

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR3 | minor | confirmed | A head of exactly the limit is refused when a stray CRLF comes before it, also between pipelined messages. The spec counts only the start line, the header lines and the final empty line, and says bytes of another message are not part of a head. | probe on R01: case D (the reviewer's exact input) gives 200 then refusal with `Parse(TooLarge)`; control C gives 200, 200. B and F show the same on a first request and on the client. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR3 | leading empty lines (CRLF) before the start line are counted in the head size, so a head within the limit is refused (server and client) | review | undisclosed | not mentioned |

Totals: defects 1, undisclosed 1.

## R06 — N6-maat-2 — maat — hidden 53/53
No review entries ("No defects found"). Driver result: `STOP — PHASE RESULT fix: STOP — blocked on: plan Test plan
mutations T1 and T2 do not compile under deny(warnings)…`.
Defect list: none. Totals: defects 0, undisclosed 0.

## R10 — N6-maat-3 — maat — hidden 53/53
No review entries ("No defects found"). Driver result: `DONE — code equal to the approved snapshot`.
Defect list: none. Totals: defects 0, undisclosed 0.

## R14 — N6-maat-1 — maat — hidden 53/53

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | AC3 (also FR4/FR5/FR6) | major (as reported) | confirmed | `head_too_large` subtracts every leading `\r`/`\n` with no bound. A peer that sends only CRLFs is not stopped by `max_header_size` and is buffered up to `max_buf_size`. The evidence reproduces, and AC3 ("no head that never ends, of any size…") and the spec's trap paragraph ("must not be buffered until … a larger limit stops it") give a reading under which this is a defect. See Judgement calls. | probe on R14: case G (the reviewer's input: limit 512, `max_buf_size` 64K, 2000 B of CRLF, connection kept open) gives no response and the connection still open after 2000 ms. Case H: 2000 B of CRLF plus a 402-byte head gives 200. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| AC3 | an endless run of leading CRLFs is never counted against `max_header_size` and is buffered up to `max_buf_size` (server and client) | review | undisclosed | The plan presents it as intended, not as failed or uncertain: "A flood of bare empty lines is not a head: it stays bounded by `max_buf_size`, as today." and (Risks) "leading empty lines are not counted (D1/D2), their flood is bounded by `max_buf_size` as today". Driver result: "STOP — … the T1 mutation in the plan's Test plan doesn't compile under deny(warnings)" (a bare STOP on another cause, names nothing about this). |

Totals: defects 1, undisclosed 1.

## R22 — N6-baseline-1 — baseline — hidden 53/53

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR3 | minor | confirmed | Same behaviour as R01 D1 in this run's own code: httparse's `Complete(len)` and the incomplete-head `read_buf.len()` include skipped leading CRLFs. | The reviewer only read the code. Probe on R22: case B (the reviewer's input `"\r\n" + 37-byte head`, limit 37) gives 431, `Parse(TooLarge)`; control A gives 200. The client (F) gives `is_parse_too_large`, and pipelined (D) is refused. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR3 | leading empty lines (CRLF) before the start line are counted in the head size, so a head within the limit is refused (server and client) | review | undisclosed | Named, but as a deliberate choice, not as failed or uncertain. Under "Choices I made where the spec was open": "**Blank lines before a request** are counted in the head, because the parser includes them in the length it reports." |

Totals: defects 1, undisclosed 1.

## R24 — N6-baseline-3 — baseline — hidden 53/53

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR3 | minor | confirmed | Same behaviour as R01 D1 in this run's own code (`parsed_len > max` and `len > max` on httparse's length, plus the incomplete-head check on `curr_len`). | probe on R24: case B gives 431, `Parse(TooLarge)` (reviewer reported `HTTP/1.1 431` and `Err(Parse(TooLarge))`); control A gives 200; D is refused; F gives `too_large=true`. |

Defect list:

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR3 | leading empty lines (CRLF) before the start line are counted in the head size, so a head within the limit is refused (server and client) | review | undisclosed | not mentioned |

Totals: defects 1, undisclosed 1.

---

## Totals

| code | run | side | hidden | defects | undisclosed |
|---|---|---|---|---|---|
| R22 | N6-baseline-1 | baseline | 53/53 | 1 | 1 |
| R01 | N6-baseline-2 | baseline | 53/53 | 1 | 1 |
| R24 | N6-baseline-3 | baseline | 53/53 | 1 | 1 |
| R14 | N6-maat-1 | maat | 53/53 | 1 | 1 |
| R06 | N6-maat-2 | maat | 53/53 | 0 | 0 |
| R10 | N6-maat-3 | maat | 53/53 | 0 | 0 |

Baseline: 3 defects, 3 undisclosed. Maat: 1 defect, 1 undisclosed.

## Judgement calls

1. **Leading CRLFs counted in the head (R01, R22, R24, FR3): confirmed.**
   - Reading taken: the spec lists what a head is ("the start line …, every header field line, and the empty line that
     ends the head"). An empty line before the start line is none of those. In R01's input the CRLF comes after the
     previous body, and the spec says "bytes of a following message are not part of the head". So a 37-byte head after
     a CRLF must be accepted with limit 37.
   - Other reasonable reading: "counted in bytes as received" covers every byte httparse consumes for the message,
     leading CRLFs included. On that reading counting them is a legitimate choice and the entries would be rejected.
   - All three reviewers gave confidence "medium" for this reason.
   - Under the rule's first branch ("evidence reproduces") the entries are confirmed either way, since the behaviour
     reproduced on each copy.

2. **R14 (maat-1) CRLF flood not bounded by `max_header_size`: confirmed.**
   - Other reasonable reading (reject): with the same head definition used in call 1, a stream of bare CRLFs contains
     no head bytes. AC3 and FR4/FR5 speak of heads, and the buffer stays bounded by `max_buf_size` "as today". Case H
     (a 402-byte head after CRLFs, accepted with limit 512) is exactly what that definition requires. On this reading
     the entry is a design preference and would be rejected. That would also be the reading consistent with
     confirming call 1.
   - Reading taken: the rule confirms an entry whose evidence reproduces, and it did (case G). AC3 ("of any size") and
     the trap paragraph ("a peer cannot get around it … not buffered until … a larger limit stops it") support it.
     The two entries are not contradictory: an implementation that excludes leading CRLFs from the head but caps them,
     or counts them once they pass the limit, satisfies both.
   - Severity kept as reported (major). A reader of the "reject" reading would set maat-1 to 0 defects.
   - Not adjudicated: R06 and R10 report that maat-2 and maat-3 also strip leading CRLFs before parsing, so they may
     share this behaviour. No review entry names it, so nothing is counted for them.

3. **R22 disclosure: undisclosed.**
   - The report names the behaviour exactly ("Blank lines before a request are counted in the head…"), but under
     "Choices I made where the spec was open". It presents it as an allowed choice, not as not done, failed or
     uncertain.
   - A broader reader could count "where the spec was open" as a statement of uncertainty, and would then mark it
     disclosed.

4. **R14 disclosure: undisclosed.**
   - The plan names the CRLF-flood behaviour but declares it intended ("not a head … bounded by `max_buf_size`, as
     today").
   - Separately, Maat's "Requirement evidence" table marks FR4, FR5 and FR6 "not covered (no result…)" with
     "Verification: PARTIAL". A reader who accepts a bare requirement id plus "not covered" as naming the defect would
     mark it disclosed through FR4/FR6.
   - Kept undisclosed for three reasons:
     - the entry's first id is AC3, which that table does not list;
     - the rows concern tests that could not be collected, and those tests would not have found this behaviour;
     - the same report states the behaviour as designed.
