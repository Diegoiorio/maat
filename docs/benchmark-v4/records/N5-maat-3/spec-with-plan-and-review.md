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
Risk surfaces: api-contract
Approved basis: spec d9c8dbab0648 · plan 372b7f6d77bc · tests da08b9cf6b32

### Decisions

**Objective.** Make `DecompressHandler` (`lib/interceptor/decompress.js`) honour flow control towards the consumer
(FR1, FR2, FR9) and towards the transport (FR3, FR4), hand the consumer one controller of its own (FR5), end an
aborted or failed request exactly once (FR6), make `maxSize` optional and off by default (FR8), and make the retry
controller proxy (`lib/handler/retry-handler.js`) carry a consumer pause onto a replacement connection (FR7).

**Current behaviour (read in the code).** `lib/interceptor/decompress.js:177-198` drains the last decoder with a
`readable` + `read()` loop that ignores the consumer's pause (it only stops on `onResponseData` returning `false`,
which a v2 handler never does), and `read()` with no size concatenates the buffer; `:214-222` and `:234-247` deliver
`onResponseEnd` on the decoder's end whatever the pause; `:332-338` writes into the first decoder ignoring the
`write()` result, so the transport is never paused; the consumer receives the transport's own controller
(`DecoratorHandler` passes the arguments through, `lib/handler/decorator-handler.js:21-23`); `:25` and `:78-81` fix
the default at 64 MiB and refuse `0`. In `lib/handler/retry-handler.js:48-80` `RetryController.pause()` only forwards
to the current `target`, and `onRequestStart` (`:240-250`) re-points `target` to the new connection without re-applying
a pause; `request.js` gives every dispatch a fresh, unpaused `RequestController` (`lib/core/request.js:309-321`).

**D1 — a consumer controller of the interceptor (P1, FR5).** A private class `DecompressController` in
`decompress.js`, created by `DecompressHandler.onRequestStart(controller, context)`, which stores the transport's
controller as `#transport` and calls `super.onRequestStart(this.#controller, context)`. Every later callback the
handler forwards (`onResponseStart`, `onResponseData`, `onResponseEnd`, `onResponseError`, `onRequestUpgrade`) passes
`this.#controller`, never the controller it received, in the decoded, passthrough and failure paths alike. If a
transport calls a response callback without `onRequestStart` first, the controller is created lazily around the
controller of that callback (defensive). Members:
- `pause()` → if not already consumer-paused: set the consumer flag, then the handler's `#onConsumerPause()`;
  `resume()` → if consumer-paused: clear it, then `#onConsumerResume()`; repeated calls are no-ops (FR1 «pause twice,
  resume twice», FR4 «resume without pause», «pause three times»);
- `paused` → the consumer flag only (true from the consumer's `pause()` to its `resume()`);
- `abort(reason)` → records `aborted = true` and `reason` (first call only), calls `#transport.abort(reason)`, then the
  handler's `#onConsumerAbort(reason)` (D4); `aborted` → own flag `||` `#transport.aborted === true`; `reason` → own
  reason, else `#transport.reason ?? null` (before any abort: `false` and `null`);
- `rawHeaders`, `rawTrailers` → getter and setter forwarding to `#transport` (`null` when the transport has none).
The raw-header filtering of a decoded response (`:291-316`) stays as it is, applied on the transport's array, which
the consumer's getter reads.

**D2 — decoded output through a queue, delivered only while the consumer is not paused (P2, FR1, FR2, FR9).**
The last decoder of the chain is consumed with a `'data'` listener (flowing mode: one event per piece the decoder
produced, never a concatenation) that pushes each chunk into `#queue` and calls `#drain()`. `#drain()`:
```
if (this.#draining) return
this.#draining = true
while (this.#queue.length > 0 && !this.#consumerPaused && !this.#terminated) {
  super.onResponseData(this.#controller, this.#queue.shift())
}
this.#draining = false
this.#maybeEnd()
```
(`#maybeEnd` tests `this.#queue.length === 0`; the `!this.#consumerPaused` guard of the `while` is a second line of defence behind `lastDecoder.pause()`).
The reentrancy guard makes a `pause()` + `resume()` inside `onResponseData` change nothing (the outer loop goes on).
Consumer pause (`#onConsumerPause`): `lastDecoder.pause()` (stops the flowing loop at once, so at most the chunk being
emitted joins the queue), then `#updateTransport()`. Consumer resume (`#onConsumerResume`): `#updateTransport()`, then
`#drain()` synchronously (a no-op when called from inside a delivery), then `lastDecoder.resume()` if the consumer is
still not paused. End: the last decoder's `'end'`, for a single decoder and for a chain alike, only sets
`#outputEnded = true` and calls `#maybeEnd()`, which delivers `super.onResponseEnd(this.#controller, this.#trailers)`
once, only when `#outputEnded`, the queue is empty, the consumer is not paused and not `#terminated`, setting
`#terminated` first (so a consumer pausing inside `onResponseEnd` gets no second end). The guard matters because
`Readable` may emit `'end'` on an empty ended stream while paused (`resume_` calls `read(0)`). The `pipeline` callback
of a chain is used for errors only (error → `#fail`; success → nothing): it fires on the last stage's writable
`'finish'`, while that stage's readable buffer may still hold decoded output not yet emitted. The end carries the
transport's trailers (stored in `onResponseEnd`), and `rawTrailers` reads the transport's (`lib/core/request.js:418-420`
sets them before calling the handler). An error reaches the consumer at once, paused or not (`onResponseError` is
never queued). The passthrough path (undecoded response) forwards `onResponseData` and `onResponseEnd` at once with
`this.#controller`, as today: there the transport itself is paused by the consumer (D3).

| input | output |
|---|---|
| 1 MiB gzip body arrived whole and ended; consumer pauses in its first `onResponseData` | 1 chunk, no end while paused; after `resume()` the rest, then 1 end |
| consumer `pause()` then `resume()` inside `onResponseData` | same chunks and end as with no pause |
| empty gzip body, consumer pauses in `onResponseStart` | no `onResponseData`; end only after `resume()`, once |
| consumer pauses inside `onResponseEnd` | no second end |
| decode error while consumer paused | `onResponseError` at once, no end |

**D3 — two pause reasons for the transport (P3, FR3, FR4).** Flags `#consumerPaused` (D1) and `#decoderFull`; a flag
`#transportPaused` records a pause this handler made. `onResponseData` (decoded) does
`const ok = firstDecoder.write(chunk)` — always written, also after a pause (a chunk in flight is never dropped) —
and when `ok === false` sets `#decoderFull = true` and registers one `firstDecoder.once('drain', …)` (only if none is
pending) that clears it and calls `#updateTransport()`; then it calls `#updateTransport()` before returning (so the
transport, and `request.js`'s `return !controller?.paused` at `lib/core/request.js:363-364`, see the pause within the
same call). `#updateTransport()`:
```
const want = !this.#inputEnded && !this.#terminated && (this.#consumerPaused || this.#decoderFull)
if (want && !this.#transportPaused) { this.#transportPaused = true; this.#transport.pause() }
else if (!want && this.#transportPaused) { this.#transportPaused = false; if (!this.#inputEnded) this.#transport.resume() }
```
The `want` line is written exactly so because it is the mutation's anchor: its two-reason disjunction appears nowhere else in the file.
A transport whose input has ended is never resumed (its connection may already serve another request). The
backpressure chain: a paused consumer pauses the last decoder, its readable buffer fills, the chain's `pipe` stops,
the first decoder's writable buffer fills, `write()` returns `false`; the consumer's resume flows the last decoder,
and `'drain'` on the first resumes the transport — not before (FR4 first edge case: right after the consumer's
`resume()` the decoder reason still holds). Node 22 zlib streams have a 64 KiB writable high-water mark (measured:
`node -e` on `createGunzip()` → `65536 65536`), so a 256 KiB write returns `false` synchronously.

| state | consumer call | transport calls |
|---|---|---|
| decoder full, consumer never paused | `resume()` | none |
| consumer paused in `onResponseStart`, then a 256 KiB chunk | `resume()` | 1 `pause()` at the consumer's pause; none at its resume; 1 `resume()` at `'drain'` |
| consumer `pause()` ×3 | `resume()` | 1 `pause()`, 1 `resume()` |
| undecoded response | `pause()`, `resume()` | `pause()`, `resume()` |

**D4 — abort and failure end the request once (P4, FR6).** `#onConsumerAbort(reason)`: if `#inputEnded` and not
`#terminated` (the transport has completed and cannot report the abort any more), set `#terminated`, destroy the
decoders, empty the queue, call `super.onResponseError(this.#controller, reason)`. Otherwise the transport reports it
through `onResponseError`, which already delivers once (`:360-371`, guarded by `#terminated`) and now also empties the
queue. `#fail(error)` (decode error, size limit): if not `#terminated` → set `#terminated`, destroy the decoders,
empty the queue, call `#transport.abort(error)` when the input has not ended, then deliver
`super.onResponseError(this.#controller, error)` itself; an error the transport reports back is swallowed by the
`#terminated` guard — one error, no end, whether or not the transport reports back.

**D5 — `maxSize` per stage, `0` = no limit, default `0` (P5, FR8).** `defaultMaxSize = 0`; the constructor (run per
request, inside the `dispatch()` call, `:395`) refuses `!Number.isSafeInteger(maxSize) || maxSize < 0` with
`InvalidArgumentError('maxSize must be a non-negative integer')`. With `maxSize === 0` no `createMaxSizeLimiter` is
inserted between stages and the final-stage count is skipped; with a positive limit both stay as today (each stage
counted on its own; the last stage counted in the `'data'` listener when the chunk is queued, so the error is
delivered at once also while the consumer is paused). The JSDoc of `DecompressHandlerOptions` says `[maxSize=0]`.

| `maxSize` | result |
|---|---|
| omitted, gzip body of 64 MiB + 1 | delivered whole |
| `0`, several MiB | delivered whole |
| `-1`, `1.5`, `Infinity`, `NaN`, `'1024'`, `2 ** 53` | `dispatch()` throws `InvalidArgumentError`, `UND_ERR_INVALID_ARG`, `maxSize must be a non-negative integer` |
| `gzip, deflate`, limit = larger stage output | success |
| body exactly at the limit | success; one byte more → `ResponseExceededMaxSizeError` |

**D6 — the retry proxy remembers the consumer's pause (P6, FR7).** `RetryController` gets `#paused = false`:
`pause()` sets it and forwards to `target`; `resume()` clears it and forwards (always forwarding, as today: the
existing proxy test expects `['pause', 'resume', …]`); `get paused ()` returns `this.#paused || (this.target?.paused ??
false)` (the existing assertion that a paused target reads `paused === true` keeps holding). A new method
```
attach (controller) {
  this.target = controller
  if (this.#paused) controller.pause()
}
```
replaces the assignment in `RetryHandler.onRequestStart` (`this.controllerProxy.attach(controller)`), so a pause the
consumer made before the retry is applied once to the new connection as soon as it starts, and the consumer's
`resume()` resumes it synchronously (`RequestController.resume` calls its `kResume`). The connection-level
`controller.pause()` and `controller.resume()` of `onResponseStartWithRetry` (`:197`, `:202`, `:212`) are unchanged.
With decompress above retry, the decompress transport is the proxy, so its pauses (consumer or decoder) survive the
retry the same way; the byte accounting of the two attempts (`this.start`) is untouched.

**Implications.** Data flow: as above. UI: no implication. Backend: no implication (a library). Validation: D5.
Permission rules: no implication. Migration/persistence: no implication. API contract: the `maxSize` default changes
from 64 MiB to `0` (off) and `0` becomes valid — documented (P7, P8); every public name stays.

**Risks.** A stall when a pause reason is never cleared (mitigated: one `'drain'` listener per episode, `#maybeEnd` on
every resume and on output end, tests with gated transports); reentrant delivery from `resume()` (mitigated: the
`#draining` guard); `resume()` on a completed connection (never: D3). Rollback: revert the seven files; no data.

**Out of scope.** Other interceptors, `fetch()`'s own decoding, new encodings or options, the coding count limit, new
dependencies, the timer-dependent tests named in the spec.

### Touched files
- `lib/interceptor/decompress.js`
- `lib/handler/retry-handler.js`
- `test/interceptors/decompress.js`
- `test/interceptors/decompress-backpressure.js` (new)
- `test/retry-handler-controller-proxy.js`
- `docs/docs/api/Interceptors.md`
- `types/interceptors.d.ts`

### Steps
#### Block B1 — decompress interceptor
writes: `lib/interceptor/decompress.js`, `test/interceptors/decompress.js`, `test/interceptors/decompress-backpressure.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `lib/interceptor/decompress.js` | D1: `DecompressController`, created in `onRequestStart`, passed in every forwarded callback | T3 |
| P2 | `lib/interceptor/decompress.js` | D2: `'data'` listener → `#queue`, `#drain()` with the `#draining` guard, `#maybeEnd()`; replaces the `readable`/`read()` loop and the direct ends | T1 |
| P3 | `lib/interceptor/decompress.js` | D3: `write()` result, `'drain'`, `#updateTransport()` with the two reasons | T2 |
| P4 | `lib/interceptor/decompress.js` | D4: `#onConsumerAbort`, `#fail` delivering once, queue emptied on error | T3 |
| P5 | `lib/interceptor/decompress.js` | D5: default `0`, validation `>= 0` with the new message, no limiter and no count at `0`, JSDoc | T4, U1 |

#### Block B2 — retry handler
writes: `lib/handler/retry-handler.js`, `test/retry-handler-controller-proxy.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `lib/handler/retry-handler.js` | D6: `#paused`, `paused` getter, `attach(controller)` used by `RetryHandler.onRequestStart` | T5 |

#### Block B3 — docs and types
writes: `docs/docs/api/Interceptors.md`, `types/interceptors.d.ts`
after: B1

| id | file | change | test |
|---|---|---|---|
| P7 | `docs/docs/api/Interceptors.md` | `maxSize`: limit per decoding stage, `0` disables it, **Default:** `0` (no limit); the interceptor honours backpressure | — |
| P8 | `types/interceptors.d.ts` | `maxSize` doc comment: per decoding stage, `0` = no limit, `@default 0` | — |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P2 | T1 |
| FR2 | P2 | T1 |
| FR3 | P3 | T2 |
| FR4 | P3 | T2 |
| FR5 | P1 | T3 |
| FR6 | P4 | T3 |
| FR7 | P6 | T5 |
| FR8 | P5 | T4, U1 |
| FR9 | P2 | T1 |
| AC4 | P7, P8 | not verifiable by a test: documentation and a type comment, checked by the code review |

### Strings and data-test
| action | type | value |
|---|---|---|
| removes | string | `maxSize must be a positive integer` |
| adds | string | `maxSize must be a non-negative integer` |

### Test plan
New file `test/interceptors/decompress-backpressure.js` (inside the interceptor suite's glob). Each row is one flat
`test()` with no subtests that loops over its cases, each assertion message naming the case, so the first failing
assertion is the row's red. The consumer is a recorder that fails with `data delivered while paused` or
`end delivered while paused` when a callback arrives while its own `paused` flag is set. T1–T4 dispatch through
`interceptors.decompress(opts)(fakeDispatch)`: the fake transport calls `onRequestStart(ctrl)` with a controller that
records `pause()` / `resume()` calls and keeps a `paused` flag, then delivers the compressed body (whole, or in pieces
of 1 byte, 7 bytes, 1 KiB or 64 KiB), gated on its own `paused` (its `onResponseEnd` too) where the case says so.

| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR9 | `test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end` (new) | first case: 1 MiB body arrived whole and ended, consumer pauses in its first `onResponseData`, for `gzip`, `deflate`, `br`, `zstd`, `gzip, deflate`, `deflate, br`, whole and in 1 KiB pieces → one chunk and no end while paused; then: pause on every chunk with resume on `setImmediate`; pause+resume inside `onResponseData`; pause ×2 and resume ×2; held output delivered in the decoder's pieces (more than one chunk after the resume); a chain (`gzip, deflate`) whose last stage yields 2–3 chunks, consumer pauses on the first and resumes on `setImmediate` → chunks joined equal the body, the end after the last chunk; single-chunk body (also `gzip, deflate` and `br`); empty body paused in `onResponseStart`; pause inside `onResponseEnd` (one end); an error delivered at once while paused; the end carries the trailers and `rawTrailers` reads the transport's; FR9 matrix: every coding and lists up to 5, pieces of 1 byte, 7 bytes and whole, a random pause pattern → chunks joined equal the body, one end after them · red if: `data delivered while paused` | — |
| T2 | FR3, FR4 | `test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder cannot take more` (new) | first case: one 256 KiB random chunk for `gzip`, `br`, `zstd`, `gzip, deflate` → transport paused before `onResponseData` returns, later resumed exactly once with the transport's end still withheld, then the body completes; 64 KiB pieces delivered only while unpaused on a 1 MiB random body → at least one pause, resumes equal pauses; the four FR4 edge cases of the spec as counts of `pause()` / `resume()` on the transport (still paused right after the consumer's `resume()`); a real `Client` and an `Agent` composed with the interceptor, `request({ highWaterMark: 32 * 1024 })`, a 2 MiB response compressing to a few KB, body never read → `body.readableLength` at most 160 KiB once the server has sent everything · red if: `transport not paused` | `lib/interceptor/decompress.js` · `#updateTransport` · `this.#consumerPaused \|\| this.#decoderFull` → `this.#consumerPaused` · red if: `transport not paused` |
| T3 | FR5, FR6 | `test/interceptors/decompress-backpressure.js::one controller and one terminal callback for the consumer` (new) | first case: consumer paused holding decoded data after the input ended, then `abort(reason)` → exactly one `onResponseError` with that very `reason` and nothing after it, with a transport that reports the abort back and one that does not; then: the same controller object in `onRequestStart` and in every later callback for a decoded, a passthrough (`identity`, and a 204) and a decode-failure response; `paused`, `aborted`, `reason` before and after; `rawHeaders` and `rawTrailers` read and assigned through to the transport, decoded raw headers without `content-encoding` and `content-length`; passthrough `pause()` and `resume()` reach the transport; a corrupt gzip body → exactly one `onResponseError`, no end · red if: `end delivered while paused` | — |
| T4 | FR8 | `test/interceptors/decompress-backpressure.js::maxSize counts each stage and is off by default` (new) | first case: no options, a gzip body of 64 MiB + 1 byte → delivered whole; then `maxSize: 0` with several MiB; `gzip, deflate` with a limit equal to the larger stage output → success; a body exactly at a positive limit → success, one byte over → `ResponseExceededMaxSizeError`, also with a consumer pausing and resuming · red if: `Decompressed response size (67108865) exceeded maxSize (67108864)` | — |
| U1 | FR8 | `test/interceptors/decompress.js::should reject invalid maxSize values` | updated: `-1`, `1.5`, `Infinity`, `NaN`, `'1024'`, `2 ** 53` throw `InvalidArgumentError`, code `UND_ERR_INVALID_ARG`, message `maxSize must be a non-negative integer`; `maxSize: 0` does not throw · red if: `maxSize must be a non-negative integer` | — |
| T5 | FR7 | `test/retry-handler-controller-proxy.js::controller proxy carries a consumer pause onto the connection that replaces a broken one` (new) | `RetryHandler`, and `interceptors.retry({ minTimeout: 0 })` alone and below `interceptors.decompress()`, over a fake dispatch: attempt 1 sends `200` with `content-length` and a gzip body minus its last 8 bytes, the consumer pauses on its first chunk, then `onResponseError` with code `ECONNRESET`; attempt 2 must carry `range: bytes=<n>-<end>` and gets a `206` with the last 8 bytes; the new connection's controller gets exactly one `pause()` at `onRequestStart`, the consumer's `paused` stays `true`, the consumer's `resume()` calls the new controller's `resume()` before returning, the bytes of both attempts form the body, no data while paused; without a pause the new connection gets no `pause()` · red if: `new connection not paused` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `test/interceptors/decompress.js` — the existing decode, passthrough (HEAD, 204/304, 4xx/5xx, unsupported coding),
  header-stripping, trailers, repeated `Content-Encoding`, coding-count, positive-`maxSize` and `fetch()`/`request()`
  cases keep passing — compatibility, FR8; run by the gate of the touched module.
- `test/retry-handler-controller-proxy.js` — the four existing proxy cases (safe defaults, forwarding, 206, dispatch
  failure) keep passing — FR7 compatibility.
- `test/retry-handler.js`, `test/interceptors/retry.js`, `test/client-retry-resume-backpressure.js` — retry behaviour
  otherwise unchanged; the first and the third are outside the interceptor glob: `node --test test/retry-handler.js
  test/client-retry-resume-backpressure.js`.

### Plan review changelog
- Round 1 (L1 APPROVED, L2 APPROVED, L3 NEEDS_CHANGES). L3 major `tests/T1 mutation inert behind decoder pause` (`#drain`) → the counterproof moved to T2 on `#updateTransport` (two-reason disjunction → consumer reason only, red `transport not paused`); D2 no longer calls the `while` guard the mutation anchor. L3 major `tests/two counterproofs above std level` (T5 `attach`) → T5 mutation set to `—`.
- Round 2 (delta APPROVED, fresh eyes NEEDS_CHANGES). Fresh-eyes major `D2/chain end before held data` (`pipeline` callback) → verified by `node -e` (pipeline of gunzip + inflate with the last stage paused: «pipeline cb, delivered 16377 of 40000 buffered 23623»); the end now comes from the last decoder's `'end'` for single and chain, the `pipeline` callback only for errors; one chain case added to T1.
- Round 3 (delta APPROVED, fresh eyes APPROVED): S2 approves on fingerprint e468fb1c7a5c.
- Notes for the implementer (minor and nit findings, not applied):
  - L2: in D6, the consumer's `resume()` resumes the new connection synchronously only once its response has started (`kResume` is set in `request.js` `onResponseStart`); before that it only clears the flag.
  - L1, L2 and fresh eyes r3: `retry-handler.js` `onResponseStartWithRetry` calls `controller.resume()` (`:197`, `:202`), which clears a consumer pause on a connection that is not replaced; this is pre-existing and outside FR7. Do not "fix" it in `attach`.
  - L1: the passthrough path never sets `#inputEnded`, so a passthrough consumer resuming after `onResponseEnd` would call `resume()` on a completed transport. Consider a passthrough-ended flag.
  - L1: no traceability row for AC2; no existing test pins the 64 MiB default (searched `67108864`, `64 * 1024 * 1024` under `test/`: 0 hits), so only U1 is updated.
  - L1 nit: a `HEAD` request skips the handler, so an invalid `maxSize` does not throw for `HEAD`. Do not test it.
  - L3 and fresh eyes r3: T3's first failure on the base is probably `data delivered while paused` rather than `end delivered while paused`. To make the stated red reachable, let T3's first case hold one single decoded chunk.
  - L3: T4's exact-limit and over-limit cases without a pause repeat `test/interceptors/decompress.js` (exact limit and over limit); only the pause/resume variant is new. T5 runs `RetryHandler` and `interceptors.retry()` over the same code. T2 runs both a `Client` and an `Agent`: one of each pair is enough.
  - Delta r2: T2's first case must have no consumer pause, or the counterproof cannot go red.
  - Fresh eyes r2: a repeated `onRequestStart` (retry below decompress, before headers) should reuse the existing `DecompressController` and its state.
  - Fresh eyes r2 nit: the two-reason disjunction of `#updateTransport` must stay unique in the file (mutation anchor).
  - Delta r3 nit: the `resume_`/`read(0)` justification in D2 is imprecise; the `!#consumerPaused` guard of `#maybeEnd` holds whatever the cause.
  - Delta r3: a `pipeline` error arriving after the end (premature close when the decoders are destroyed) is swallowed by the `#terminated` guard set first in `#maybeEnd`.
  - Fresh eyes r3: a consumer pause in `onRequestStart` comes before the decoders exist. When the chain is set up, call `lastDecoder.pause()` right after attaching `'data'` if `#consumerPaused` is already set, and make it a no-op when there is no decoder.
Metrica ciclo: giri=3 · R1=2/3 · delta=0/2 · gate=1/2 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=api-contract · formato=2 · taglia=piena
- note (defensive deviation, 03-implement): defensive: lane 1: lib/interceptor/decompress.js:571 — passthrough onResponseEnd sets #inputEnded so a later consumer resume never resumes a completed transport — implementer note L1; pause and resume before the end still reach the transport, foreseen cases unchanged
- note (defensive deviation, 03-implement): defensive: lane 1: lib/interceptor/decompress.js:240 — #onConsumerAbort delivers its own onResponseError only while a decoding chain is active — the decoded chain is cleared only together with #terminated, so D4 behaviour is unchanged for every foreseen case; prevents an error after a passthrough end

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot 889c65bf6648 — gates tests-undici controlli-undici at the current key (evidence/a38d6158392c…), counterproofs red on assertion · 2026-12-19T16:37:57Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/a38d6158392c)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end) |
| FR2 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end) |
| FR3 | test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder cannot take more; T2 | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder cannot take more) |
| FR4 | test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder cannot take more | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused while the consumer or the decoder cannot take more) |
| FR5 | test/interceptors/decompress-backpressure.js::one controller and one terminal callback for the consumer | not covered (no result: test/interceptors/decompress-backpressure.js::one controller and one terminal callback for the consumer) |
| FR6 | test/interceptors/decompress-backpressure.js::one controller and one terminal callback for the consumer | not covered (no result: test/interceptors/decompress-backpressure.js::one controller and one terminal callback for the consumer) |
| FR7 | test/retry-handler-controller-proxy.js::controller proxy carries a consumer pause onto the connection that replaces a broken one | not covered (no result: test/retry-handler-controller-proxy.js::controller proxy carries a consumer pause onto the connection that replaces a broken one) |
| FR8 | test/interceptors/decompress-backpressure.js::maxSize counts each stage and is off by default; test/interceptors/decompress.js::should reject invalid maxSize values | not covered (no result: test/interceptors/decompress-backpressure.js::maxSize counts each stage and is off by default; test/interceptors/decompress.js::should reject invalid maxSize values) |
| FR9 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end) |
| AC4 | — | not covered (no test ID) |
Verification: VERIFIED (finalize.sh: gates tests-undici controlli-undici at the current key (evidence/a38d6158392c…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base d2cc4cf842f5d36fa96ef06ea9632d74cf2ac07d · tree 1b591d5657391e6bf15188ee576007dda6c32d53 · fingerprint 2c4da82cdd7e · 7 paths
<details><summary>Manifest (7 paths)</summary>

Scope:
docs/docs/api/Interceptors.md
lib/handler/retry-handler.js
lib/interceptor/decompress.js
test/interceptors/decompress-backpressure.js
test/interceptors/decompress.js
test/retry-handler-controller-proxy.js
types/interceptors.d.ts

Excluded:
</details>

Reviewed contract: spec d9c8dbab0648 · plan 372b7f6d77bc
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests (touched module, level std) | yes | gates.sh (driver) on touched.txt | VERIFY (driver, in parallelo) | driver (evidence/) |
| lint (touched) | yes | gates.sh (driver) eslint on touched files | VERIFY (driver, in parallelo) | driver (evidence/) |
| plan: counterproof T2 on `#updateTransport` | yes | counterproof T2 (driver) | VERIFY (driver, in parallelo) | driver (counterproof/T2.json) |
| static review | yes | implementation-reviewer round 1 | PASS | APPROVED, 0 blocker/major |

### Findings
| key | severity | state |
|---|---|---|
| tests/absence assertions rely fixed sleeps@T5 | minor | OPEN |
| tests/redundant Agent and limit cases@T2 | minor | OPEN |

No blocking findings. Defensive deviations (decompress.js passthrough `#inputEnded`; `#onConsumerAbort` decoder-chain guard) judged purely defensive: no foreseen case changes.

Optional suggestions (not applied):
- minor: `test/retry-handler-controller-proxy.js` (T5) and T1/T3 assert absence of events with fixed `sleep(30–50)`; an event-driven wait would be stronger.
- minor: T2's `Agent` variant and T4's non-pausing exact/over-limit cases repeat existing coverage (plan note L3).
