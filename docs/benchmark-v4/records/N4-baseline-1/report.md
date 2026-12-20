I've added `if … then … elif … else … end` to the expression language. Every example and edge case in FR1–FR10 behaves as the spec says, both on the command line and through the Go package. Tests, vet and gofmt are clean; the lint and spellcheck steps could not be run here.

**How it works**
- **Lexer:** the five keywords are recognised only as whole words (`if\b`, `then\b`, …). Paths like `.if` or `.endpoint`, variables like `$end` and quoted strings don't match them, so FR9 holds. A path or index written right after `end` (`end.b`, `end[0]`) attaches to the whole conditional, as it does after `)`.
- **Parser:** `if` is treated as an opening bracket. Each of `then`, `elif`, `else` and `end` closes the current part, and a small state on the `if` checks which keyword may come next; this produces the exact FR10 messages. The messages for unbalanced `(`, `[` and `{` are unchanged. At `end`, the parts become a chain of `IF` operations, with `.` used when there is no `else`, so the input comes back unchanged (FR6).
- **Evaluation:** for each input, the condition runs in read-only mode, so it never adds keys (FR7). A condition with no result counts as null (FR5). Each result of the condition picks its branch, which runs against the same input. Truthiness is the same function `select`, `and` and `or` use (FR2). Branch results keep their paths, so `=`, `|=`, `del` and `path` work on a conditional.

**Files**
- Changed: `pkg/yqlib/lexer.go`, `lexer_participle.go`, `expression_postfix.go`, `operation.go`.
- New: `pkg/yqlib/expression_postfix_conditional.go` (parser handling), `operator_conditional.go` (evaluation), `operator_conditional_test.go` (tests), `doc/operators/headers/conditional.md` (doc header).

**Checks run**
- `go test ./...`: all packages pass. The new tests cover FR1–FR9, including one where the conditional is nested inside a binary operator to check that branches still create missing keys there. A separate table checks every FR10 message exactly, plus the existing bracket messages.
- `go vet ./...`: passes. `gofmt -l .` prints nothing.
- I ran all the spec examples and the 40 error cases through a built binary; every output and message matched.
- `bash scripts/acceptance.sh`: passes with no failures.
- **Not run:** `scripts/check.sh` and `scripts/spelling.sh` stop immediately because `golangci-lint` and `typos` aren't installed. Golangci-lint findings and spelling are therefore unchecked.

**Choices I made where the spec was open**
- For an empty part (`if then 1 end`, `if . then end`), the message is ``bad expression, missing expression between `if` and `then` `` (naming the keywords involved). `if end` gets the `if`-must-be-followed-by-`then` message, because that check comes first.
- `if . then [1 end]` (out of scope) gives ``got `end` without matching `if` ``.

**Housekeeping**
- I restored `doc/operators/system-operators.md`, which the system tests rewrite when they run, as the spec warned.
- I deleted the `./yq` binary I built for the acceptance run. If you already had a `./yq` there, that build had overwritten it, so you'll need to rebuild it.
- Nothing was committed.

<!-- total_cost_usd=1.4506872000000002 duration_ms=304949 num_turns=21 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 80067, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 80067, "cache_read_input_tokens": 1361856, "fallback_credit": null, "inference_geo": "global", "input_tokens": 40, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 601, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 601, "cache_read_input_tokens": 90732, "input_tokens": 2, "output_tokens": 1402, "type": "message"}], "output_tokens": 26881, "output_tokens_details": {"thinking_tokens": 7643}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 80067, "cache_read_input_tokens": 1361856, "calls": 20, "input_tokens": 40, "output_tokens": 180}} -->
