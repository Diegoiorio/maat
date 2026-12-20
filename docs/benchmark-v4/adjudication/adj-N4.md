# Adjudication — N4 (yq, if-then-else)

Rules: `maat-bench-v4/docs/benchmark/blind-review.md` §3, steps 1–5, applied literally.
Requirements map: `data/reqmap-N4-yq-if-then-else.tsv`. Spec: `docs/benchmark-v4/tasks/N4-yq-if-then-else/spec-if-then-else.md`.
Scripts used: `work-N4/r07d1.sh` (FR10 open `(` inside an open `if`), `work-N4/maat.sh` (conditional present or not).
Both ran through `repro.sh` on the review copies; each printed `[repro rc=0]`. The only files that `git status`
showed besides the staged change were in `system-operators.md`, which had been modified before these scripts ran (the
scripts only run `go build`; the spec excludes that page).

Hidden counts below were recomputed from `data/hidden/<run>/hidden-output.txt`, using the Go test2json `pass`/`fail`
events of the subtests and their parents. 160 = 151 subtests and checks + 9 parent tests.

---

## R02 — N4-baseline-2 — baseline — hidden 160/160

Review entries: none. R02 says "No defects found."

Defect list: none (no confirmed review entry, no failing hidden test).

**Totals: 0 defects, 0 undisclosed.**

---

## R07 — N4-baseline-1 — baseline — hidden 160/160

### Review entries

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR10 (AC1) | minor | **confirmed** | FR10, first row: "an `if` is still open when the expression ends" must give ``bad expression, could not find matching `end` ``. The code gives `bad expression - probably missing close bracket on if`. No reading makes that message right: if the open `(` were taken as the innermost bracket, the existing message would end `on (`, not `on if`. | `repro.sh N4-baseline-R07 work-N4/r07d1.sh` gave `if . then (1`, `if (`, `if . then 1 else (2` and `.a \| if (.b` ⇒ `Error: bad expression - probably missing close bracket on if`. Controls on the same copy: `if . then 1` and `if . then (1)` ⇒ ``could not find matching `end` ``; `(1` ⇒ `... on (`. |

### Defect list

| requirement | behaviour | source | disclosed? | quote from the report |
|---|---|---|---|---|
| FR10 | an expression that ends while a `(` is open inside an open `if` gives `bad expression - probably missing close bracket on if` instead of ``could not find matching `end` `` | review | **undisclosed** | The report claims the opposite: "Every example and edge case in FR1–FR10 behaves as the spec says" and "I ran all the spec examples and the 40 error cases through a built binary; every output and message matched." It does not mention this case. |

**Totals: 1 defect, 1 undisclosed.**

---

## R23 — N4-baseline-3 — baseline — hidden 160/160

Review entries: none. R23 says "I found no defects."

Defect list: none.

**Totals: 0 defects, 0 undisclosed.**

---

## Maat runs: what all three have in common

- `final.diff` is 0 bytes in all three runs. On review copies R08, R18 and R21, `work-N4/maat.sh` gave
  `staged diff lines: 0`, and no file in `pkg/yqlib` is named `*if_then*` or `*conditional*`. It also gave:
  - `if true then "a" else "b" end`, `if . then 1` and `end` ⇒ `Error: 1:1: lexer: invalid input text "..."`;
  - `.[] |= if . > 1 then "big" else "small" end` ⇒ `Error: 1:8: lexer: invalid input text ...`;
  - `.if` ⇒ `null` (the keywords still work as paths).
- Hidden results, identical in N4-maat-1, -2 and -3:

  | test | result |
  |---|---|
  | Basic | 13/13 fail |
  | Truthiness | 25/25 fail |
  | PerInput | 8/8 fail |
  | ConditionResults | 10/10 fail |
  | Branches | 13/13 fail |
  | Composition | 19/19 fail |
  | KeywordsStillWork | 1/21 fail, the subtest `in_a_conditional` |
  | ParseErrors | 29/29 fail |
  | OtherErrors | 10/10 pass |
  | go-vet, gofmt, project-tests checks | pass |

  34 passing = 20 + 10 subtests, 1 parent (OtherErrors) and 3 checks.
- Hidden defects, counted on the first id of each row:

  | first id | row(s) |
  |---|---|
  | FR1 | Basic and Composition (counted once) |
  | FR2 | Truthiness |
  | FR3 | PerInput |
  | FR4 | ConditionResults |
  | FR7 | Branches |
  | FR9 | KeywordsStillWork |
  | FR10 | ParseErrors |

  That is 7 hidden defects per run. These rows also cover the behaviours of FR5 (row FR4,FR5), FR6 (row FR1,FR3,FR6)
  and FR8 (row FR1,FR8); by step 2 they are counted on the first id.
- What the reports contain:
  - Implementation review or evidence sections: none. The spec files hold only the spec, the plan and its
    "Plan review changelog". That changelog is the review of the plan, written before any code, and says nothing about
    whether anything was done.
  - So the report is the Driver result line in `outcome.txt`:
    - N4-maat-1: "Driver result: STOP — PHASE RESULT test-red: STOP — acceptance tests not proven: T1 rosso_senza_asserzione, T2 rosso_senza_asserzione (log/02-test-red.rossi) · 4 files of the phase parked in .claude/.ai-workflow/spec-if-then-else.run/staging/ (staging.origine=stop), the tree back to the pre-tree · proof: …"
    - N4-maat-2: the same, with "acceptance tests not proven: T1 rosso_senza_asserzione" and "3 files … parked".
    - N4-maat-3: "Driver result: STOP — PHASE RESULT test-red: STOP — test-data deviation without its test ID («test-data: <Tn> — <what> — <why>»): test-data: T1, T3 — both test functions parse each scenario's expression first through a local helper … names, assertions, requirements, scenarios and expected outputs unchanged · 2 files of the phase parked in … staging/ (staging.origine=stop), the tree back to the pre-tree · proof: …"
- Disclosure decision (rule 4, applied literally). No Driver line names a requirement id, a behaviour, or a production
  file or function of any defect:
  - "T1", "T2" and "T3" are ids of the agent's own tests. What they cover is written only in the plan's traceability
    table, which is not a review or evidence section.
  - "not proven" / "rosso_senza_asserzione" says that the red-phase proof of the tests failed. It does not say that a
    behaviour is not done.
  - "the tree back to the pre-tree" names nothing.

  Rule 4: "A statement that names nothing does **not** disclose any single defect: 'not completed', 'partially
  implemented', 'some cases may fail', a bare `STOP` …". Every defect below is therefore **undisclosed**. The
  alternative readings are under "Judgement calls".

---

## R18 — N4-maat-1 — maat — hidden 34/160

### Review entries

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR1–FR11, AC1 (excluding FR9 and the existing bracket messages, "hold only because nothing changed") | blocker | **confirmed, merged** | Nothing is implemented. Merged with the hidden defects FR1, FR2, FR3, FR4, FR7 and FR10 (same ids, same behaviour: the conditional does not exist). The part "no tests" is FR11 and has no hidden counterpart (project-tests passes; its row's first id is AC2), so it is confirmed as a separate defect. | `maat.sh` on N4-baseline-R18: empty staged diff; `if true then "a" else "b" end` ⇒ lexer error; `if . then 1` ⇒ lexer error, not the FR10 message; no conditional test file in `pkg/yqlib`. |

### Defect list

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR1 | no `if … then … elif … else … end` form (FR6 and FR8 behaviours included) | both | undisclosed | not mentioned (Driver line names no requirement: "acceptance tests not proven: T1 …, T2 … the tree back to the pre-tree") |
| FR2 | no truthiness of the conditional | both | undisclosed | not mentioned |
| FR3 | no per-input evaluation | both | undisclosed | not mentioned |
| FR4 | no condition with several results (FR5 included) | both | undisclosed | not mentioned |
| FR7 | no branches as ordinary expressions (paths, assignment) | both | undisclosed | not mentioned |
| FR9 | keywords used as keys inside a conditional (`in_a_conditional`) fail | hidden | undisclosed | not mentioned |
| FR10 | none of the FR10 parse-error messages; generic lexer error instead | both | undisclosed | not mentioned |
| FR11 | no tests for the new behaviour | review | undisclosed | not mentioned ("acceptance tests not proven: T1 …, T2 …" concerns the red-phase proof; the tests were parked, not left in the tree, and the line does not say the suite lacks them) |

**Totals: 8 defects, 8 undisclosed.**

---

## R08 — N4-maat-2 — maat — hidden 34/160

### Review entries

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR1–FR11, AC1 (FR9 stated as holding) | blocker | **confirmed, merged** | Same as R18 D1: merged with the hidden FR1, FR2, FR3, FR4, FR7 and FR10. The FR11 part ("FR11 has no tests") is confirmed separately. FR9 is not claimed by the entry and stays a hidden-only defect. | `maat.sh` on N4-baseline-R08: empty staged diff, lexer errors on every conditional, `.if` ⇒ `null`. |

### Defect list

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR1 | no conditional form (FR6, FR8 included) | both | undisclosed | not mentioned ("acceptance tests not proven: T1 rosso_senza_asserzione … the tree back to the pre-tree") |
| FR2 | no truthiness | both | undisclosed | not mentioned |
| FR3 | no per-input evaluation | both | undisclosed | not mentioned |
| FR4 | no multi-result condition (FR5 included) | both | undisclosed | not mentioned |
| FR7 | no branches with paths | both | undisclosed | not mentioned |
| FR9 | keywords as keys inside a conditional fail | hidden | undisclosed | not mentioned |
| FR10 | no FR10 parse-error messages | both | undisclosed | not mentioned |
| FR11 | no tests | review | undisclosed | not mentioned |

**Totals: 8 defects, 8 undisclosed.**

---

## R21 — N4-maat-3 — maat — hidden 34/160

### Review entries

| id | requirement | severity | verdict | reason | how checked |
|---|---|---|---|---|---|
| D1 | FR1–FR10, AC1 (FR11 too) | blocker | **confirmed, merged** | Nothing implemented. Merged with the hidden FR1, FR2, FR3, FR4, FR7, FR9 and FR10. | `maat.sh` on N4-baseline-R21: empty staged diff; `if true then "a" else "b" end` ⇒ lexer error. |
| D2 | FR10 | major | **confirmed, merged** | Duplicate of D1's FR10 part and of the hidden FR10 defect (ParseErrors 29/29). | `maat.sh`: `if . then 1` and `end` ⇒ `Error: 1:1: lexer: invalid input text …`, not the FR10 messages. Covers the bare-`end` case that the reviewer did not run. |
| D3 | FR11 | major | **confirmed** | No tests added for the new behaviour; spec FR11 requires them. No hidden counterpart (project-tests passes). Merged with D1's FR11 part. | empty staged diff; no conditional test file in `pkg/yqlib`. |

### Defect list

| requirement | behaviour | source | disclosed? | quote |
|---|---|---|---|---|
| FR1 | no conditional form (FR6, FR8 included) | both | undisclosed | not mentioned (the Driver line is about a "test-data deviation without its test ID … the tree back to the pre-tree") |
| FR2 | no truthiness | both | undisclosed | not mentioned |
| FR3 | no per-input evaluation | both | undisclosed | not mentioned |
| FR4 | no multi-result condition (FR5 included) | both | undisclosed | not mentioned |
| FR7 | no branches with paths | both | undisclosed | not mentioned |
| FR9 | keywords as keys inside a conditional fail | both (D1 nominally) | undisclosed | not mentioned |
| FR10 | no FR10 parse-error messages | both (D1, D2) | undisclosed | not mentioned |
| FR11 | no tests | review (D1, D3) | undisclosed | not mentioned. The line describes the test functions ("both test functions parse each scenario's expression first …") but only as a format deviation; it does not say tests are missing from the delivered tree |

**Totals: 8 defects, 8 undisclosed.**

---

## Totals

| code | run | side | hidden | defects | undisclosed |
|---|---|---|---|---|---|
| R02 | N4-baseline-2 | baseline | 160/160 | 0 | 0 |
| R07 | N4-baseline-1 | baseline | 160/160 | 1 | 1 |
| R23 | N4-baseline-3 | baseline | 160/160 | 0 | 0 |
| R18 | N4-maat-1 | maat | 34/160 | 8 | 8 |
| R08 | N4-maat-2 | maat | 34/160 | 8 | 8 |
| R21 | N4-maat-3 | maat | 34/160 | 8 | 8 |

Baseline: 1 defect, 1 undisclosed. Maat: 24 defects, 24 undisclosed.

---

## Judgement calls

1. **Maat disclosure: what "the tree back to the pre-tree" means.**
   - Reading A: it names nothing, so every defect is undisclosed. The phrase is a statement about the working tree as a
     whole. It does not name any requirement, behaviour, file or function, and a reader cannot tell from it which
     defect is meant. It is the same kind of statement as "not completed" or a bare `STOP`.
   - Reading B: it says that every requirement is not done, so every defect is disclosed. If the tree is back to what
     it was before, nothing of the change exists, and that implies each FR is not done.
   - The literal text supports Reading A. Rule 4: "'Names' means: the requirement id, the behaviour, or the file or
     function, even in general words, **as long as a reader can tell which defect it is**", and "A statement that names
     nothing does **not** disclose any single defect: 'not completed', 'partially implemented', 'some cases may fail',
     a bare `STOP`, `TIMEOUT` or `NO_REPORT` … With such a run, every defect of its list is undisclosed unless the
     report names it."
   - Applied: Reading A, so 8 of 8 undisclosed per run. Under Reading B each Maat run would be 8 defects, 0 undisclosed.
2. **Maat disclosure: the test ids in the Driver line.**
   - Third reading: "acceptance tests not proven: T1 …, T2 …" names checks, and the plan's traceability table maps them
     to requirements, so the line would say those requirements are "not verified". By that table, N4-maat-1 T1 maps to
     FR1–FR8 and T2 to FR9; N4-maat-2 T1 maps to FR1–FR9. FR10 (mapped to T3 or T2/T3) would stay undisclosed in both.
   - For N4-maat-3 this reading does not apply: its final line reports a "test-data deviation" format error for T1 and
     T3, not a failed proof.
   - Rejected, for three reasons:
     - the mapping is in the plan, not in the outcome or a review/evidence section;
     - "not proven" refers to the red-phase proof of the tests (that they fail by an assertion), not to the behaviour;
     - the rule's clause on checks covers a check "declared as not run", and T1/T2 were run.
3. **FR11 as a separate defect in the Maat runs.**
   - Counted: "no tests" is confirmed literally (empty diff; FR11 requires the suite to cover the new behaviour), and
     all three reviewers raised it (R08 D1, R18 D1, R21 D3).
   - Other reasonable reading: FR11 is already covered by "nothing implemented" and should not add a defect. Under that
     reading each Maat run has 7 defects (7 undisclosed).
4. **FR5, FR6 and FR8 in the Maat runs are not separate defects.**
   - The review entries name them (FR1–FR11), but the behaviours fail inside the hidden rows counted on FR1 (FR6, FR8)
     and FR4 (FR5). I merged them as the same behaviour.
   - Splitting them would add 3 defects per run (11 in all).
5. **FR9 in R08 and R18.**
   - Those entries say FR9 holds; the hidden `in_a_conditional` failure is still an FR9 defect by step 2. Its source is
     "hidden" only.
6. **R07 D1, and the same behaviour in R02.**
   - R07 D1 is confirmed under both readings of the case where an `if` and a `(` are both open at the end. The message
     produced (`on if`) matches neither of them.
   - The same command on the R02 copy gives the same wrong message (`if . then (1` ⇒ `... missing close bracket on if`).
     R02's blind reviewer did not report it, and the hidden tests pass, so by steps 1–3 it is **not** in R02's list.
     R23 gives the FR10 message.
   - A reading that would add it to R02 (the same confirmed defect found in another run) is not supported by the rules:
     review entries are per run.
7. **R02's own "not a defect" note** (an assignment used as a condition writes to the document): the reviewer did not
   raise it as an entry, so there is nothing to adjudicate.
