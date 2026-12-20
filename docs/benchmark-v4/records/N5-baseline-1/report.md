The decompress interceptor now honours backpressure in both directions, a pause survives a retry, and `maxSize` defaults to `0` (no limit). Lint, the interceptor suite, the unit suite and the TypeScript checks all pass. Nothing was committed.

## What I changed

**`lib/interceptor/decompress.js`** (mostly rewritten)
- **One controller for the consumer:** the consumer now always gets its own controller, the same object in every callback. `paused` reflects the consumer's own pause and resume; `aborted` and `reason` report an abort; `rawHeaders` and `rawTrailers` read and write the transport's.
- **Two pause reasons:** the transport is paused while either the consumer is paused or the decoder's input is full (a write into it returned `false`). It is resumed only when neither holds, and only by undoing its own pause. Once the transport's input has ended it is never resumed.
- **Decoded output:** decoded chunks go through a queue and are delivered one by one, never while the consumer is paused, in the pieces the decoder produced. If the consumer pauses or resumes inside its own callback, order is kept.
- **End and errors:** `onResponseEnd` waits until the decoder has finished, the queue is empty and the consumer is not paused. Errors go through at once, exactly once.
- **Abort:** `abort(reason)` aborts the transport with the same reason. If decoding was under way and the transport hasn't already reported back, the consumer gets one `onResponseError(reason)` and nothing after it.
- **Decoder chain:** the stages are now joined with `pipe()`, each with its own error listener. The old `pipeline()` callback could report the end before the last decoder's output had been read.
- **`maxSize`:** default `0` (no limit), counted per decoding stage. Invalid values make `dispatch()` throw `InvalidArgumentError('maxSize must be a non-negative integer')`.

**`lib/handler/retry-handler.js`**: the retry handler's controller proxy now remembers the consumer's pause and re-applies it to each new connection as it starts. `resume()` resumes the current connection synchronously. Its `paused` is `true` while the consumer's pause holds.

**Tests**
- **New: `test/interceptors/decompress-backpressure.js`**, 60 tests covering FR1–FR9 and their edge cases. Most use a fake transport that records its calls; some go through a real `Client` or `Agent` (the high-water-mark test, an abort, 64 MiB + 1 delivered whole). Against the original `lib/` code, 46 of the 60 fail; the other 14 check behaviour that was already correct.
- **Updated: `test/interceptors/decompress.js`**: the invalid-`maxSize` test now uses the new message and value list, and a new test checks that `{maxSize: 0}` and `{}` are accepted.

**Docs and types:** `docs/docs/api/Interceptors.md` and `types/interceptors.d.ts` describe the new meaning and default of `maxSize`; the docs also get a paragraph on backpressure.

## What I verified
- `npm run lint`: clean.
- `npm run test:interceptors`: 461 tests, 458 pass, 0 fail, 3 skipped.
- `npm run test:unit`: 1540 tests, 1537 pass, 0 fail. The 4 known connect-timeout failures did not occur in this environment.
- `npm run test:typescript`: passes.
- The 6 retry test files in `test/` run directly with `node --test`: 56 of 56 pass.
- The new test file run 3 times in a row: 60 of 60 each time.
- One FR4 test first passed without exercising its case. Node 22's zlib streams buffer 64 KiB, so a 20 KiB input never filled the decoder. I resized the input, then disabled the decoder's "caught up" signal and confirmed both FR4 tests fail.

## Choices I made (the spec didn't settle these)
- **Undecoded responses** are passed straight through: the consumer's pause and resume go to the transport, and an end or data already in flight is forwarded as before, not held back.
- **Abort while still receiving input:** when the consumer aborts mid-decode, it gets its error straight away; a later error from the transport is ignored. If the abort has no reason, the error is a `RequestAbortedError`.
- **Validation for `HEAD`:** `maxSize` is checked on every `dispatch()`, `HEAD` requests included, even though they are never decoded.
- **Errors thrown by the consumer** inside `onResponseData` during decoding fail the request with that error instead of becoming an uncaught exception.

## What remains open
- The FR7 retry tests use a fake connection. I didn't build a real-socket test: while the client is paused it stops reading the socket, so it may not notice the `ECONNRESET` until it resumes.
- The retry handler still pauses and resumes a connection itself while its retry policy decides, separately from the consumer's pause. That existing behaviour is unchanged.

<!-- total_cost_usd=2.443623 duration_ms=907410 num_turns=31 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 102664, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 102664, "cache_read_input_tokens": 2499355, "fallback_credit": null, "inference_geo": "global", "input_tokens": 60, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 336, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 336, "cache_read_input_tokens": 113594, "input_tokens": 2, "output_tokens": 1724, "type": "message"}], "output_tokens": 56110, "output_tokens_details": {"thinking_tokens": 22664}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 102664, "cache_read_input_tokens": 2499355, "calls": 30, "input_tokens": 60, "output_tokens": 305}} -->
