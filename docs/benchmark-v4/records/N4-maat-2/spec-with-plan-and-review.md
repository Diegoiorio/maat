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
Risk surfaces: shared-logic, api-contract
Approved basis: spec a0f6e4f36490 · plan 3766db6477db

### Objective
Add `if C then A [elif C then A]… [else B] end` to the expression language (FR1–FR8), keep the five words usable as
paths, keys, variables and strings (FR9), and reject malformed conditionals at parse time with the exact messages of
FR10, leaving every expression without the keywords tokenised, parsed and evaluated exactly as today.

### Current behaviour
The participle lexer (`pkg/yqlib/lexer_participle.go`, `participleYqRules`, first matching rule wins:
`participle/v2@v2.1.4/lexer/stateful.go:388`) has no rule for a bare `if`/`then`/`elif`/`else`/`end`, so
`yq -n 'if . then 1'` fails with `1:1: lexer: invalid input text "if . then 1"` (run on the base). `.if`, `.end`… are
`PathElement` tokens, `$if` a `GetVariable` token, `"if"` a `QuotedStringValue`. Tokens go through
`postProcessTokens` (`pkg/yqlib/lexer.go`), then the shunting-yard `ConvertToPostfix`
(`pkg/yqlib/expression_postfix.go`, pops an operator only when its precedence is strictly higher, so equal precedence
is right-associative), then `createExpressionTree` (`pkg/yqlib/expression_parser.go`, returns an error, never panics,
when an operator lacks operands). Lowest existing precedence: 10 (`unionOpType`, `blockOpType`, `operation.go:43-45`).

### Decisions
**D1 — keywords are lexed as whole words.** Five rules `if\b`, `then\b`, `elif\b`, `else\b`, `end\b`, placed right
after the `CloseCollectObject` rule, produce a token of the new type `conditionalKeyword` with `Match` = the word.
No earlier rule matches a prefix of them, and `\b` keeps `endpoint`, `ifs`, `elsewhere`, `thenx`, `elifs` out (they
stay lexer errors as bare words, paths when written `.endpoint`…). `.end`, `$end`, `"end"` are matched at the `.`,
`$`, `"` by their own rules, never by a keyword rule (FR9).

| input | tokens |
|---|---|
| `if(.a)then(1)else(2)end` | if `(` .a `)` then `(` 1 `)` else `(` 2 `)` end |
| `if .if then .then elif .elif then .else else .end end` | if .if then .then elif .elif then .else else .end end |
| `.endpoint`, `$end`, `"if . then 1 end"` | one path · one variable · one string (unchanged) |

**D2 — a pre-pass validates and rewrites before `postProcessTokens`.** `rewriteConditionalTokens(tokens)` in the
new `lexer_conditional.go`, called by `Tokenise` on the raw tokens. With no `conditionalKeyword` token it returns the
slice untouched (every existing expression and message is unchanged by construction). Otherwise it walks the tokens
left to right with a stack of frames (`if`, `(`, `[` — also `.[` — and `{`); an `if` frame holds its last keyword and
whether its current part has a token. Rewrite, for every token: `if` → `openBracket`; `end` → `closeBracket` with
`CheckForPostTraverse: true` (like `)`, so `end.b` and `end[0]` get the short pipe / traverse-array that `(…).b` and
`(…)[0]` get today, FR8); `then` → an operation token `conditionalIfOpType`; `elif` and `else` → an operation token
`conditionalElseOpType`. Validation, first match wins, at each token:
- `if`: marks the enclosing part filled, pushes an `if` frame (last = `if`, empty part);
- any opener (`(`, `[`, `.[`, `{`): marks the enclosing part filled, pushes its frame; any other non-keyword token:
  marks the enclosing part filled;
- `then`/`elif`/`else` with a top frame that is not `if` → ``bad expression, `<kw>` without matching `if` ``;
  `then` with last ∉ {`if`, `elif`} → ``bad expression, `then` must follow `if` or `elif` ``; `elif`/`else` with
  last ≠ `then` → ``bad expression, `<kw>` must follow `then` ``; an empty part → ``bad expression, expected an
  expression after `<last>` ``; else last = kw, part empty;
- `end` with a top frame that is not `if` → ``bad expression, got `end` without matching `if` ``; last ∈ {`if`,
  `elif`} → ``bad expression, `<last>` must be followed by `then` ``; an empty part → ``bad expression, expected an
  expression after `<last>` ``; else pop;
- `)`, `]`, `}` with an `if` frame on top → ``bad expression, could not find matching `end` ``; with its own opener on
  top → pop; a `)` on an empty stack → nothing (the postfix closes its implicit outer bracket there and goes on);
  a mismatched opener on top, or `]`/`}` on an empty stack → validation stops and the rewritten tokens go on: the
  postfix fails at that same token with today's message (its bracket stack mirrors this one);
- at the end, with validation still on and an `if` frame anywhere in the stack → ``bad expression, could not find
  matching `end` ``.
The keyword tokens are therefore never seen by the postfix: an accepted conditional reaches it as
`( C THEN A ELSE C2 THEN A2 ELSE B )`.

| expression | error |
|---|---|
| `if . then 1`, `(if . then 1)`, `{"a": if . then 1}`, `if . then if . then 1 end` | ``bad expression, could not find matching `end` `` |
| `1 end`, `if . then 1 end end`, `if . then (1 end)` | ``bad expression, got `end` without matching `if` `` |
| `. else 1`, `if (. then 1) end`, `select(. then 1)` | ``bad expression, `else` without matching `if` `` / `` `then` `` |
| `if . then 1 else 2 then 3 end` | ``bad expression, `then` must follow `if` or `elif` `` |
| `if . else 1 end`, `if . then 1 else 2 elif 3 then 4 end` | ``bad expression, `else` must follow `then` `` / `` `elif` `` |
| `if . end`, `if . then 1 elif . then 2 elif . end` | ``bad expression, `if` must be followed by `then` `` / `` `elif` `` |
| `if then 1 end`, `if . then end`, `if end` | an error (the empty part, or the `end` after `if`) |
| `(1]`, `[1`, `{"a": 1`, `1)`, `(1` | today's message (no keyword: pre-pass is a no-op) |

**D3 — two operators, right-associative.** `conditionalIfOpType` (`Type: "IF_THEN"`, `NumArgs: 2`,
`Precedence: 5`) and `conditionalElseOpType` (`Type: "ELSE"`, `NumArgs: 2`, `Precedence: 5`): below union, block and
pipe, so each part keeps any expression without parentheses (FR1); equal precedence makes
`C THEN A ELSE C2 THEN A2 ELSE B` the tree `THEN(C, ELSE(A, THEN(C2, ELSE(A2, B))))`. An `ELSE` node appears only as
the RHS of its own `THEN`, since nested conditionals are bracketed by D2.

**D4 — evaluation (`conditionalIfOperator`).** For each node of `context.MatchingNodes`, in order: the condition
`LHS` runs on `context.SingleReadonlyChildContext(candidate)` (read-only: it never creates keys, FR7); its results, in
order, each pick a branch with `isTruthyNode(condition)` (the truthiness of `select`/`and`/`or`, FR2); no result counts
as one falsy result (FR5). Truthy → the then-branch (`RHS.LHS` when the RHS is an `ELSE` node, else `RHS`); falsy →
`RHS.RHS` when the RHS is an `ELSE` node (an `elif` is a nested `THEN` there), else the candidate itself unchanged
(FR6). A branch runs on `context.SingleChildContext(candidate)` (writability of the caller kept, so `(if … end) = 10`
writes the real nodes and their paths, FR7), and all its results are appended. Result: `context.ChildContext(results)`.
`conditionalElseOperator` is only reached if an `ELSE` node were evaluated alone: it returns the error
``bad expression, `else` without matching `if` `` (unreachable after D2).

| expression | input | output |
|---|---|---|
| `if (true, false) then "yes" end` | `5` | `yes`, `5` |
| `.[] \| if (. > 1, . > 2) then "y" else "n" end` | `[1, 3]` | `n`, `n`, `y`, `y` |
| `if .b then "has b" end` | `{a: 1}` | `{a: 1}` |
| `(if .b then .x else .y end) = 1` | `{a: 1}` | `{a: 1, y: 1}` |

**D5 — no documentation page.** The spec puts the operator pages out of scope («Out of scope»): the scenario test
loops over `testScenario` without `documentScenarios`, so no `doc/operators/headers/` file is needed.

### Implementation areas
- Data flow: tokens → D2 rewrite → `postProcessTokens` → postfix → tree → `conditionalIfOperator`; nothing else changes.
- UI implications: no implication. Backend implications: the CLI (`cmd/`) is unchanged, it calls the same parser.
- Validation rules: D2. Permission rules: no implication. Migration/persistence implications: no implication.
- Risks: a keyword rule shadowing an existing token (D1: no earlier rule matches their prefixes, `\b` at the end);
  the pre-pass altering a keyword-free expression (D2: untouched slice); both covered by the existing suite and T1.
- Rollback: revert the five files; no data. Out of scope: as in the spec («Out of scope»).

### Touched files
- `pkg/yqlib/lexer.go`
- `pkg/yqlib/lexer_participle.go`
- `pkg/yqlib/lexer_conditional.go` (new)
- `pkg/yqlib/operation.go`
- `pkg/yqlib/operator_conditional.go` (new)
- `pkg/yqlib/lexer_conditional_test.go` (new)
- `pkg/yqlib/operator_conditional_test.go` (new)
- `cmd/evaluate_sequence_command_test.go`

### Steps
#### Block B1 — parser and operator
writes: `pkg/yqlib/lexer.go`, `pkg/yqlib/lexer_participle.go`, `pkg/yqlib/lexer_conditional.go`, `pkg/yqlib/operation.go`, `pkg/yqlib/operator_conditional.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `pkg/yqlib/lexer.go` | `conditionalKeyword` appended to the `tokenType` constants; `token.toString` returns `t.Match` for it | T1, T2 |
| P2 | `pkg/yqlib/lexer_participle.go` | the five rules of D1 (`literalToken(conditionalKeyword, false)`) after `CloseCollectObject`; `Tokenise` calls `rewriteConditionalTokens` on the raw tokens and returns its error, then `postProcessTokens` | T1, T2, T3 |
| P3 | `pkg/yqlib/lexer_conditional.go` | `rewriteConditionalTokens(tokens []*token) ([]*token, error)`: the validation and rewrite of D2, the exact messages of its table | T2, T3 |
| P4 | `pkg/yqlib/operation.go` | `conditionalIfOpType` and `conditionalElseOpType` of D3 | T1 |
| P5 | `pkg/yqlib/operator_conditional.go` | `conditionalIfOperator` and `conditionalElseOperator` of D4; the truthiness test is written once, as `isTruthyNode(condition)` | T1, T3 |

#### Block B2 — tests
writes: `pkg/yqlib/lexer_conditional_test.go`, `pkg/yqlib/operator_conditional_test.go`, `cmd/evaluate_sequence_command_test.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `pkg/yqlib/operator_conditional_test.go` | `TestConditionalOperatorScenarios`: a `[]expressionScenario` with every example and edge case of FR1–FR9 (FR3's two documents through `document2`), looped with `testScenario` | T1 |
| P7 | `pkg/yqlib/lexer_conditional_test.go` | `TestConditionalParseErrors`: a table `{expression, want}` with every example of FR10 (table, empty parts with `want` empty = any error, the five bracket messages); for each, `getExpressionParser().ParseExpression`; no error → `t.Errorf("%q: want error %q, got none", …)`; a different message (when `want` is set) → `t.Errorf("%q: want error %q, got %q", …)` | T2 |
| P8 | `cmd/evaluate_sequence_command_test.go` | `TestEvaluateSequence_IfThenElse`: temp file `[1, 2, 3]\n`, `evaluateSequence(cmd, []string{".[] \|= if . > 1 then \"big\" else \"small\" end", file})`; an error → `t.Errorf("conditional on the command line: unexpected error: %v", err)`; output ≠ `[small, big, big]\n` → `t.Errorf("conditional on the command line: got %q", …)`; then, with a fresh command/output buffer and the same temp file, `evaluateSequence(cmd, []string{"if . then 1", file})` must return an error containing ``could not find matching `end` `` (else `t.Errorf("conditional on the command line: want parse error, got %v", err)`) | T3 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P2, P3, P4, P5 | T1 |
| FR2 | P5 | T1 |
| FR3 | P5 | T1, T3 |
| FR4 | P5 | T1 |
| FR5 | P5 | T1 |
| FR6 | P5 | T1 |
| FR7 | P5 | T1 |
| FR8 | P2, P3, P4 | T1 |
| FR9 | P2 | T1 |
| FR10 | P3 | T2, T3 |
| FR11 | P6, P7, P8 | T1, T2, T3 |
| AC1 | P2, P3, P5 | T1, T2, T3 |
| AC2 | P1–P8 | not verifiable by a test: the module gate (`go test ./...`, `go vet ./...`, `gofmt -l`) |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | ``bad expression, could not find matching `end` `` |
| adds | string | ``bad expression, got `end` without matching `if` `` |
| adds | string | ``bad expression, `then` must follow `if` or `elif` `` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR9, FR11, AC1 | `pkg/yqlib/operator_conditional_test.go::TestConditionalOperatorScenarios` (new) | red if: a conditional does not parse or gives another result — on the base `invalid input text` | `pkg/yqlib/operator_conditional.go` · `conditionalIfOperator` · `isTruthyNode(condition)` → `true` · red if: `desc:` |
| T2 | FR10, FR11, AC1 | `pkg/yqlib/lexer_conditional_test.go::TestConditionalParseErrors` (new) | red if: a malformed conditional is accepted or gives another message — on the base `want error` | — |
| T3 | FR3, FR10, FR11, AC1 | `cmd/evaluate_sequence_command_test.go::TestEvaluateSequence_IfThenElse` (new) | red if: the command line rejects the conditional or prints another result — on the base `conditional on the command line` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `pkg/yqlib/expression_parser_test.go` — today's bracket messages unchanged — FR10; `pkg/yqlib/lexer_participle_test.go` — tokens of keyword-free expressions unchanged — FR9; both in the module gate.

### Plan review changelog
- L3/T3 parse-error call without file → P8: second call written as evaluateSequence(cmd, []string{"if . then 1", file}) (anchor cmd/evaluate_sequence_command.go:143-149)
- note (minor, L1/L2/fresh eyes, not applied): the Strings and data-test table lists 3 of the 7 message templates of D2 (missing: `<kw>` without matching `if`, `<kw>` must follow `then`, `<last>` must be followed by `then`, expected an expression after `<last>`)
- note (nit, L1, not applied): D2 «top frame that is not `if`» includes the empty stack (`end`, `1 end`, `. then 1`)
- note (nit, L1/L2, not applied): D5 departs from the AGENTS.md documentScenarios/headers convention because spec line 164 puts documentation out of scope
- note (nit, L2, not applied): rollback concerns the 8 touched files (5 production, 3 test)
- note (minor, L3, not applied): AC2's whole-module gate is the spec's acceptance criterion, run by the driver, not a per-step gate
- note (nit, L3, not applied): T3's first assertion exists for AC1's command-line clause
- note (minor, fresh eyes, not applied): P8 compares output exactly; colorsEnabled follows os.Stdout being a tty (cmd/utils.go:52) — the implementer may set forceNoColor in the test
- note (nit, fresh eyes, not applied): with `1) end` the keyword message wins over the earlier unmatched `)`
Metrica ciclo: giri=2 · R1=1/3 · delta=0/1 · gate=0/1 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=logica-condivisa,contratto-api · formato=2 · taglia=piena
