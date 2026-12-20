The decompress interceptor now honours backpressure in both directions, a pause survives a retry, and `maxSize` defaults to 0 (no limit). The interceptor suite and lint pass, and the 66 new tests pass with the change but 46 of them fail against the original code.

## What I changed
- **`lib/interceptor/decompress.js`**: rewritten.
  - **One controller.** The consumer gets the same controller object in every callback. `paused`, `aborted` and `reason` are its own; `rawHeaders` and `rawTrailers` read and write the transport's.
  - **Transport pauses (FR4).** Two separate flags decide when to pause the transport: the consumer is paused, or the first decoder's `write()` returned `false` (cleared on `'drain'`). The transport is paused only when the first reason appears and resumed only when none is left, so each pause gets exactly one resume.
  - **Delivery to the consumer (FR1, FR2).** The decoders are piped into each other and then into a small internal stream that hands one decoder piece at a time to the consumer. While the consumer is paused it holds back, which backs the whole chain up. Held output is delivered in the decoder's own pieces, and the end waits until the consumer resumes and nothing is held back. Errors are delivered at once.
  - **Aborts and decode errors (FR6).** The transport is aborted with the same reason. If the transport doesn't report the error back and the response can't end on its own, the interceptor delivers one `onResponseError` itself. Nothing is delivered after it.
  - **Size limit (FR8).** `maxSize` is counted per decoding stage. Any value that isn't a non-negative safe integer is refused with `maxSize must be a non-negative integer`.
- **`lib/handler/retry-handler.js`**: `RetryController` now remembers a consumer pause and pauses each new connection as soon as it is attached; `resume()` clears it (FR7).
- **`docs/docs/api/Interceptors.md`, `types/interceptors.d.ts`**: describe the new meaning and default of `maxSize`, and the backpressure behaviour.
- **`test/interceptors/decompress.js`**: the invalid-`maxSize` test now uses the new rule: `0` and no value are accepted; `-1`, `1.5`, `Infinity`, `NaN`, `'1024'` and `2 ** 53` are refused.
- **`test/interceptors/decompress-backpressure.js`** (new, 66 tests): covers FR1–FR9 and their edge cases. Most tests use a fake transport that counts `pause()`/`resume()`. The rest go through a real `Client` or `Agent`: the 160 KiB high-water-mark bound, a real connection reset resumed with `Range`, and a body of 64 MiB + 1 byte.

## Verification
- **`npm run lint`**: clean.
- **`npm run test:interceptors`**: 466 tests, 463 pass, 0 fail, 3 skipped.
- **The new test file**: passes on 3 repeated runs. With the original `lib/` files swapped back in, 46 of its tests fail.
- **`npx tsd`**: passes.
- **Retry-related unit files** (`test/retry-handler*.js`, `retry-agent.js`, `client-retry-resume-backpressure.js`, `http2-goaway-retry-body.js`, plus the interceptor retry, dedup-retry and backpressure files): 158/158 pass.
- **`npm run test:unit`**: 1540 tests, 1536 pass, 3 skipped, 1 fail. The four connect-timeout tests the spec lists did not fail in this environment. The failure is `a refused h2 origin must not starve unrelated work` (`test/http2-goaway-refusal-storm.js`). It passed on every run of that file alone (3 with my change, 2 without it) and doesn't use the decompress interceptor or `RetryHandler`, so I treat it as timing-sensitive under load.

## Choices I made
- **`RetryController.paused`** reads `true` if the consumer paused it *or* the active connection is paused. An existing test (`test/retry-handler-controller-proxy.js`) relies on the second part.
- **No resume after the input ends.** If no reason to pause is left after the transport's input has ended, I don't call its `resume()`. On a real `Client` that connection may already be serving another request. The spec allows this.
- **Errors thrown by the consumer.** If the consumer's `onResponseData` throws during decoded delivery, the request now fails with that error. Before, it escaped from a stream event handler.
- **Undecoded responses.** These pass data straight through as before. `pause()` only pauses the transport, so a chunk already in flight can still arrive while paused.

## Open
- I didn't run `npm run test:typescript` in full (only `tsd`), or the fetch, WPT and other suites outside the unit and interceptor ones.

<!-- total_cost_usd=2.375276 duration_ms=1013841 num_turns=32 -->
<!-- usage_from_result={"cache_creation": {"ephemeral_1h_input_tokens": 100041, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 100041, "cache_read_input_tokens": 2429100, "fallback_credit": null, "inference_geo": "global", "input_tokens": 62, "iterations": [{"cache_creation": {"ephemeral_1h_input_tokens": 182, "ephemeral_5m_input_tokens": 0}, "cache_creation_input_tokens": 182, "cache_read_input_tokens": 111125, "input_tokens": 2, "output_tokens": 1679, "type": "message"}], "output_tokens": 54444, "output_tokens_details": {"thinking_tokens": 24279}, "server_tool_use": {"web_fetch_requests": 0, "web_search_requests": 0}, "service_tier": "standard", "speed": "standard"} -->
<!-- usage_from_transcript={"claude-opus-5-5": {"cache_creation_input_tokens": 100041, "cache_read_input_tokens": 2429100, "calls": 31, "input_tokens": 62, "output_tokens": 340}} -->
