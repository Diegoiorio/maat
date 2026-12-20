Both HTTP/1 builders now have `max_header_size`, and the full test suite passes.

## What changed
- **`src/server/conn/http1.rs`, `src/client/conn/http1.rs`**: added the setting, stored as an optional value on the builder and applied to the connection in `serve_connection` / `handshake`. Because it's a plain builder field, chaining, last-call-wins and clone all work. The method docs cover what is counted, the default (not set), how it relates to `max_buf_size` and `max_headers`, and that it also limits trailers.
- **`src/proto/h1/conn.rs`, `src/proto/h1/mod.rs`**: the connection now carries the limit and passes it to the head parser. It also replaces the hard-coded `None` (marked with TODOs) that was given to the chunked-body decoder, both for normal bodies and after `Expect: 100-continue`. The trailer limit logic already existed in `decode.rs`; only its doc comment changed.
- **`src/proto/h1/role.rs`**: when a request or response head is complete and longer than the limit, it is refused as "too large". Each head is measured on its own, so bytes of a body or of the next message never count.
- **`src/proto/h1/io.rs`**: while a head is still incomplete, every buffered byte belongs to it. So as soon as more than the limit has arrived, it is refused, without waiting for the rest of the head or a timeout. The existing `max_buf_size` check stays, so whichever limit is smaller decides. Only comparisons are used, so `usize::MAX` can't overflow.
- **`tests/h1_max_header_size.rs`** (new) plus a `[[test]]` entry in `Cargo.toml` (requires `full`, like the other integration tests): 30 tests over in-memory connections, covering every example and edge case of FR1–FR8 on both server and client. That includes the 37/36 example, exact limit and one more byte, a body in the same write, 30 small fields, pipelined and kept-alive connections, heads that never end, `Expect: 100-continue`, combinations with `max_buf_size`, `usize::MAX`, a limit of 0, trailers, and behaviour when the setting is not used.

## Verification
- `cargo test --features full --offline`: every suite passed with no failures, including the 30 new tests.
- To check the new tests actually catch a regression, I temporarily disabled the check on incomplete heads. Three tests then failed (the never-ending-head ones, which hit the tests' 10 s safety timeout). I restored the code afterwards.
- `cargo check` with `-D warnings` passed for `http1,server`, `http1,client` and `http1,http2,client,server`.
- `cargo doc --features full` with `-D warnings` passed.

## Choices made and open points
- **Trailers:** the existing check refuses trailers once they reach the limit, not when they exceed it. The spec leaves that byte open, and the tests keep a wide margin.
- **Interim `1xx` responses:** the client measures each one on its own against the limit (the spec leaves this open), and the docs say so.
- **Limit of 0:** every head is refused, with no panic.
- **Half-close in server tests:** for tests where the fake client closes its write side after sending its requests, the test helper turns on `half_close(true)`. Otherwise hyper treats the half-close as the end of the connection and drops the in-flight response. This only affects the test setup, not the feature.
- **Not run:** `cargo fmt` and `cargo clippy` aren't installed here, so I wrapped the long code lines by hand. The `ffi` feature (which needs an extra build flag) wasn't built, though I updated its parse contexts.
- No CHANGELOG entry was added. Nothing was committed.

<!-- total_cost_usd=1.5201297999999996 duration_ms=332991 num_turns=28 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 78377, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 78377, "cache_read_input_tokens": 1559289, "fallback_credit": null, "inference_geo": "global", "input_tokens": 54, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 2417, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 2417, "cache_read_input_tokens": 87226, "input_tokens": 2, "output_tokens": 1284, "type": "message"}], "output_tokens": 29052, "output_tokens_details": {"thinking_tokens": 7846}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 78377, "cache_read_input_tokens": 1559289, "calls": 27, "input_tokens": 54, "output_tokens": 229}} -->
