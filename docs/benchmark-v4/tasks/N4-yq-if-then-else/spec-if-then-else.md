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
