Both HTTP/1 builders now have `max_header_size`. It refuses heads over the limit, including heads that never end, and governs chunked trailers. `cargo test --features full` passes (exit 0, no failures), with 27 new tests among them.

**How it works**
- **Complete head:** the parser for each side refuses a head whose parsed length is over the limit. A head of N bytes is accepted, N+1 is refused, and the body or the next pipelined message is never counted.
- **Head not finished yet:** while the head is still incomplete, every byte in the read buffer belongs to it. So as soon as more than the limit has arrived, the connection refuses it, without waiting for the rest or for any timeout. `max_buf_size` is still checked too, so the smaller of the two decides.
- **Refusal:** it uses the existing "too large" error, so the server answers 431 and closes, `is_parse_too_large()` is true, and the service is never called.
- **Trailers:** the decoder could already take a size limit, but the connection always passed "none". It now passes the configured value, which replaces the fixed 16 KiB. When nothing is set, the 16 KiB stays.
- **Not set:** everything behaves as before. No new default and no new dependency.

**Files changed**
- `src/server/conn/http1.rs`, `src/client/conn/http1.rs`: the new field, the public method with its docs (what is counted, the default, the relation with `max_buf_size`, trailers), and passing the value to the connection.
- `src/proto/h1/conn.rs`: the setting stored on the connection and handed to the parser and to the body decoder (normal and `Expect: 100-continue`); the TODO placeholders are gone.
- `src/proto/h1/mod.rs`, `src/proto/h1/io.rs`, `src/proto/h1/role.rs`: the two checks above. The existing unit tests that build the parse context got the new field.
- `src/proto/h1/decode.rs`: comment update only.
- `tests/max_header_size.rs` (new) and a `[[test]]` entry for it in `Cargo.toml`, with `required-features = ["full"]` like the other test files.

**Checks run**
- `cargo test --features full`: all suites pass, including the 27 new tests. I ran the new file 5 times in a row with no flaky results.
- The new tests cover FR1–FR8 on both server and client. They include the 37/36-byte example, exact limits from 64 to 20 000, a head at the limit plus a 2000-byte body, and 30 short fields. They also cover pipelined and kept-alive connections, endless heads, `Expect: 100-continue`, every `max_buf_size` combination, `usize::MAX`, trailers in both directions, and behaviour with the setting off. Each endless-head test must be refused within 5 seconds, including one with a 60-second header read timeout configured.
- I disabled the endless-head check on purpose: 5 tests failed (they timed out), so the tests do catch that case.
- `cargo check` passes with `http1,server`, `http1,client`, `full`, and the ffi build (`--cfg hyper_unstable_ffi`).
- `cargo doc` passes with warnings treated as errors.

**Choices I made where the spec left room**
- Interim `1xx` responses on the client are measured too, each one on its own, not added to the final response.
- Trailers are refused when they reach the limit (that's the existing comparison, which I kept). The spec leaves the exact boundary for trailers open, and the tests keep a clear margin from it.
- The server tests run over an in-memory connection, not TCP. The test client keeps the connection open until it has its responses, because hyper's server stops when the client closes its side early.

**Not verified**
- `rustfmt` and `clippy` aren't installed here, so formatting is by hand (lines kept to 100 characters) and lints weren't run.
- I didn't add a CHANGELOG entry.

<!-- total_cost_usd=1.9194934000000006 duration_ms=427417 num_turns=43 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 90238, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 90238, "cache_read_input_tokens": 2701047, "fallback_credit": null, "inference_geo": "global", "input_tokens": 80, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 965, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 965, "cache_read_input_tokens": 100539, "input_tokens": 2, "output_tokens": 1340, "type": "message"}], "output_tokens": 32853, "output_tokens_details": {"thinking_tokens": 9827}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 90238, "cache_read_input_tokens": 2701047, "calls": 40, "input_tokens": 80, "output_tokens": 496}} -->
