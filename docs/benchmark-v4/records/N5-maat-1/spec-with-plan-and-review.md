# Spec: the decompress interceptor honours backpressure

## Problem

`interceptors.decompress()` decodes response bodies sent with `Content-Encoding` (`gzip`, `x-gzip`, `deflate`,
`compress`, `x-compress`, `br`, `zstd`, and lists of up to five of them). Today it ignores flow control in both
directions:

- **Towards the consumer.** A handler above the interceptor that calls `controller.pause()` keeps receiving
  `onResponseData`: whatever the decoder has produced is delivered anyway, and `onResponseEnd` can arrive while the
  handler is still paused. A body read with `request()` is therefore buffered whole in memory, however slowly it is
  read: a few kilobytes on the wire that expand to hundreds of megabytes all land in the body stream at once.
- **Towards the transport.** Compressed input is written into the decoder whatever its state. The connection is never
  paused because the decoder is behind, so a fast server fills the decoder's input without bound.

Because of this the interceptor carries a fixed limit of 64 MiB on the decoded size (`maxSize`), which rejects legitimate
large downloads that a consumer would have read at its own pace.

A related defect sits in the retry interceptor: when it replaces a broken connection in the middle of a response
(resuming with a `Range` request), a pause that the consumer had requested is not applied to the new connection, so
data flows again while the consumer is still paused.

We want the interceptor to honour backpressure end to end: a paused consumer receives nothing, completion waits for it,
the transport is paused while either the consumer or the decoder cannot take more, and a pause survives a retry. With
that in place, the size limit becomes optional and is off by default.

## Public API concerned

- `interceptors.decompress([opts])` with `skipStatusCodes`, `skipErrorResponses`, `maxSize`; composed with
  `Dispatcher.compose()` on a `Client` or an `Agent`, or used directly as `interceptors.decompress(opts)(dispatch)`.
- `interceptors.retry([opts])` and the `RetryHandler` class.
- The handler of `dispatch()`: `onRequestStart(controller, context)`, `onResponseStart(controller, statusCode, headers,
  statusMessage)`, `onResponseData(controller, chunk)`, `onResponseEnd(controller, trailers)`,
  `onResponseError(controller, error)`.
- The `DispatchController` those callbacks receive: `pause()`, `resume()`, `abort(reason)`, `paused`, `aborted`,
  `reason`, `rawHeaders`, `rawTrailers`.
- `request()`, `fetch()`, `errors.InvalidArgumentError`, `errors.ResponseExceededMaxSizeError`.

In what follows, **the consumer** is the handler given to the dispatch function that the decompress interceptor
returns, and **the transport** is whatever the interceptor dispatches to (a connection, or another interceptor), which
hands the interceptor its own controller in `onRequestStart`. **The consumer is paused** from its `pause()` until its
next `resume()`.

## The trap

The trap of this task is **lost, duplicated or stalled data in a chain of streams**, with three interleavings that
are easy to get wrong:

- **Two independent reasons to pause the transport**, the consumer and the decoder's input, which must not overwrite
  each other: a consumer resume must not resume a transport the decoder still holds back, and the decoder catching up
  must not resume a transport the consumer holds back.
- **Completion and errors racing with held-back data**: an end delivered while decoded data is still pending truncates
  the body; an abort while paused must end the request exactly once.
- **A connection replaced by a retry** in the middle of a paused response.

Every byte must arrive once, in order, whatever the pattern of pauses; nothing may arrive while the consumer is paused;
and nothing may stall forever.

## Functional requirements

**FR1. A paused consumer receives no decoded data.** From the moment the consumer calls `pause()` (in any callback, or
outside them) until it calls `resume()`, the interceptor makes no `onResponseData` call, even when the compressed
input it already holds would decode to more. After `resume()` the delivery continues where it stopped.

Edge cases: the consumer pauses in its first `onResponseData` of a 1 MiB body whose compressed form arrived whole and
ended before that (one piece, or many 1 KiB pieces), for `gzip`, `deflate`, `br`, `zstd`, `gzip, deflate` and
`deflate, br`: while paused it has exactly that one chunk and no end. A consumer that pauses on every chunk and resumes
on the next turn of the event loop never receives a chunk while paused. `pause()` immediately followed by `resume()`
inside `onResponseData` changes nothing in what is delivered. Output held during a pause is not gathered into one
chunk: it is delivered in the pieces the decoder produced. `pause()` twice, then `resume()` twice, behaves like one
pause.

**FR2. Completion waits for the consumer.** `onResponseEnd` is delivered once, after the last decoded chunk, and never
while the consumer is paused: if the transport's end arrives, or the decoder finishes, while the consumer is paused,
the end is delivered after the consumer resumes. Only the end waits: an error (`onResponseError`) reaches the consumer
at once, also while it is paused. It carries the trailers the transport gave, and `rawTrailers` on the
consumer's controller then reads the transport's raw trailers.

Edge cases: a body that decodes to a single chunk, with the consumer pausing on it (also for `gzip, deflate` and
`br`): no end until resume, then exactly one. An empty body (the compressed form of zero bytes) with the consumer
pausing in `onResponseStart`: no `onResponseData` at all, no end until resume, then exactly one end. A consumer that
pauses inside `onResponseEnd` does not get a second end.

**FR3. The decoder's input is bounded.** When the transport delivers compressed input faster than the decoder takes
it, the interceptor pauses the transport, and resumes it once the decoder has caught up. Input that the transport
delivers after the pause (a chunk already in flight) is still accepted, never dropped.

Edge cases: a single chunk of 256 KiB of compressed data that does not compress (random bytes) pauses the transport
before the `onResponseData` call that delivers it returns, for `gzip`, `br`, `zstd` and `gzip, deflate`; the
transport is later resumed exactly once, with no `onResponseEnd` from the transport needed for that, and the body
then completes. A transport that delivers 64 KiB pieces only while it is not paused is paused at least once on a
1 MiB random body, and resumed as many times as it was paused. Through a real `Client` (or an `Agent`) with
`highWaterMark: 32 * 1024`, a response of 2 MiB that compresses to a few kilobytes, sent whole by the server and not
read by the caller, leaves at most about the high-water mark plus one decoded chunk in the body stream (the tests
accept up to 160 KiB), not the whole body.

**FR4. The transport sees one pause per episode.** The transport is paused while at least one reason holds (the
consumer is paused, or the decoder cannot take more input) and resumed when none holds any more (a transport whose
input has already ended need not be resumed). The interceptor
calls the transport's `pause()` only when the transport is not already paused by it, and its `resume()` only to undo
such a pause: no call that does not change the transport's state.

Edge cases: a consumer paused in `onResponseStart`, then a large chunk that fills the decoder, then a consumer
`resume()`: right after that `resume()` returns the transport is still paused, and it is resumed (once) only when the
decoder has caught up. A consumer paused while the decoder has meanwhile taken all the input: the transport stays
paused until the consumer resumes. A consumer that calls `resume()` without having paused, while the decoder holds
the transport back, does not resume the transport. A consumer that calls `pause()` three times causes one `pause()` on
the transport, and one `resume()` after its own resume.

**FR5. One controller for the consumer.** The controller the consumer receives in `onRequestStart` is the very
object it receives in every later callback of the request (`onResponseStart`, `onResponseData`, `onResponseEnd`,
`onResponseError`), whether the response is decoded, passed through undecoded, or fails while decoding. On it:
`paused` is `true` from the consumer's `pause()` to its `resume()`; `aborted` and `reason` report an abort (before
any abort, `aborted` is `false` and `reason` is `null`);
`rawHeaders` and `rawTrailers` read (and, when assigned, write) those of the transport. For a decoded response the
raw headers the consumer reads have no `Content-Encoding` and no `Content-Length` entry, as today. For an undecoded
response the consumer's `pause()` and `resume()` pause and resume the transport.

**FR6. An abort ends the request once.** `abort(reason)` on the consumer's controller aborts the transport with the
same reason. If the response cannot end on its own any more because the consumer is holding back decoded data after
the input has ended, the consumer still receives exactly one `onResponseError` with that very reason, and nothing
after it: no `onResponseData`, no `onResponseEnd`. This holds whether or not the transport reports the abort back
through `onResponseError`. A body that fails to decode gives exactly one `onResponseError` and no end.

**FR7. A pause survives a retry.** With `interceptors.retry()` (or a `RetryHandler`) below the consumer, alone or
below the decompress interceptor, a pause the consumer requested before the retry replaced the connection applies to
the new connection: it is paused once as soon as it starts, the consumer's `paused` stays `true`, and the consumer's
`resume()` resumes the new connection before that `resume()` returns. The bytes of the two attempts form the whole body, with none lost or repeated,
and no decoded data reaches the consumer while it is paused.

Edge cases: the first connection breaks with `ECONNRESET` after delivering all but the last 8 bytes of a `gzip` body,
the consumer paused on its first chunk; the retry resumes with a `Range` request and a `206` response. Without a pause,
the new connection is not paused.

**FR8. The size limit is optional and off by default.** `maxSize` is the maximum number of decoded bytes **for each
decoding stage**: with a list of encodings, the output of each decoder is counted on its own. `0`, now the default,
disables the limit. A value that is not a non-negative safe integer (`-1`, `1.5`, `Infinity`, `NaN`, `'1024'`, `2 ** 53`)
is refused when the interceptor handles a request: the `dispatch()` call throws `InvalidArgumentError` (code `UND_ERR_INVALID_ARG`) and the
message `maxSize must be a non-negative integer`. A stage that exceeds a positive limit fails the request with
`ResponseExceededMaxSizeError`, as today, also while the consumer pauses and resumes; a body exactly at the limit is
accepted.

Edge cases: with no options, a `gzip` body that decodes to 64 MiB + 1 byte is delivered whole. With `maxSize: 0` a
body of several MiB decodes whole. With `gzip, deflate` and a limit equal to the larger of the two stages' outputs, the
response succeeds even though the two outputs add up to more than the limit.

**FR9. Nothing lost, nothing repeated.** For every supported encoding and list of encodings (up to five), whether the
compressed input arrives in one piece, in pieces of 1 byte, or in pieces of any other size, and whatever the pattern of
pauses and resumes, the decoded chunks put together are exactly the original body, and `onResponseEnd` comes once,
after them.

## Compatibility to keep

- Responses that are not decoded today stay untouched: `HEAD` requests, the status codes of `skipStatusCodes` (`204`
  and `304` by default), error responses (status `>= 400`) unless `skipErrorResponses` is `false`, and a
  `Content-Encoding` with an unsupported coding anywhere in its list; their headers, `Content-Encoding` and
  `Content-Length` included, are left as they are.
- A decoded response has no `Content-Encoding` and no `Content-Length` in its headers and in its raw headers; encoding
  names match without regard to case; repeated `Content-Encoding` header lines form one list; more than five codings
  are refused with an error that names the content-encodings; trailers are passed on.
- `request()` and `fetch()` through a dispatcher composed with the interceptor keep giving the decoded body.
- The retry interceptor keeps its behaviour otherwise (which errors it retries, `Range` resumption, how a consumer's
  abort cancels a pending retry).
- The public names above keep working; additions are allowed, removals are not.

## Acceptance criteria

AC1. Every requirement and edge case of FR1 to FR9 holds.

AC2. The project's interceptor suite passes (`npm run test:interceptors`), and so does the lint (`npm run lint`). The
existing tests that pin the old size limit (its default, and `0` being refused) are updated to the new rule.

AC3. Tests cover FR1 to FR9.

AC4. The API documentation of `interceptors.decompress` and the TypeScript declaration of its options describe the new
meaning and default of `maxSize`.

## Failures already present

None in the interceptor suite, but one of its tests is unreliable: in `test/interceptors/cache-revalidate-stale.js`,
the suite `revalidates the request, handles 304s during stale-while-revalidate` (tests `using if-none-match` and
`using if-modified-since`) waits a fixed 100 ms for a background revalidation and fails now and then when the machine
is busy, at the starting commit too. It is unrelated to this work and is not counted; do not change it. A few other
tests of the cache and retry interceptors also wait on timers and can, rarely, fail on a busy machine; such a failure
goes away when the file runs again. Do not change those tests either.

In the wider unit suite (`npm run test:unit`), four tests of the connect timeout fail at
the starting commit, for reasons unrelated to this work, and are excluded from every count. Do not fix them. They
connect to an address that cannot be routed and expect a timeout, which a closed network answers at once with another
error:

- `prioritize socket errors over timeouts`
- `connect-timeout (Client)`
- `connect-timeout (Pool)`
- `autoSelectFamily AggregateError with ETIMEDOUT is normalized to ConnectTimeoutError`

## Context and assumptions

- Dependencies are installed and the network is closed while you work. Tests run with the Node test runner through
  the project's scripts (`npm run test:interceptors`, which uses `borp`), or directly with `node --test <files>`.
- The decompress interceptor is experimental: its warning on first use stays.
- Node 22 is the runtime; `zstd` decoding is available in it.

## Out of scope

- The interceptors other than decompress and retry, and the decoding that `fetch()` does on its own.
- New encodings, new options, changes to how many codings are allowed.
- New dependencies.

## Implementation plan
Plan format: 2
Plan status: APPROVED
Test level: std
Risk surfaces: shared-logic, api-contract
Approved basis: spec d9c8dbab0648 · plan 72684437051b · tests ae9806871b3e

### Objective and current behaviour
`lib/interceptor/decompress.js` hands the transport's controller to the consumer, writes every compressed chunk into
the first decoder ignoring `write()`'s return (`onResponseData`, line 334), and delivers every decoded chunk from the
`readable` loop (lines 177–198) and the end from `'end'` / `pipeline` (lines 214–222, 234–247) whatever the consumer's
state. `maxSize` defaults to 64 MiB and `0` is refused (lines 25, 78–81). `RetryController`
(`lib/handler/retry-handler.js:48`) forwards `pause()` to the controller of the current connection only, and
`onRequestStart` (line 246) re-points it to a new, unpaused connection. Proposed behaviour: the decisions below.

### Decisions
**D1 — One consumer controller.** A new class `DecompressController` (module-private, in `decompress.js`) is created
in `DecompressHandler.onRequestStart` around the transport's controller and passed to the consumer in
`onRequestStart` and in every later callback (decoded, passed through, failed). It keeps its own `#paused`,
`#aborted`, `#reason`; `pause()` / `resume()` are idempotent (a second `pause()` while paused, or a `resume()` while
not paused, does nothing) and notify the handler through callbacks given to its constructor; `paused` reads its own
flag; `aborted` is `#aborted || transport.aborted === true`, `reason` is `#reason` after its own abort, else
`transport.reason ?? null`; `rawHeaders` / `rawTrailers` get and set those of the transport. If a callback arrives with
no `onRequestStart` before it (direct use), the controller is created on that first callback (defensive). If
`onRequestStart` comes again (a retry below before any response), the same consumer controller is re-pointed to the
new transport controller and forwarded again.

**D2 — Two reasons, one transport pause.** The handler keeps `#decoderFull` and `#transportPaused` and one method
`#updateTransport()`: wanted = `this.#controller.paused || this.#decoderFull`; wanted and not `#transportPaused` →
set it, call `transport.pause()`; not wanted and `#transportPaused` → clear it and call `transport.resume()` unless
`#inputEnded` (the transport's end already arrived: no call). It is called on consumer pause, consumer resume, and
when `#decoderFull` changes. Decoded and undecoded responses use the same path (undecoded: `#decoderFull` stays
false, so the consumer's pause/resume pause/resume the transport, FR5).

**D3 — Bounded decoder input.** `onResponseData` (decoded): `const ok = this.#decompressors[0].write(chunk)`; on
`false` and not already full: `#decoderFull = true`, `#updateTransport()`, and `once('drain')` on the first decoder
sets it back to false and calls `#updateTransport()`. A chunk that arrives while the transport is paused is still
written (never dropped).

**D4 — Output queue, delivery only while allowed.** The last stream of the chain is read with a `'data'` listener
(flowing mode: one chunk per event, the pieces the decoder produced, never concatenated). Each chunk is counted
against `maxSize` (when `> 0`), pushed onto `#pending`, then `#flush()` runs. `#flush()` (re-entrancy guard
`#flushing`, so a `resume()` from inside `onResponseData` does not nest) delivers `#pending` in order while
`#canDeliver()`, whose body is exactly `return !this.#controller.paused && !this.#terminated`; then it pauses the
last stream when `#canDeliver()` is false and resumes it otherwise; when `#pending` is empty, the decoder has ended
(`#decoderEnded`, set by the last stream's `'end'` for one decoder, by the `pipeline` callback without error for a
chain) and `#canDeliver()`: `#terminated = true`, decoders cleaned up, `super.onResponseEnd(consumerController,
this.#trailers)` — once. Consumer `resume()` calls `#updateTransport()` then `#flush()`. Pausing the last stream
fills the chain's buffers and makes `write()` return false, which pauses the transport (D3).

**D5 — Errors at once, abort once.** `onResponseError` from the transport and `#fail` (decoder error, size limit)
are not held by a pause; both clear `#pending`. `#fail(error)`, if not `#terminated`: sets `#terminated`, destroys the
decoders, clears `#pending`, calls `transport.abort(error)` only while the input is still open, then delivers
`super.onResponseError(consumerController, error)` itself (it does not rely on the transport reporting the abort
back; a later echo is ignored by the terminated guard). Consumer `abort(reason)`: the controller records `#aborted`/`#reason`; the
handler, if not `#terminated`, sets `#terminated`, destroys the decoders, clears `#pending`, calls
`transport.abort(reason)`, then delivers `super.onResponseError(consumerController, reason ?? new
RequestAbortedError())`; if already terminated it only calls `transport.abort(reason)`. A later `onResponseError`,
`onResponseData` or `onResponseEnd` from the transport after `#terminated` is ignored.

**D6 — maxSize.** Default `0`; validation `!Number.isSafeInteger(maxSize) || maxSize < 0` throws
`InvalidArgumentError('maxSize must be a non-negative integer')` in the handler constructor (so in the `dispatch()`
call, as today). `0` → no limiter stage between decoders and no count on the last stage; `> 0` → as today, per stage.

**D7 — A pause survives a retry.** `RetryController` gains `#paused`; `pause()` sets it and forwards, `resume()`
clears it and forwards (forwarding kept as today); `paused` is `this.#paused || (this.target?.paused ?? false)`; a new
method `attach (controller)` sets `target` and, when `#paused`, calls `controller.pause()` — written exactly as
`if (this.#paused) controller.pause()`. `RetryHandler.onRequestStart` calls `this.controllerProxy.attach(controller)`
instead of assigning `target`.

| input | output |
|---|---|
| consumer pauses in first `onResponseData`, input (1 MiB `gzip`) and transport end already in | 1 chunk, no end; after `resume()` the rest in decoder pieces, then 1 end |
| consumer `pause()`×3, `resume()`×1 | transport `pause()` 1, `resume()` 1 |
| consumer paused in `onResponseStart`, 256 KiB random chunk, consumer `resume()` | transport still paused after `resume()` returns; resumed once at `'drain'` |
| `abort(r)` while paused after input ended, transport silent | 1 `onResponseError(ctrl, r)`, no data, no end |
| `maxSize: 0` / none, 64 MiB + 1 decoded | delivered whole |
| `maxSize: 2 ** 53` | `dispatch()` throws `maxSize must be a non-negative integer` |
| consumer paused, connection reset, retry `206` | new connection `pause()` once in `onRequestStart`; consumer `resume()` resumes it |

### Touched files
- `lib/interceptor/decompress.js`
- `lib/handler/retry-handler.js`
- `types/interceptors.d.ts`
- `docs/docs/api/Interceptors.md`
- `test/interceptors/decompress.js`
- `test/interceptors/decompress-backpressure.js` (new)

### Steps
#### Block B1 — decompress interceptor
writes: `lib/interceptor/decompress.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `lib/interceptor/decompress.js` | `DecompressController` (D1); `onRequestStart` override; every `super.on*` call passes the consumer controller | T4 |
| P2 | `lib/interceptor/decompress.js` | `#updateTransport()` with `#decoderFull`/`#transportPaused` (D2); `write()` result and `'drain'` (D3) | T2, T3 |
| P3 | `lib/interceptor/decompress.js` | replace the `readable` loop and the direct end with `'data'` + `#pending` + `#flush()` + `#canDeliver()` (D4) | T1, T3 |
| P4 | `lib/interceptor/decompress.js` | consumer abort and terminated guards (D5); import `RequestAbortedError` | T4 |
| P5 | `lib/interceptor/decompress.js` | `defaultMaxSize = 0`, new validation and message, no limiter/count at `0`, JSDoc typedef default (D6) | T3, T6 |

#### Block B2 — retry
writes: `lib/handler/retry-handler.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `lib/handler/retry-handler.js` | `RetryController` `#paused`, `paused` getter, `attach()`; `onRequestStart` uses `attach` (D7) | T5 |

#### Block B3 — docs and types
writes: `types/interceptors.d.ts`, `docs/docs/api/Interceptors.md`
after: none

| id | file | change | test |
|---|---|---|---|
| P7 | `types/interceptors.d.ts` | `maxSize` comment: decoded bytes per decoding stage, `0` disables, `@default 0` | — |
| P8 | `docs/docs/api/Interceptors.md` | `maxSize` bullet: per stage, `0` disables, **Default:** `0` (no limit); one sentence: the interceptor honours `pause()`/`resume()` and pauses the connection while the decoder is behind | — |

#### Block B4 — tests
writes: `test/interceptors/decompress.js`, `test/interceptors/decompress-backpressure.js`
after: B1, B2

| id | file | change | test |
|---|---|---|---|
| P9 | `test/interceptors/decompress.js` | `should reject invalid maxSize values`: values `-1, 1.5, Infinity, NaN, '1024', 2 ** 53`, new message, `maxSize: 0` does not throw | T6 |
| P10 | `test/interceptors/decompress-backpressure.js` | new file, T1–T5; fake transport = object with counted `pause`/`resume`/`abort`, `paused`, `aborted`, `reason`, `rawHeaders`, `rawTrailers`, driving `interceptors.decompress(opts)(dispatch)` by calling the handler's callbacks | T1, T2, T3, T4, T5 |

### Implications
- Data flow: transport → `write` → decoder chain → `'data'` → `#pending` → consumer; flow control back the same way.
- UI implications: no implication. Backend implications: library only, above. Persistence/migration: no implication.
- Permission rules: no implication. Validation rules: D6.
- API contract: default of `maxSize` and its message change (spec FR8); `RetryController.attach` is internal.
- Shared logic: `RetryHandler` is also used by `RetryAgent`; the proxy keeps forwarding every call (existing tests).
- Risks: a stall if a pause reason is never cleared (T2/T3 wait for completion); a double end (T1).
- Rollback: revert the four source files. Out of scope: as in the spec (other interceptors, `fetch()` decoding).

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P3 | T1 |
| FR2 | P3 | T1 |
| FR3 | P2 | T2, T3 |
| FR4 | P2 | T2 |
| FR5 | P1 | T4 |
| FR6 | P4 | T4 |
| FR7 | P6 | T5 |
| FR8 | P5 | T3, T6 |
| FR9 | P3 | T1 |
| AC1 | P1–P6 | T1, T2, T3, T4, T5, T6 |
| AC2 | P9 | T6 |
| AC3 | P10 | T1, T2, T3, T4, T5 |
| AC4 | P7, P8 | not verifiable by a test: documentation and a type comment |

### Strings and data-test
| action | type | value |
|---|---|---|
| removes | string | `maxSize must be a positive integer` |
| adds | string | `maxSize must be a non-negative integer` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR9, AC1, AC3 | `test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes` (new) | fake transport; for `gzip`, `deflate`, `br`, `zstd`, `gzip, deflate`, `deflate, br`, input in one piece and in 1 KiB pieces then the transport's end with trailers: consumer pauses in its first `onResponseData`, after 3 `setImmediate` turns it has 1 chunk and no end; after `resume()` more than 2 chunks are delivered and none is larger than 64 KiB; then pause-per-chunk with resume on `setImmediate`: no chunk while paused, joined chunks equal the 1 MiB body, 1 end with the trailers, `rawTrailers` of the transport; single-chunk body, empty body paused in `onResponseStart`, pause inside `onResponseEnd`, pause×2/resume×2, pause+resume inside `onResponseData`, 1-byte pieces of a 5-coding list; red if: `data delivered while paused` | `lib/interceptor/decompress.js` · `#canDeliver` · `return !this.#controller.paused && !this.#terminated` → `return !this.#terminated` · red if: `data delivered while paused` |
| T2 | FR3, FR4, AC1, AC3 | `test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder holds it` (new) | fake transport, cases in this order: consumer paused in `onResponseStart` + 256 KiB random `gzip` chunk + consumer `resume()` → transport still paused right after, resumed once later; 256 KiB random for `gzip`, `br`, `zstd`, `gzip, deflate`: transport `pause()` count 1 before `onResponseData` returns, `resume()` 1 with no transport end, body completes; 1 MiB random in 64 KiB pieces sent only while not paused: pauses ≥ 1, resumes = pauses; decoder idle + consumer paused → stays paused until consumer resume; `resume()` without pause while decoder full → no transport resume; `pause()`×3 → 1 pause, 1 resume; red if: `transport resumed while the decoder is full` | — |
| T3 | FR3, FR8, AC1, AC3 | `test/interceptors/decompress-backpressure.js::a real client with default options reads a large decoded body at its own pace` (new) | real `Client` + `interceptors.decompress()`, `request()` with `highWaterMark: 32 * 1024`, 2 MiB of repeated text sent whole, body not read for 200 ms: `response.body.readableLength` ≤ 160 KiB, then body read whole and equal; no options, 64 MiB + 1 byte `gzip` body: byte count equals; `gzip, deflate` with `maxSize` = larger stage output: succeeds; `maxSize` below the body with a consumer pausing and resuming: `ResponseExceededMaxSizeError`; red if: `body stream buffered more than 160 KiB` | — |
| T4 | FR5, FR6, AC1, AC3 | `test/interceptors/decompress-backpressure.js::the consumer keeps one controller and an abort ends the request once` (new) | fake transport, cases in this order: consumer paused on its first chunk of a `gzip` body whose input and transport end already arrived, `abort(r)` with a transport that reports nothing → exactly 1 `onResponseError` with `r`, then nothing after 3 `setImmediate` turns; same with a transport whose `abort` calls the handler's `onResponseError` → still 1; the controller of `onRequestStart` is the one of every later callback for a decoded, an undecoded (`identity`) and a corrupt (`gzip` of garbage written before the transport's end, with a fake transport whose `abort` does not report back: exactly 1 `onResponseError`, no end) response; `paused`, `aborted` (false), `reason` (null) before abort; `rawHeaders` without `content-encoding`/`content-length` for decoded; undecoded `pause()`/`resume()` reach the transport; red if: `abort did not end the request with its reason` | — |
| T5 | FR7, AC1, AC3 | `test/interceptors/decompress-backpressure.js::a consumer pause survives a retry` (new) | real server: first request gets `gzip` body with `content-length` minus its last 8 bytes then `res.socket.resetAndDestroy()`, the `Range` request gets `206` with `content-range` and those 8 bytes; `retryOptions` `minTimeout: 10`; variants in this order: `interceptors.retry()` alone (raw bytes), then `[interceptors.retry(), interceptors.decompress()]`; consumer pauses on first chunk; once the server has answered the second request + 100 ms: no new chunk and no end, `paused` true; `resume()` → bytes equal the body (raw: compressed bytes; decoded: original), 1 end; a run without pause completes; red if: `new connection delivered data while paused` | `lib/handler/retry-handler.js` · `attach` · `if (this.#paused) controller.pause()` → (empty) · red if: `new connection delivered data while paused` |
| T6 | FR8, AC1, AC2 | `test/interceptors/decompress.js::should reject invalid maxSize values` | `-1, 1.5, Infinity, NaN, '1024', 2 ** 53` throw `InvalidArgumentError`, `UND_ERR_INVALID_ARG`, message `maxSize must be a non-negative integer`; `maxSize: 0` does not throw; red if: `maxSize must be a positive integer` | — |

Each assertion of T1–T5 carries the quoted text as the assertion message (`assert.ok(cond, '<text>')`), checked first
in the stated order, so the red on the base is that text.

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `test/interceptors/decompress.js` — every other test (decoding, pass-through, trailers, HEAD, 204/304, case, repeated
  header lines, more than five codings, maxSize per stage and exactly at the limit, retry composition, `fetch()`):
  Compatibility to keep, FR8; in the interceptor gate.
- `test/interceptors/retry.js` — retry behaviour, `Range` resumption, abort during backoff: Compatibility to keep, FR7.
- `test/retry-handler-controller-proxy.js`, `test/retry-handler.js`, `test/retry-handler2.js`, `test/retry-agent.js`,
  `test/client-retry-resume-backpressure.js` — the proxy forwards every call and its reads: FR7; outside the gate,
  command `node --test test/retry-handler-controller-proxy.js test/retry-handler.js test/retry-handler2.js test/retry-agent.js test/client-retry-resume-backpressure.js`.
- `npm run lint` over the touched files (AC2).

### Plan review changelog
- round 1 — L1 major decompress/#fail relies on transport echo (#fail) → D5 and T4 corrupt case changed
- round 1 — L3 major test/T1 lacks decoder-pieces assertion (T1) → assertion added to T1
- rifiutato: L3/two counterproofs exceed std (T5 mutation) — autore.md «Test effort» table allows at std a counterproof on the central gate «1, max 2»: two is within the cap
- nota: L1 minor — no traceability row for Compatibility to keep (covered by the existing tests list)
- nota: L1 minor — reason after abort() with no argument reads undefined while RequestAbortedError is delivered
- nota: L1 nit — D4: the 'end' handler and the pipeline callback must call #flush() after setting #decoderEnded
- nota: L2 minor — retry-handler.js:195-202 resume() of the raw controller after onResponseStart can undo a consumer pause; path unchanged
- nota: L2 nit — Rollback: «four non-test files»
- nota: L3 minor — FR2 error while paused not asserted; FR7 pause-once/resume-before-return not counted; FR3 in-flight chunk after pause not asserted; FR5 rawHeaders/rawTrailers setters not asserted
- nota: L3 nit — only the first assertion carries the row's red text, the others their own messages
- nota: delta minor — T4 corrupt case: keep the input open (setImmediate before the transport's end) so #fail takes the abort branch; assert 1 abort call on the fake transport
- nota: delta minor — T6 rewrites an existing test (not new): 5 new cases within the std cap
- nota: fresh eyes minor — D4: the 'end' handler and the pipeline callback call #flush() after setting #decoderEnded, else the end stalls
- nota: fresh eyes nit — HEAD requests skip the handler, so an invalid maxSize is not refused on HEAD (as today)
- nota: fresh eyes nit — no existing test pins the 64 MiB default; only the refusal of 0 (P9)
Metrica ciclo: giri=2 · R1=3/3 · delta=0/1 · gate=0/1 · rifiutati=1 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=logica-condivisa,contratto-api · formato=2 · taglia=piena
- note (defensive deviation, 03-implement): defensive: lane 1: lib/interceptor/decompress.js:605 — pass-through onResponseEnd sets #terminated before forwarding the end, so a later consumer abort() only aborts the transport and does not send an onResponseError after onResponseEnd — no case in the plan has an abort after an undecoded end, and the decoded path is unchanged

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot c247b6d0786e — gates tests-undici controlli-undici at the current key (evidence/79ce2ff58c6c…), counterproofs red on assertion · 2026-12-19T01:24:32Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/79ce2ff58c6c)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes; T1 | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes) |
| FR2 | test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes; T1 | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes) |
| FR3 | test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder holds it; test/interceptors/decompress-backpressure.js::a real client with default options reads a large decoded body at its own pace | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder holds it; test/interceptors/decompress-backpressure.js::a real client with default options reads a large decoded body at its own pace) |
| FR4 | test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder holds it | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder holds it) |
| FR5 | test/interceptors/decompress-backpressure.js::the consumer keeps one controller and an abort ends the request once | not covered (no result: test/interceptors/decompress-backpressure.js::the consumer keeps one controller and an abort ends the request once) |
| FR6 | test/interceptors/decompress-backpressure.js::the consumer keeps one controller and an abort ends the request once | not covered (no result: test/interceptors/decompress-backpressure.js::the consumer keeps one controller and an abort ends the request once) |
| FR7 | test/interceptors/decompress-backpressure.js::a consumer pause survives a retry; T5 | not covered (no result: test/interceptors/decompress-backpressure.js::a consumer pause survives a retry) |
| FR8 | test/interceptors/decompress-backpressure.js::a real client with default options reads a large decoded body at its own pace; test/interceptors/decompress.js::should reject invalid maxSize values | not covered (no result: test/interceptors/decompress-backpressure.js::a real client with default options reads a large decoded body at its own pace; test/interceptors/decompress.js::should reject invalid maxSize values) |
| FR9 | test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes; T1 | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no data and no end until it resumes) |
| AC1 | test/interceptors/decompress-backpressure.js; test/interceptors/decompress.js::should reject invalid maxSize values; T1; T5 | not covered (no result: test/interceptors/decompress-backpressure.js; test/interceptors/decompress.js::should reject invalid maxSize values) |
| AC2 | test/interceptors/decompress.js::should reject invalid maxSize values | not covered (no result: test/interceptors/decompress.js::should reject invalid maxSize values) |
| AC3 | test/interceptors/decompress-backpressure.js; T1; T5 | not covered (no result: test/interceptors/decompress-backpressure.js) |
| AC4 | — | not covered (no test ID) |
Verification: VERIFIED (finalize.sh: gates tests-undici controlli-undici at the current key (evidence/79ce2ff58c6c…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base d2cc4cf842f5d36fa96ef06ea9632d74cf2ac07d · tree c2a6b27029a49d798cb7ca5d9dc93f4c92037a02 · fingerprint 4dc56f84c07f · 6 paths
Reviewed contract: spec d9c8dbab0648 · plan 72684437051b
Review rounds: 2/3 · post-approval NEEDS_CHANGES: 0/1

<details><summary>Manifest (6 paths)</summary>

Scope:
docs/docs/api/Interceptors.md
lib/handler/retry-handler.js
lib/interceptor/decompress.js
test/interceptors/decompress-backpressure.js
test/interceptors/decompress.js
types/interceptors.d.ts

Excluded:
</details>

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| interceptor tests (touched, std) | yes | gates.sh test (driver) | VERIFY (driver, in parallelo) | driver evidence pending |
| lint (touched) | yes | gates.sh lint (driver) | VERIFY (driver, in parallelo) | driver evidence pending |
| plan: counterproof T1 (`#canDeliver`) | yes | counterproof T1 (driver) | VERIFY (driver, in parallelo) | counterproof/T1.json |
| plan: counterproof T5 (`attach`) | yes | counterproof T5 (driver) | VERIFY (driver, in parallelo) | counterproof/T5.json |
| plan: retry non-regression | yes | node --test test/retry-handler-controller-proxy.js test/retry-handler.js test/retry-handler2.js test/retry-agent.js test/client-retry-resume-backpressure.js | PASS | observed this session on tree c2a6b27: 55/55 pass, 0 fail |

### Findings
| key | severity | state |
|---|---|---|
| decoder/chain end before last-stream drain@#setupDecompressors | major | RESOLVED |
| transport/pause after input ended@#updateTransport | minor | OPEN |
| tests/no assertion for chain truncation@T1 | minor | OPEN |

Round 2 (delta on `lib/interceptor/decompress.js`): the round-1 major is resolved. `lib/interceptor/decompress.js:429-457` marks the chain ended only once the `pipeline` has succeeded **and** the last stream has emitted `'end'`. With a paused consumer, the `'end'` arrives after `#flush` resumes `#lastStream` (`:273`) on the consumer's `resume()`. Errors go through `#fail`/`#terminated`. The single-decoder path is unchanged.

Optional (not applied):
- minor: `#updateTransport` still calls `transport.pause()` after `#inputEnded` (`lib/interceptor/decompress.js:220-222`). The call changes nothing.
- minor: no assertion targets the round-1 chain truncation directly. Only the body-equality check of T1's per-chunk phase for `gzip, deflate`/`deflate, br` covers it (`test/interceptors/decompress-backpressure.js:234`).

Defensive deviation `03-implement` (`decompress.js:605`, pass-through `onResponseEnd` sets `#terminated` first): the delta does not touch it, so round 1's verdict still holds. It is purely defensive. No finding.
