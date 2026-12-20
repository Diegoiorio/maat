I've added `max_header_size` to both HTTP/1 builders (server and client), and `cargo test --features full --offline` passes, including 26 new tests. Nothing is committed.

## What I changed
- **`src/server/conn/http1.rs`, `src/client/conn/http1.rs`**: the new `max_header_size(&mut self, usize) -> &mut Self` methods, with docs covering what is counted, the default (not set), how it relates to `max_buf_size` and `max_headers`, and trailers. The setting is passed to the connection in `serve_connection` and `handshake`.
- **`src/proto/h1/mod.rs`, `conn.rs`, `io.rs`, `role.rs`**: the limit is carried from the builder down to the parser.
  - **Complete head:** the request and response parsers refuse it with the existing "too large" error if it is longer than the limit. Only the head's own bytes are measured, so a body or a next message arriving in the same read doesn't count.
  - **Incomplete head:** if the buffered part already exceeds the limit, the head is refused straight away. A head that never ends is cut off once more than the limit has arrived, however large `max_buf_size` is.
  - **Existing behaviour reused:** the server answers 431 and closes, and `is_parse_too_large()` is true. The existing `max_buf_size` check runs first, so the smaller of the two limits decides.
  - **Overflow:** there is no arithmetic on the limit, so `usize::MAX` can't overflow.
  - **Unit tests:** the existing ones that build the parser context got the new field set to `None`.
- **`src/proto/h1/conn.rs` (trailers):** the body decoder already accepted a trailer limit but was always given `None`, with a TODO. It now gets the configured value, for normal bodies and after `Expect: 100-continue`. The fixed 16 KiB stays as the default. I updated the related comment in `src/proto/h1/decode.rs`.
- **`tests/h1_max_header_size.rs`** (new) and a `[[test]]` entry for it in **`Cargo.toml`**. No dependencies were added. The tests use an in-memory stream with a raw-bytes peer, one set for the server and one for the client. They cover every example and edge case in FR1–FR8:
  - exact limits (the spec's 37-byte example, 64, 1024, …) and a head at the limit with a 2000-byte body in one write;
  - 30 short fields over the byte limit, pipelined and kept-alive messages;
  - endless heads, sent all at once and trickled, with the connection held open;
  - `Expect: 100-continue`, the `max_buf_size` combinations, and `usize::MAX`;
  - the trailer cases, chaining / last call wins / clone, and compatibility when the limit isn't set.

## Checks I ran
- `cargo test --features full --offline`: every suite passes (lib 117, client 68, server 95, the new file 26, the other suites and doctests). The new file passed 5 runs in a row in about 0.05 s each.
- I removed each of the two new checks in turn to confirm the tests catch it. Without the incomplete-head check, 4 tests fail: the endless-head ones hit the 10 s timeout. Without the complete-head check, 13 fail. Both checks are restored.
- `RUSTFLAGS=-D warnings cargo check` builds cleanly with `http1,server`, `http1,client`, and `full,ffi` (with `--cfg hyper_unstable_ffi`).
- `RUSTDOCFLAGS=-D warnings cargo doc --features full` builds cleanly.
- **Not run:** `rustfmt` and `clippy` aren't installed here. I matched the existing style by hand and kept my lines within 100 columns.

## Choices I made where the spec was open
- **Trailers:** the existing trailer check refuses at "length reaches the limit", so trailers of exactly the limit are refused. The spec leaves this open, and keeping it means the default behaviour doesn't change. The tests stay well clear of the limit.
- **Interim 1xx responses** on the client are each measured against the limit on their own, separately from the final response.
- **Blank lines before a request** are counted in the head, because the parser includes them in the length it reports.
- **Test peer stays open:** the server tests' peer keeps its write side open and reads until it has the expected number of responses. Half-closing it would make the server drop the connection, since `half_close` is off by default, and these tests are about the limit, not that.

<!-- total_cost_usd=1.8124006000000004 duration_ms=401723 num_turns=33 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 87632, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 87632, "cache_read_input_tokens": 2064243, "fallback_credit": null, "inference_geo": "global", "input_tokens": 64, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 624, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 624, "cache_read_input_tokens": 98274, "input_tokens": 2, "output_tokens": 1512, "type": "message"}], "output_tokens": 34912, "output_tokens_details": {"thinking_tokens": 10003}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 87632, "cache_read_input_tokens": 2064243, "calls": 32, "input_tokens": 64, "output_tokens": 1048}} -->
