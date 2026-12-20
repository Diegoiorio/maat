yq now supports `if … then … elif … else … end`. Every example and edge case in FR1–FR10 that I tried behaves as the spec says. The full test suite, `go vet` and `gofmt` pass. I could not run the linter or the spellcheck because their tools aren't installed.

**How it works**
- **Words:** the five words are now keywords, but only as whole words. `.if`, `.end`, `.endpoint`, `$if` and `"end"` still work as before.
- **Parsing:** an `if` is handled like an opening bracket that its `end` closes. Each `then`/`elif`/`else`/`end` checks the innermost open bracket and the previous keyword in its `if`, and produces the exact FR10 messages. The existing bracket messages are unchanged.
- **Evaluation:** for each input in turn, the condition is evaluated read-only, so it never creates keys, even inside an assignment. Each of its results picks a branch, which is evaluated on the same input. A condition with no result counts as null. With no `else`, the input comes back unchanged. Branch results keep their paths, so `=`, `|=`, `del` and `path` work on a conditional.

**Choices I made where the spec was open**
- **Empty parts** (`if then 1 end`, `if . then end`, …): the error is "bad expression, missing expression between `X` and `Y`". When an order rule also applies, its message wins: `if end` gives "`if` must be followed by `then`".
- **A keyword after a stray `)`:** `1) end` gives the existing "got close brackets without matching opening bracket", since that is the first problem reading left to right.
- **Out of scope:**
  - `if . then [1 end]` gives "got `end` without matching `if`".
  - `{if: 1}` gives "could not find matching `end`". It was a different error before, and the spec allows it to stay an error.
- **Documentation header:** I added a short one for the operator, as the project's AGENTS.md asks for new operators. The spec puts docs out of scope.

**Files**
- `pkg/yqlib/lexer.go`: the new keyword token types, and the state an open `if` keeps while parsing.
- `pkg/yqlib/lexer_participle.go`: lexer rules for the five keywords.
- `pkg/yqlib/expression_postfix.go`: the parsing and error messages described above.
- `pkg/yqlib/operation.go`: registers the two new operation types.
- `pkg/yqlib/operator_if_then_else.go` (new): the evaluation.
- `pkg/yqlib/operator_if_then_else_test.go` (new): 60 behaviour cases covering FR1–FR9, and 40 parse-error cases covering FR10 and the unchanged bracket messages.
- `pkg/yqlib/doc/operators/headers/if-then-else.md` (new): the documentation header.

**Verification**
- `go test ./...`: all packages pass, and the existing tests are untouched.
- `go vet ./...`: clean. `gofmt -l .` prints nothing.
- Command line: I built `./yq` and checked the FR1–FR10 examples by hand, including the truthiness list and the two-document case. Results and error messages matched the spec.
- `bash scripts/acceptance.sh`: 9 tests, OK.
- Running the tests rewrites `system-operators.md`, as the spec warns, so I restored it with `git checkout`.

**Could not run**
- `scripts/check.sh` (golangci-lint) and `scripts/spelling.sh` (typos): neither tool is installed, and I was told not to install anything.
- The `./yq` binary I built is still in the repo root.

Nothing is committed.

<!-- total_cost_usd=1.4329936 duration_ms=295917 num_turns=18 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 80294, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 80294, "cache_read_input_tokens": 1115428, "fallback_credit": null, "inference_geo": "global", "input_tokens": 34, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 454, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 454, "cache_read_input_tokens": 91106, "input_tokens": 2, "output_tokens": 1264, "type": "message"}], "output_tokens": 28371, "output_tokens_details": {"thinking_tokens": 9247}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 80294, "cache_read_input_tokens": 1115428, "calls": 17, "input_tokens": 34, "output_tokens": 120}} -->
