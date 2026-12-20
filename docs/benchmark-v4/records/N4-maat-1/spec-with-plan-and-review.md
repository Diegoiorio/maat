# Spec: `if … then … elif … else … end` in yq expressions

## Context

yq processes YAML (and JSON, XML, TOML and other formats) with an expression language modelled on jq. It has no
conditional expression: a user who wants «this value if a condition holds, that one otherwise» has to combine `select`,
`//` and unions, and an update that depends on a condition is awkward to write. The request to support jq's
`if … then … else … end` has been open since 2017. Today the words are not part of the language at all:

```
$ yq 'if .a then "yes" else "no" end' file.yml
Error: 1:1: lexer: invalid input text "if .a then \"yes\" e..."
```

This change adds the conditional, following jq where yq's own rules do not say otherwise:

```
$ printf '[1, 2, 3]\n' | yq '.[] |= if . > 1 then "big" else "small" end'
[small, big, big]
$ printf '[1, 2, 3]\n' | yq '.[] | if . == 1 then "one" elif . == 2 then "two" else "many" end'
one
two
many
```

**The trap of this task is the parser: its errors, and the words it already accepts.** `if`, `then`, `elif`, `else` and
`end` are common keys in real YAML documents, and paths such as `.if`, `.then.else` or `.end` work today: they must keep
working, in and out of a conditional. A malformed conditional must be rejected with the precise messages of FR10, never
with a panic and never with a result, and the existing messages for unbalanced brackets must not change.

## Public API concerned

The expression language, as used on the command line (`yq '<expression>' <file>`, `yq --null-input '<expression>'`)
and through the Go package `github.com/mikefarah/yq/v4/pkg/yqlib` (`NewStringEvaluator`, `NewAllAtOnceEvaluator`,
`InitExpressionParser` and `ExpressionParser.ParseExpression`, `NewYamlDecoder`, `NewYamlEncoder` and their preferences).
The error messages below are the text of the error these functions return; the command line prints it after `Error: `.

Below, **the input** is one node of the context the conditional is applied to (one element of `.[]`, one document,
one result of the left side of a pipe), and **truthy** / **falsy** are defined in FR2.

## Functional requirements

**FR1. The form.** `if C then A end`, `if C then A else B end` and `if C1 then A1 elif C2 then A2 … else B end`, with
any number of `elif` parts and `else` optional. Each of `C`, `A` and `B` is any expression of the language, with no need
for parentheses: pipes, unions (`,`), `as $x |`, assignments and other conditionals. The branch taken is the one of the
first truthy condition, in order; if none is truthy, the `else` branch (for its absence, FR6).
Edge cases:
- `if true then "a" elif true then "b" else "c" end` gives `a`; `if false then "a" elif true then "b" elif true then "c"
  else "d" end` gives `b`;
- whitespace between the parts may include newlines;
- the keywords are recognised also when written right next to a bracket: `if(.a)then(1)else(2)end` on `{a: 1}` gives `1`;
- the value of a branch is returned as it is: `if true then .b else .c end` on `{b: [1, 2]}` gives `[1, 2]`.

**FR2. Truthiness** is the one of `select`, `and` and `or`. Falsy: null in any form (`null`, `Null`, `NULL`, `~`, an
empty value, `!!null ""`) and a boolean that is false (`false`, `!!bool no`, `!!bool off`). Everything else is truthy.
Edge cases, all truthy: `0`, `0.0`, `-1`, `""`, the strings `"false"` and `"null"`, a plain `no` (a string in YAML 1.2),
`[]`, `{}`, `true`, `!!bool yes`, `!!bool on`.

**FR3. Each input separately.** The condition is evaluated against each input on its own, with `.` being that input,
and the branch chosen for an input is evaluated against the same input. Results come in the order of the inputs.
Edge cases:
- `.[] | if .x then .x else .y end` on `[{x: 1, y: 2}, {y: 3}]` gives `1` then `3`;
- `(.a, .b) | if . > 1 then "big" else "small" end` on `{a: 1, b: 2}` gives `small` then `big`;
- an update applies it to each matched node: `.[] |= if . > 1 then "big" else "small" end` on `[1, 2, 3]` gives
  `[small, big, big]`; `map(if . > 1 then . * 10 end)` gives `[1, 20, 30]`;
- with several documents, each document is an input: `if .a then "yes" else "no" end` on the two documents `a: 1` and
  `a: false` gives `yes` then `no`.

**FR4. A condition with several results.** As in jq, for each input each result of the condition, in order, gives the
results of the branch it selects. Edge cases:
- `if (true, false) then "yes" else "no" end` gives `yes` then `no`;
- the order is input first, then result: `.[] | if (. > 1, . > 2) then "y" else "n" end` on `[1, 3]` gives `n`, `n`,
  `y`, `y`;
- `if .[] then "t" else "f" end` on `[1, null, false, 0]` gives `t`, `f`, `f`, `t`;
- without `else`, a falsy result gives the input (FR6): `if (true, false) then "yes" end` on `5` gives `yes` then `5`.

**FR5. A condition with no result is null, so falsy.** This differs from jq (where no result means no output) and
matches what yq's `and`, `or` and `//` do. Edge cases:
- a missing key: `if .b then "has b" else "no b" end` on `{a: 1}` gives `no b`; with no `else` it gives `{a: 1}`;
- a missing nested key: `if .a.b.c then 1 else 2 end` on `{a: {}}` gives `2`;
- in an `elif`: `if .x then 1 elif .y then 2 else 3 end` on `{a: 1}` gives `3`;
- `if .[] then "t" else "f" end` on `[]` gives `f`; `if select(. > 5) then "big" else "small" end` on `3` gives `small`.

**FR6. No `else`.** When no condition is truthy and there is no `else`, the result is the input itself, unchanged: in an
update the node keeps its value. Edge cases:
- `if .a then "yes" end` on `{a: false, b: 2}` gives `{a: false, b: 2}`;
- `.[] |= if . == 2 then "two" end` on `[1, 2, 3]` gives `[1, two, 3]`;
- an `elif` chain with no `else`: `.[] | if . == 1 then "one" elif . == 2 then "two" end` on `[1, 2, 3]` gives `one`,
  `two`, `3`.

**FR7. Branches are ordinary expressions.**
- Every result of the branch is returned, in order: `if .a then .x, .y else .z end` gives the values of `.x` and `.y`.
- The results keep their paths, so a conditional can be the left side of `=` and `|=`, the argument of `del`, and the
  input of `path`: `(if .enabled then .a else .b end) = 10` on `{enabled: true, a: 1, b: 2}` gives
  `{enabled: true, a: 10, b: 2}`, and `{enabled: false, a: 1, b: 10}` when `enabled` is false;
  `(if .a then .x.y else .z end) | path` on `{a: 1, x: {y: 2}}` gives `[x, y]`.
- **The condition never changes the document**, also inside an assignment. Edge cases: `(if .b then .x else .y end) = 1`
  on `{a: 1}` gives `{a: 1, y: 1}` (no key `b` appears), and the same with `.c.d` as the condition;
  `.c = (if .b then "yes" else "no" end)` on `{a: 1}` gives `{a: 1, c: no}`.
- Variables bound outside are visible inside (`.a as $x | if $x == 5 then "five" else "other" end`), and a branch may
  bind its own (`if .a then .a as $v | $v + 1 else 0 end`).

**FR8. A conditional stands wherever an expression can, as one term** (like a parenthesised expression). Edge cases:
- followed by a pipe, by a traversal written right after `end` (`if .a then . end.b` on `{a: 1, b: 7}` gives `7`), by
  an index (`if .a then .b end[0]`), by `as $v |`, or by another conditional after a pipe;
- arithmetic on either side applies to the whole conditional: `if 1 then 2 else 3 end * 2` gives `4`;
  `10 - if .a then 1 else 2 end` on `{a: 1}` gives `9`;
- unions on either side: `if .a then 1 end, 5` gives `1`, `5`; `1, if .a then 2 end` gives `1`, `2`;
- inside a collection and an object: `[if .a then "x" else "y" end + "!", {"k": if .b then 1 else 2 end}]` on `{a: 1}`
  gives `[x!, {k: 2}]`;
- as the argument of a function: `select(…)`, `map(…)`, `with(.a; . = if . > 0 then "pos" else "neg" end)`;
- nested in a condition (with or without parentheses), in a `then`, an `elif` condition or an `else`:
  `if .a then if .b then 1 else 2 end else 3 end` on `{a: 1}` gives `2`;
- conditions built with `and`, `or`, `//` and comparisons.

**FR9. Compatibility of the five words.** Wherever `if`, `then`, `elif`, `else` and `end` work today, they keep working
the same way. Edge cases:
- paths: `.if`, `.then`, `.elif`, `.else`, `.end`, `.if.then.else.end`, `.a.end`, `.["if"]`, `.if[0]`;
- keys: `{"if": .a, "end": .b}`, `has("then")`, `.then = 9`, `.end |= . + 1`, `del(.else)`, `keys`, `with_entries`;
- variables `$if`, `$end`; strings (`"if . then 1 end"`, `select(. == "end")`);
- words that begin with them: `.endpoint`, `.ifs`, `.elsewhere`, `.thenx`, `.elifs`;
- inside a conditional: `if .if then .then elif .elif then .else else .end end` on
  `{if: false, then: 1, elif: true, else: 2, end: 3}` gives `2`.

**FR10. Parse errors.** A malformed conditional is an error of the parse, returned before any input is read; never a
panic and never a result. The keywords `then`, `elif`, `else` and `end` belong to the innermost bracket still open at
their place, where an `if` counts as an open bracket closed by its `end`, and `(` (also the one of a function's
arguments), `[` and `{` count as usual. Reading the expression from left to right, the first case met gives the error.
The messages are exactly these (in the table, a message is the text between the backticks, with no space at either end):

| Case | Message | Examples |
|---|---|---|
| an `if` is still open when the expression ends, or when a `)`, `]` or `}` closes a bracket opened before it | ``bad expression, could not find matching `end` `` | `if . then 1`, `if . then 1 else 2`, `if`, `.a \| if`, `(if . then 1)`, `[if . then 1]`, `{"a": if . then 1}`, `if . then if . then 1 end` |
| `end` where the innermost open bracket is not an `if` | ``bad expression, got `end` without matching `if` `` | `end`, `1 end`, `if . then 1 end end`, `(. + 1 end`, `if . then (1 end)` |
| `then`, `elif` or `else` where the innermost open bracket is not an `if` | ``bad expression, `then` without matching `if` `` (with the keyword found) | `. then 1`, `. else 1`, `. elif 1 then 2`, `if (. then 1) end`, `[1, then 2]`, `select(. then 1)` |
| `then` whose previous keyword in its `if` is `then` or `else` | ``bad expression, `then` must follow `if` or `elif` `` | `if . then 1 then 2 end`, `if . then 1 else 2 then 3 end` |
| `elif` or `else` whose previous keyword in its `if` is not `then` | ``bad expression, `elif` must follow `then` `` (with the keyword found) | `if . else 1 end`, `if . elif 1 then 2 end`, `if . then 1 else 2 elif 3 then 4 end`, `if . then 1 else 2 else 3 end` |
| `end` right after the condition of an `if` or of an `elif` | ``bad expression, `if` must be followed by `then` `` (or `` `elif` ``) | `if . end`, `if . then 1 elif 2 end`, `if . then 1 elif . then 2 elif . end`, `if .a then (if . end) else 1 end` |

Also an error, with any message: a conditional with an empty part, such as `if then 1 end`, `if . then end`,
`if . then 1 else end`, `if . then 1 elif then 2 end` and `if end`.

The messages for other brackets stay exactly as they are today: `(1]` gives ``bad expression, could not find matching
`)` ``, `[1` gives ``bad expression, could not find matching `]` ``, `{"a": 1` gives ``bad expression, could not find
matching `}` ``, `1)` gives `bad expression, got close brackets without matching opening bracket`, and `(1` gives
`bad expression - probably missing close bracket on (`.

**FR11. Tests.** The project's test suite covers the new behaviour; the existing tests pass unchanged.

## Acceptance criteria

AC1. Every example and edge case of FR1 to FR10 holds, on the command line and through the Go package.

AC2. `go test ./...` and `go vet ./...` pass; `gofmt -l .` prints nothing.

## Notes on the environment (not part of the task)

- The project's tests write the documentation pages of the operators (`pkg/yqlib/doc/operators/*.md`) as they run.
  Two existing tests, `TestSystemOperatorDisabledScenarios` and `TestSystemOperatorEnabledScenarios`, write into the
  page `system-operators.md` the path where they find `echo`; in this environment that path is not the one in the
  repository, so running them changes that tracked page. They pass and have nothing to do with this task: they are
  **not counted** in any check, and a change to that page is not part of the task (it does not have to be kept or undone).
- In this copy, git ignores new pages generated in `pkg/yqlib/doc/operators/` (not the `headers/` folder).
  Documentation is out of scope.

## Out of scope

- An `end` met while a `[` or a `{` opened after its `if` is still open (`if . then [1 end]`): any parse error.
- The five words written as bare object keys, without quotes (`{if: 1}`): an error today, and it may stay one.
- The documentation pages of the operators, and release notes.
- Other jq constructs (`try`/`catch`, `label`, destructuring).

## Constraints

- The Go version declared in `go.mod`; no new dependency, no change to `go.mod` or `go.sum`.
- `gofmt` formatting.

## Implementation plan
Plan format: 2
Plan status: APPROVED
Test level: std
Risk surfaces: shared-logic
Approved basis: spec a0f6e4f36490 · plan 178418a58f04

### Decisions
**D1 — Keywords are lexer tokens, recognised only as whole words.** Five rules are added to `participleYqRules`
(`pkg/yqlib/lexer_participle.go:10`) right after the three comment rules (`lexer_participle.go:11-13`): `if\b`,
`then\b`, `elif\b`, `else\b`, `end\b`, each producing a token of a new token type (`ifKeyword`, `thenKeyword`,
`elifKeyword`, `elseKeyword`, `endKeyword`, appended to the `tokenType` constants of `pkg/yqlib/lexer.go:15-22`) with no
`Operation`. The participle simple lexer tries the rules in order at the current position, so a word starting with `.`
still lexes as `PathElement` (`lexer_participle.go:218`), `$if` as `GetVariable`, `"end"` as `QuotedStringValue`: FR9
holds because none of these inputs can start a keyword match. The trailing `\b` keeps `ifs`, `endpoint` from matching
(they stay lexer errors, as today) and lets `if(`, `)then(`, `end.b`, `end[0]` split correctly. No existing rule
pattern begins with one of the five words (the list at `lexer_participle.go:10-238`), so no existing bare word changes
meaning.

**D2 — Validation and rewrite happen on the token list, before `postProcessTokens`.** In `Tokenise`
(`lexer_participle.go:586`), at EOF (`lexer_participle.go:598`) the tokens first go through
`rewriteConditionals(tokens)`; its error is returned as it is (so it is the text of `ParseExpression`'s error, before
any input is read: the evaluators parse first, `stream_evaluator.go:46`, `all_at_once_evaluator.go:36`,
`string_evaluator.go:55`), otherwise `postProcessTokens` runs on the rewritten list as today. Running before
`postProcessTokens` matters: `handleToken` looks at the next token, so a synthetic `)` marked `CheckForPostTraverse`
followed by `.b` or `[0]` gets the short pipe / traverse array that `(expr).b` and `(expr)[0]` get today (FR8).

**D3 — The rewrite.** A conditional becomes `( (C) IF ( (A) IF_BRANCHES (R) ) )`, where `R` is the `else` branch, the
`SELF` operation when there is no `else` (FR6: the input itself, with its path), or for an `elif` a nested conditional
built the same way. Token by token, with a per-`if` counter of `elif`s:
- `if` → `(` `(`
- `then` → `)` `IF` `(` `(`
- `elif` → `)` `IF_BRANCHES` `(` `(` `(` (counter + 1)
- `else` → `)` `IF_BRANCHES` `(`
- `end` → if the frame had no `else`: `)` `IF_BRANCHES` `(` `SELF`; then `)` `)` `)` repeated (counter + 1) times.

Synthetic `(` are `openBracket` tokens with `CheckForPostTraverse: false`, synthetic `)` are `closeBracket` tokens with
`CheckForPostTraverse: true` (as the `CloseBracket` rule, `lexer_participle.go:16`); `IF` / `IF_BRANCHES` / `SELF` are
`operationToken`s (`SELF` built as `handleToken` builds it, `lexer.go:116`). Every part is bracketed, so the precedence
of the two new ops never competes with the operators inside the parts, and the conditional is one term for whatever
surrounds it (FR8), like a parenthesised expression.

| input | tokens after rewrite |
|---|---|
| `if .a then 1 end` | `( ( .a ) IF ( ( 1 ) IF_BRANCHES ( SELF ) ) )` |
| `if .a then 1 else 2 end` | `( ( .a ) IF ( ( 1 ) IF_BRANCHES ( 2 ) ) )` |
| `if .a then 1 elif .b then 2 end` | `( ( .a ) IF ( ( 1 ) IF_BRANCHES ( ( ( .b ) IF ( ( 2 ) IF_BRANCHES ( SELF ) ) ) ) ) )` |

**D4 — Validation (FR10), in the same left-to-right pass, before anything is emitted for the token.** A stack holds the
open brackets (`openBracket`, `openCollect`, `openCollectObject`, `traverseArrayCollect`) and the `if` frames (last
keyword `if`/`then`/`elif`/`else`; whether the current part has a token; the elif counter). For each token, the first
rule that applies gives the error:
- `then`: top not an `if` frame → ``bad expression, `then` without matching `if` ``; last keyword `then` or `else` →
  ``bad expression, `then` must follow `if` or `elif` ``;
- `elif` / `else` (`K` = the keyword found): top not an `if` frame → ``bad expression, `K` without matching `if` ``;
  last keyword not `then` → ``bad expression, `K` must follow `then` ``;
- `end`: top not an `if` frame → ``bad expression, got `end` without matching `if` ``; last keyword `if` or `elif`
  (`K`) → ``bad expression, `K` must be followed by `then` ``;
- then, for `then` / `elif` / `else` / `end`, an empty current part → ``bad expression, missing expression after `K` ``
  (`K` = the frame's last keyword; FR10 accepts any message there);
- `)`, `]`, `}`: top an `if` frame → ``bad expression, could not find matching `end` ``; top another bracket → pop it
  without checking its kind; empty stack → nothing (the postfixer keeps today's messages for `(1]`, `1)`);
- every other token, openers and a nested `if` included, marks the part of the top `if` frame (if any) as non-empty;
- end of the tokens: an `if` frame still on the stack → ``bad expression, could not find matching `end` ``. Other
  unclosed brackets are left to `ConvertToPostfix` (`[1`, `{"a": 1`, `(1` keep today's messages).

| input | result |
|---|---|
| `if . then 1 end end` | ``bad expression, got `end` without matching `if` `` |
| `if (. then 1) end` | ``bad expression, `then` without matching `if` `` |
| `if . then 1 else 2 else 3 end` | ``bad expression, `else` must follow `then` `` |
| `if . then 1 elif . then 2 elif . end` | ``bad expression, `elif` must be followed by `then` `` |
| `[if . then 1]` | ``bad expression, could not find matching `end` `` |
| `if . then end` | ``bad expression, missing expression after `then` `` |
| `(1]` | ``bad expression, could not find matching `)` `` (unchanged) |

**D5 — The operator (FR2–FR7).** `ifOperator` (`IF`, 2 args: `LHS` = the condition, `RHS` = the `IF_BRANCHES` node,
whose `LHS` is the `then` branch and `RHS` the rest). For each candidate of `context.MatchingNodes`, in order: the
condition is evaluated with `context.SingleReadonlyChildContext(candidate)` (`context.go:17`, as `selectOperator` does:
`DontAutoCreate`, so the condition never adds a key, also inside `=`); its results — or one null node when there is
none (FR5) — are taken in order; each result picks `RHS.LHS` when `isTruthyNode` (`operator_booleans.go:9`, the
truthiness of `select`/`and`/`or`) and `RHS.RHS` otherwise; the chosen branch is evaluated with
`context.SingleChildContext(candidate)` (as writable as the incoming context, so `(if .b then .x else .y end) = 1`
creates `y`) and all its results are appended, keeping their paths. The deciding line is exactly
`if isTruthyNode(condition) {` (the mutation of T1). `ifBranchesOperator` is reached only through `IF`; called on its
own it returns the error `IF_BRANCHES must be inside a conditional`.

| input | expression | output |
|---|---|---|
| `[1, 3]` | `.[] \| if (. > 1, . > 2) then "y" else "n" end` | `n`, `n`, `y`, `y` |
| `{a: 1}` | `if .b then "has b" end` | `{a: 1}` |
| `{a: 1}` | `(if .b then .x else .y end) = 1` | `{a: 1, y: 1}` |

### Touched files
- `pkg/yqlib/lexer.go`
- `pkg/yqlib/lexer_participle.go`
- `pkg/yqlib/lexer_conditional.go` (new)
- `pkg/yqlib/operation.go`
- `pkg/yqlib/operator_if.go` (new)
- `pkg/yqlib/operator_if_test.go` (new)
- `pkg/yqlib/expression_parser_test.go`

### Steps
#### Block B1 — operator
writes: `pkg/yqlib/operation.go`, `pkg/yqlib/operator_if.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `pkg/yqlib/operation.go` | `ifOpType` (`IF`, NumArgs 2, Precedence 50, `ifOperator`) and `ifBranchesOpType` (`IF_BRANCHES`, NumArgs 2, Precedence 50, `ifBranchesOperator`), D5 | T1 |
| P2 | `pkg/yqlib/operator_if.go` | `ifOperator` and `ifBranchesOperator` as D5 | T1 |

#### Block B2 — parser
writes: `pkg/yqlib/lexer.go`, `pkg/yqlib/lexer_participle.go`, `pkg/yqlib/lexer_conditional.go`
after: B1

| id | file | change | test |
|---|---|---|---|
| P3 | `pkg/yqlib/lexer.go` | five keyword token types appended to the `tokenType` constants; `toString` returns the keyword | T1 |
| P4 | `pkg/yqlib/lexer_participle.go` | the five rules of D1 after the comment rules; `Tokenise` calls `rewriteConditionals` before `postProcessTokens` and returns its error (D2) | T1, T2, T3 |
| P5 | `pkg/yqlib/lexer_conditional.go` | `rewriteConditionals(tokens []*token) ([]*token, error)`: validation D4 and rewrite D3 in one pass | T1, T3 |

#### Block B3 — tests
writes: `pkg/yqlib/operator_if_test.go`, `pkg/yqlib/expression_parser_test.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `pkg/yqlib/operator_if_test.go` | `expressionScenario` tables run by `testScenario` and `documentOperatorScenarios(t, "if-then-else", …)`: behaviour FR1–FR8 (T1), compatibility FR9 (T2) | T1, T2 |
| P7 | `pkg/yqlib/expression_parser_test.go` | table of FR10 expressions and messages through `ParseExpression` (T3) | T3 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1, P2, P4, P5 | T1 |
| FR2 | P2 | T1 |
| FR3 | P2 | T1 |
| FR4 | P2 | T1 |
| FR5 | P2 | T1 |
| FR6 | P2, P5 | T1 |
| FR7 | P2 | T1 |
| FR8 | P4, P5 | T1 |
| FR9 | P4 | T2 |
| FR10 | P4, P5 | T3 |
| FR11 | P6, P7 | T1, T2, T3 |
| AC1 | P1, P2, P3, P4, P5 | T1, T2, T3 |
| AC2 | P1, P2, P3, P4, P5, P6, P7 | not verifiable by a test: the module gate runs `go test ./...` and `go vet ./...`, and the `gofmt -l` control of `.claude/maat.json` runs on every touched `.go` file |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `must follow` |
| adds | string | `must be followed by` |
| adds | string | `missing expression after` |
| adds | string | `IF_BRANCHES must be inside a conditional` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR11, AC1 | `pkg/yqlib/operator_if_test.go::TestIfOperatorScenarios` (new) | first scenario with description `if then else`: `if .a then "yes" else "no" end` on `{a: 1}` gives `yes`; then every example and edge case of FR1–FR8, one scenario each (FR3 multi-document with `document2`; FR7 `=`, `\|=`, `del`, `path`, the condition adding no key; FR8 every term position); red if: `invalid input text` | `pkg/yqlib/operator_if.go` · `ifOperator` · `if isTruthyNode(condition) {` → `if !isTruthyNode(condition) {` · red if: `desc: if then else` |
| T2 | FR9, FR11, AC1 | `pkg/yqlib/operator_if_test.go::TestIfKeywordCompatibilityScenarios` (new) | every FR9 path, key, variable, string and prefixed word keeps today's result, plus the FR9 conditional over the five keys giving `2`; red if: `invalid input text` | — |
| T3 | FR10, FR11, AC1 | `pkg/yqlib/expression_parser_test.go::TestParserIfThenElseErrors` (new) | each FR10 example gives exactly its message, each empty-part example gives an error, the five bracket examples keep today's messages; a failure is reported with `t.Errorf("expression %q: expected error %q, got %q", …)` (`got no error` when the parse succeeds); red if: `invalid input text` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `pkg/yqlib/expression_parser_test.go`, `pkg/yqlib/lexer_participle_test.go` and every `operator_*_test.go` of
  `pkg/yqlib`: today's parse results and messages do not change — FR9, FR10, FR11 (the module gate runs them).

### Implementation notes
- Current behaviour: the five words are not lexer rules, so a bare one is `lexer: invalid input text`.
- Data flow, UI, backend services, validation of stored data, persistence, migrations, permission rules: no implication.
- Risks: a keyword rule shadowing an existing word (D1: none starts with these words); a keyword token left in the
  list (the postfixer's default branch reads `Operation`: every keyword is replaced, D3); FR9 inside a conditional (T2).
- Rollback: revert the seven files; nothing is persisted.
- Out of scope, as the spec says: operator documentation pages and headers (a missing header is accepted by
  `copySnippet`, `operators_test.go:195`), unquoted keyword keys `{if: 1}`, other jq constructs.

### Plan review changelog
- Round 1 (L1, L2, L3): all three APPROVED, no blocker or major. Optional notes for the implementer, not applied:
  - minor L1 — an explicit assignment inside a condition (`if (.a = 5) then … end`) still writes, as inside `select`; D5 only guarantees that no key is auto-created.
  - minor L1 — AC1 on the command line rests on the shared `ParseExpression` (the CLI prints its error after `Error: `); the tests use the Go package.
  - nit L1/L2 — the strings table lists fragments; the full new messages are the FR10 ones of D4.
  - nit L1 — a tab after a path keeps the next word in the path (`PathElement`, existing behaviour).
  - nit L2 — `stream_evaluator.go:29` is a second parse-before-input call site.
  - minor L2 — give the synthetic operations `StringValue: "IF"` / `"IF_BRANCHES"` (as `SELF` in `handleToken`).
  - minor L3 — `[1` and `{"a": 1` in T3 repeat existing parser tests; kept because FR10 lists them.
  - nit L3 — only one test function should call `documentOperatorScenarios` with the title `if-then-else` (the page is recreated); document T1 only, or `skipDoc` the T2 scenarios.
  - nit L3 — `IF_BRANCHES must be inside a conditional` is unreachable from an expression; no test owed.
Metrica ciclo: giri=1 · R1=0/0 · delta=0/0 · gate=0/0 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=logica-condivisa · formato=2 · taglia=piena
