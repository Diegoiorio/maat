`if … then … elif … else … end` now works in yq expressions, on the command line and through the Go package. `go test ./...` and `go vet ./...` pass and `gofmt -l .` prints nothing. The lint and spelling checks could not run because their tools aren't installed here.

**How it works:** the lexer now recognises the five words, but only as whole words. That keeps `.if`, `.end`, `$if`, `.endpoint`, `"end"` and keys like `{"if": …}` working exactly as before. Before the usual parsing step, the parser turns each conditional into a fully bracketed form. While doing that it checks the structure and returns the error messages from FR10 word for word. The conditional then acts like a parenthesised expression, so `end.b`, `end[0]`, arithmetic, unions and `as $v |` all work after or around it. If there's no `else`, the input is returned unchanged. The condition is evaluated read-only, so it never changes the document, even inside an assignment.

**Files**
- `pkg/yqlib/lexer_conditional.go` (new): the rewrite, the bracket tracking and all the parse errors.
- `pkg/yqlib/operator_conditional.go` (new): evaluates the conditional, with one result per condition result and "no result" treated as false.
- `pkg/yqlib/lexer.go`, `lexer_participle.go`, `operation.go`: the keyword token, the lexer rule, the call to the rewrite, and two new operation types.
- `pkg/yqlib/operator_conditional_test.go` (new): about 60 evaluation tests covering FR1–FR9, a table of every FR10 error example (plus bracket errors followed by a conditional), the empty-part errors, and a test through `NewStringEvaluator`.
- `pkg/yqlib/doc/operators/headers/conditional.md` (new): a short doc header. The test helper refuses to run without one, even though documentation is out of scope.

**Verification**
- `go test ./...`: all packages ok. `go vet ./...` is clean and `gofmt -l .` prints nothing.
- I built `./yq` and ran every FR1–FR10 example by hand; all gave the expected output or exact message. That includes the truthiness list, multiple documents, assignment, `del` and `path` on a conditional, and the unchanged bracket messages.
- `bash scripts/acceptance.sh`: OK.
- **Not run:** `scripts/spelling.sh` and `scripts/check.sh` stop because `typos` and `golangci-lint` aren't installed, and I wasn't allowed to install them.
- The test run changed `doc/operators/system-operators.md` (the known `echo` path issue from the spec). I restored it with `git checkout`.

**Choices I made where the spec was open**
- **Empty parts** like `if then 1 end` give "bad expression, missing expression between `if` and `then`". The spec allowed any message here.
- **`if end`** is caught by the table rule first, so it gives "`if` must be followed by `then`".
- **An `if` open at the end of the expression** gives "could not find matching `end`", even when a `(` opened after it is also still open (`if . then (1`). I read the table that way.
- **Expressions without any of the five words skip the new step entirely**, so all existing parse behaviour is unchanged. With a conditional present, I copy the existing bracket errors so the first error from the left wins. One exception: in rare malformed cases with an extra closing bracket (`1) …`), my check reports "got close brackets without matching opening bracket". The old parser could give a slightly different message for some of those.

Nothing is committed.

<!-- total_cost_usd=1.6305674000000001 duration_ms=340148 num_turns=22 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 88062, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 88062, "cache_read_input_tokens": 1537717, "fallback_credit": null, "inference_geo": "global", "input_tokens": 42, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 455, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 455, "cache_read_input_tokens": 98873, "input_tokens": 2, "output_tokens": 1245, "type": "message"}], "output_tokens": 30918, "output_tokens_details": {"thinking_tokens": 10764}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 88062, "cache_read_input_tokens": 1537717, "calls": 21, "input_tokens": 42, "output_tokens": 246}} -->
