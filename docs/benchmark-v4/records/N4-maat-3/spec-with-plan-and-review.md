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
Approved basis: spec a0f6e4f36490 · plan ab6ecde20917

### Decisions
**Objective.** Add `if C then A (elif C then A)* (else B)? end` to the expression language with a token rewrite in
front of the existing shunting-yard parser plus one evaluating operator, so that every expression without the five
keywords goes through the parser exactly as today.

**Current behaviour.** `participleLexer.Tokenise` (`pkg/yqlib/lexer_participle.go`) has no rule matching the five
words, so `if` gives `1:1: lexer: invalid input text "if ..."`. Paths `.if`, `.end` are `PathElement` tokens, `$if` is
`GetVariable`, quoted strings are `QuotedStringValue`. The participle lexer tries the rules in order and takes the first
match, each rule compiled as `^(?:pattern)` against the rest of the input (participle v2.1.4, `lexer/stateful.go` lines
251 and 387).

**D1 — Lexing.** Five rules are added to `participleYqRules` right after `CloseCollectObject`:
``{"IfKeyword", `if\b`, literalToken(ifKeyword, false), 0}`` (pattern `if\b`), and likewise `ThenKeyword` (pattern `then\b`),
`ElifKeyword` (`elif\b`), `ElseKeyword` (`else\b`), `EndKeyword` (`end\b`). Five new `tokenType` constants are appended
to the `const` block of `pkg/yqlib/lexer.go` (`ifKeyword`, `thenKeyword`, `elifKeyword`, `elseKeyword`, `endKeyword`),
with their `toString` cases (`if`, `then`, `elif`, `else`, `end`). The `\b` keeps `endpoint` or `if_x` from lexing as
a keyword; the rules never match at a `.`, `$` or `"`, so `.if`, `.then.else`, `.endpoint`, `$end`, `"if"` lex exactly
as today (FR9). No existing rule matches a word starting with these five, so their position changes nothing else.

**D2 — Rewrite and validation** (`pkg/yqlib/expression_conditional.go`, new):
`func rewriteConditionals(tokens []*token) ([]*token, error)`, called in `Tokenise` on the raw tokens right before
`postProcessTokens` (so the post-traverse logic sees the rewritten brackets: `end.b` and `end[0]` behave like `).b` and
`)[0]`). If no token is a keyword it returns the input slice unchanged (zero change for existing expressions, including
every existing bracket message). Otherwise one left-to-right scan with a stack of frames: a bracket frame per `(`,
`[` / `.[` (`traverseArrayCollect`), `{`, and an if-frame `{prevKw string, prevIndex int, hasElse bool, implicit bool}`.
For the token at index `i`, the first matching rule applies:
- `(`, `[`, `.[`, `{` → push a bracket frame, copy the token; a `.[` frame is stored with kind `openCollect` (the raw
  token is still `traverseArrayCollect`, for which `validateNoOpenTokens` returns nil), so its mismatch reports
  ``bad expression, could not find matching `]` ``.
- `)`, `]`, `}`: empty stack → `)` gives `bad expression, got close brackets without matching opening bracket`, `]` and
  `}` give ``bad expression, could not find matching `)` `` (what the postfixer's implicit outer bracket gives today);
  top is an if-frame → ``bad expression, could not find matching `end` ``; top is a bracket of another kind (`]` closes
  `[` or `.[`, `}` closes `{`, `)` closes `(`) → the error of the existing `validateNoOpenTokens` called with a token of
  the top frame's stored kind (`openCollect` for `.[`; same text as the postfixer); otherwise pop and copy.
- `then`: top is not an if-frame (or empty stack) → ``bad expression, `then` without matching `if` ``; top `prevKw` is
  `then` or `else` → ``bad expression, `then` must follow `if` or `elif` ``; `i == prevIndex+1` → ``bad expression,
  empty expression before `then` ``; else emit, `prevKw = then`, `prevIndex = i`.
- `elif` or `else` (`<kw>`): top not an if-frame → ``bad expression, `<kw>` without matching `if` ``; `prevKw` is not
  `then` → ``bad expression, `<kw>` must follow `then` ``; `i == prevIndex+1` → ``bad expression, empty expression
  before `<kw>` ``; else emit (below).
- `end`: top not an if-frame → ``bad expression, got `end` without matching `if` ``; `prevKw` is `if` or `elif` →
  ``bad expression, `<prevKw>` must be followed by `then` ``; `i == prevIndex+1` → ``bad expression, empty expression
  before `end` ``; else emit and pop.
- `if` → push an if-frame `{prevKw: if, prevIndex: i}` and emit.
- any other token → copy.

At the end of the tokens, any if-frame still on the stack → ``bad expression, could not find matching `end` ``; bracket
frames left open are left to the postfixer (its messages unchanged). The texts are exactly these (FR10), with no space
at either end.

Emission (`(` and `)` = `openBracket` / `closeBracket` tokens, every synthetic `)` with `CheckForPostTraverse: true` and
`Match: ")"`; `IF` / `BRANCH` = operation tokens of `ifThenElseOpType` / `ifBranchesOpType`; `SELF` = an operation token
of `selfReferenceOpType`):
- `if` → `( (`; `then` → `) IF ( (`; `else` → `) BRANCH (` and, on the current frame, `hasElse = true`,
  `prevKw = else`, `prevIndex = i`;
- `elif` → the tokens of `else` on the current frame (including its `hasElse`, `prevKw`, `prevIndex` updates), then
  those of `if`, pushing a new frame with `implicit = true`,
  `prevKw: elif`, `prevIndex: i`;
- `end` → frame without else: `) BRANCH ( SELF ) ) )`; with else: `) ) )`; then, while the popped frame is `implicit`,
  pop its parent (it has `hasElse`) and emit `) ) )`.

| input | rewritten tokens or result |
|---|---|
| `if .a then 1 else 2 end` | `((.a) IF ((1) BRANCH (2)))` |
| `if .a then 1 end` | `((.a) IF ((1) BRANCH (.)))` (FR6: the missing else is `.`) |
| `if .a then 1 elif .b then 2 else 3 end` | `((.a) IF ((1) BRANCH (((.b) IF ((2) BRANCH (3))))))` |
| `if .a then . end.b` | `((.a) IF ((.) BRANCH (.)))`, then the existing short pipe and `.b` |
| `.a \| if` | error ``bad expression, could not find matching `end` `` |
| `if . then 1 end end` | error ``bad expression, got `end` without matching `if` `` |
| `if . then end` | error ``bad expression, empty expression before `end` `` |
| `if .[1) then 1 end` | error ``bad expression, could not find matching `]` `` |
| `(1]` (no keyword) | tokens untouched, postfixer error ``bad expression, could not find matching `)` `` as today |

Every conditional becomes one parenthesised group, so it is one term wherever a parenthesised expression is (FR8); every
part is parenthesised too, so pipes, unions, `as $x |`, assignments and nested conditionals need no parentheses (FR1).
`elif` is `else if … end` (jq's definition), so FR4 holds along the chain.

**D3 — Operators** (`pkg/yqlib/operation.go`): `var ifThenElseOpType = &operationType{Type: "IF", NumArgs: 2,
Precedence: 10, Handler: ifThenElseOperator}` and `var ifBranchesOpType = &operationType{Type: "IF_BRANCHES",
NumArgs: 2, Precedence: 10, Handler: ifBranchesOperator}`; the precedence never matters, both always sit alone inside
synthetic brackets. Tree: `IF(LHS = condition, RHS = IF_BRANCHES(LHS = then, RHS = else))`.
`ifThenElseOperator` (`pkg/yqlib/operator_if_then_else.go`, new): `results := list.New()`; for each `candidate` of
`context.MatchingNodes` in order: `cond, err := d.GetMatchingNodes(context.SingleReadonlyChildContext(candidate),
expressionNode.LHS)` (read-only, so the condition never autocreates a node, FR7); `truths := []bool{}`; for each
`conditionResult` of `cond.MatchingNodes`, `truths = append(truths, isTruthyNode(conditionResult))` (FR2: the function
of `select`, `and`, `or`); if `len(truths) == 0` then `truths = []bool{false}` (FR5); for each truth the branch is
`expressionNode.RHS.LHS` if true, else `expressionNode.RHS.RHS`, evaluated with
`d.GetMatchingNodes(context.SingleChildContext(candidate), branch)` (keeps the caller's `DontAutoCreate`, so
`(if .b then .x else .y end) = 1` creates `.y` through the writable LHS context of `assignUpdateOperator`), its nodes
appended to `results`; return `context.ChildContext(results)`. Errors are returned as they come. The text
`isTruthyNode(conditionResult)` occurs exactly once in the file. `ifBranchesOperator` returns
`fmt.Errorf("bad expression, if branches used outside a conditional")`: the rewrite never produces an `IF_BRANCHES`
outside the RHS of an `IF`, so no expression reaches it.

**D4 — Tests without documentation pages.** The new scenarios are run by plain loops over `testScenario`, not by
`documentOperatorScenarios`: that helper writes `doc/operators/<title>.md` and reads a header under
`doc/operators/headers/`, and the documentation pages are out of scope in the spec (the AGENTS.md doc-header rule yields
to the spec).

Data flow, UI, backend services, persistence, migration, permission rules: no implication. Validation rules: FR10, in D2.
Risks: the parser is shared by every expression (risk surface shared-logic); the early return of D2 keeps keyword-free
expressions on the untouched path. Rollback: remove the two new source files and the additions to the three edited
ones. Out of scope as in the spec.

### Touched files
- `pkg/yqlib/lexer.go`
- `pkg/yqlib/lexer_participle.go`
- `pkg/yqlib/expression_conditional.go` (new)
- `pkg/yqlib/operation.go`
- `pkg/yqlib/operator_if_then_else.go` (new)
- `pkg/yqlib/operator_if_then_else_test.go` (new)
- `pkg/yqlib/expression_parser_test.go`

### Steps
#### Block B1 — parser and operator
writes: `pkg/yqlib/lexer.go`, `pkg/yqlib/lexer_participle.go`, `pkg/yqlib/expression_conditional.go`, `pkg/yqlib/operation.go`, `pkg/yqlib/operator_if_then_else.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `pkg/yqlib/lexer.go` | five keyword `tokenType` constants appended to the `const` block, their `toString` cases (D1) | T1, T3 |
| P2 | `pkg/yqlib/lexer_participle.go` | the five keyword rules after `CloseCollectObject`; `Tokenise` calls `rewriteConditionals` before `postProcessTokens` and returns its error (D1, D2) | T1, T2, T3 |
| P3 | `pkg/yqlib/expression_conditional.go` | `rewriteConditionals`: the validation with the FR10 messages and the emission of D2 | T1, T2 |
| P4 | `pkg/yqlib/operation.go` | `ifThenElseOpType`, `ifBranchesOpType` (D3) | T1 |
| P5 | `pkg/yqlib/operator_if_then_else.go` | `ifThenElseOperator`, `ifBranchesOperator` (D3) | T1 |

#### Block B2 — tests
writes: `pkg/yqlib/operator_if_then_else_test.go`, `pkg/yqlib/expression_parser_test.go`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `pkg/yqlib/operator_if_then_else_test.go` | two `[]expressionScenario` tables run with `testScenario` in a loop (D4): every example and edge case of FR1–FR8 (FR2 through a block-sequence document holding each falsy and truthy form; FR3 multi-document through `document2`; FR7 assignments asserting the whole resulting document), and every case of FR9; the scenario `if true then "a" elif true then "b" else "c" end` has the description `first truthy condition wins` | T1, T3 |
| P7 | `pkg/yqlib/expression_parser_test.go` | `TestParserConditionalErrors`: a table `{expression, expectedError}` with every example of the FR10 table, the five empty-part examples (message of D2), `if .[1) then 1 end` (mismatched close after `.[`, D2) and the five existing bracket messages of FR10; for each, `_, err := getExpressionParser().ParseExpression(tc.expression)`; nil → `t.Errorf("%v: expected error %q, got none", tc.expression, tc.expectedError)`; different → `t.Errorf("%v: expected error %q, got %q", tc.expression, tc.expectedError, err.Error())` | T2 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P2, P3, P5 | T1 |
| FR2 | P5 | T1 |
| FR3 | P5 | T1 |
| FR4 | P3, P5 | T1 |
| FR5 | P5 | T1 |
| FR6 | P3, P5 | T1 |
| FR7 | P5 | T1 |
| FR8 | P2, P3 | T1 |
| FR9 | P1, P2 | T3 |
| FR10 | P3 | T2 |
| FR11 | P6, P7 | T1, T2, T3 |
| AC1 | P1, P2, P3, P4, P5 | T1, T2, T3 (the command line passes the expression string unchanged to `ExpressionParser.ParseExpression`, `cmd/utils.go`) |
| AC2 | P1, P2, P3, P4, P5, P6, P7 | not verifiable by a test: it is the module gate itself (`go test`, `go vet ./...`, `gofmt -l`) |

### Strings and data-test
| action | type | value |
|---|---|---|
| adds | string | `must follow` |
| adds | string | `must be followed by` |
| adds | string | `empty expression before` |
| adds | string | `if branches used outside a conditional` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR11, AC1 | `pkg/yqlib/operator_if_then_else_test.go::TestIfThenElseOperatorScenarios` (new) | red if: on the base no conditional parses: `Error parsing expression` | `pkg/yqlib/operator_if_then_else.go` · `ifThenElseOperator` · `isTruthyNode(conditionResult)` → `!isTruthyNode(conditionResult)` · red if: `desc: first truthy condition wins` |
| T2 | FR10, FR11, AC1 | `pkg/yqlib/expression_parser_test.go::TestParserConditionalErrors` (new) | red if: on the base the keywords do not lex: `lexer: invalid input text` | — |
| T3 | FR9, FR11, AC1 | `pkg/yqlib/operator_if_then_else_test.go::TestIfThenElseKeywordCompatibilityScenarios` (new) | red if: the five words used as paths inside a conditional do not parse: `Error parsing expression` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `pkg/yqlib/lexer_participle_test.go` — the token streams of keyword-free expressions stay identical (FR9, FR10); in the module gate.
- `pkg/yqlib/expression_parser_test.go` (the existing `TestParser*` functions) — the bracket messages stay identical (FR10); in the module gate.

### Plan review changelog
- R1 major parser/traverseArrayCollect validateNoOpenTokens nil → D2: a `.[` frame is stored with kind `openCollect` so a mismatched close reports ``could not find matching `]` ``; example row `if .[1) then 1 end` added to D2's table and to P7's list
- R1 major parser/else does not set prevKw → D2 emission: `else` also sets `prevKw = else`, `prevIndex = i` on the current frame; `elif` inherits these updates through the `else` part
- nota (minor, L3): T2 repeats three bracket messages already covered by existing TestParser* tests
- nota (nit, L3): only the in-conditional case of T3 is red on the base
- nota (minor, L2): stateful.go line refs are from the module cache, not vendor
- nota (nit, L2): rollback mentions three edited files, the source ones
- nota (minor, L1): the CLI reaches the parser via stream_evaluator.go and all_at_once_evaluator.go, not cmd/utils.go
- nota (minor, L1): an assignment used as a condition is outside the FR7 guarantee (spec cases cover path autocreation only)
- nota (nit, delta R2): in P7, `if end` (and `if . then 1 elif end`) expect the D2 message for `end` after a condition (`if`/`elif` must be followed by `then`), not the empty-expression one: D2's order checks that first, and FR10 accepts any message there
- nota (minor, fresh eyes R2): the keyword rules check only the right-hand word boundary; no existing rule leaves one of the five words as a remainder
- Metrica ciclo: giri=2 · R1=3/3 · delta=0/1 · gate=0/1 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=logica-condivisa · formato=2 · taglia=piena
