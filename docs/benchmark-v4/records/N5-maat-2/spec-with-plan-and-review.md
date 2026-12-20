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
Risk surfaces: shared-logic
Approved basis: spec d9c8dbab0648 · plan b6c742b8542e · tests 4aa4a057238c

Objective: the decompress interceptor honours backpressure towards the consumer and towards the transport, the
retry proxy keeps a consumer's pause across a reconnection, and `maxSize` becomes per stage and off by default.

Current behaviour: the decoded output is read in a `'readable'` loop that ignores the consumer's pause
(`lib/interceptor/decompress.js:177`); compressed input is written ignoring the return of `write()`
(`lib/interceptor/decompress.js:334`); a multi-stage chain ends from the `pipeline()` callback
(`lib/interceptor/decompress.js:234`), and a single stage from `'end'` (`:214`) with no regard to a pause; the
consumer receives the transport's own controller; `maxSize` defaults to 64 MiB (`:25`) and `0` is refused (`:79`).
`RetryController.pause()` forwards to the current target only, and `onRequestStart` re-points it with a bare
assignment (`lib/handler/retry-handler.js:246`), so a pause is lost on the new connection.

### Decisions

**D1 — One controller for the consumer.** A class `DecompressController` in `lib/interceptor/decompress.js`, one
instance per `DecompressHandler`, created by `#bind(controller)` at the first callback that carries the transport's
controller (`onRequestStart` normally; `onResponseStart`, `onResponseData`, `onResponseEnd` and `onResponseError` call
`#bind` too, for a transport that skips `onRequestStart`). Every call to the consumer passes this instance, in the
decoded and in the passthrough path. `pause()` / `resume()` set the consumer reason of D2 (a boolean: twice is
once); `abort(reason)` goes to D5; `paused` is that boolean; `aborted` is its own flag or the transport's
`aborted`; `reason` is its own reason, else the transport's, else `null`; `rawHeaders` and `rawTrailers` are a getter
and a setter on the transport's controller (the header filtering of today keeps mutating the transport's
`rawHeaders`, so the consumer reads them without `Content-Encoding` and `Content-Length`).

**D2 — Two reasons, one transport pause.** Fields `#consumerPaused`, `#inputFull`, `#transportPaused`,
`#inputEnded`. `#syncTransport()` is called after every change of a reason: when `#inputEnded` it only clears
`#transportPaused` and calls nothing; otherwise, wanted = `#consumerPaused || #inputFull`; wanted and not
`#transportPaused` → set it and call the transport's `pause()`; not wanted and `#transportPaused` → clear it and call
`resume()`; any other case calls nothing. Input: `onResponseData` of a decoded response always writes the chunk (a
chunk in flight is accepted); when `write()` returns `false` and `#inputFull` is not set, it sets it, registers
`once('drain')` on the first stream of the chain (clear `#inputFull`, `#syncTransport()`), and calls
`#syncTransport()` before returning. In the passthrough path only the consumer reason exists, so the consumer's
pause and resume reach the transport.

| sequence | calls on the transport |
|---|---|
| consumer `pause()` ×3, then `resume()` | 1 `pause()`, 1 `resume()` |
| consumer paused in `onResponseStart`, a 256 KiB random chunk fills the input, consumer `resume()` | still paused after `resume()` returns; 1 `resume()` at `'drain'` |
| input full, consumer pauses, `'drain'` | nothing at `'drain'`; 1 `resume()` at the consumer's `resume()` |
| consumer `resume()` with no pause, input full | nothing |
| our pause outstanding, transport's `onResponseEnd` | flag cleared, no `resume()` |

**D3 — Decoded output held while paused.** `#output` is the last stream of the chain, read in flowing mode:
`'data'` delivers each chunk as the decoder pushed it (never `read()` with no size, which joins the buffered
pieces). `#syncOutput()` calls `this.#output.pause()` when the consumer is paused, `this.#output.resume()` otherwise;
it is called synchronously from the consumer's `pause()` / `resume()`, so a pause inside `onResponseData` stops the
flow before the next chunk, and `pause()` then `resume()` there leaves it flowing. The text `this.#output.pause()`
occurs only in `#syncOutput()` (T1's counterproof). The `'data'` listener returns when the handler is terminated.
A paused output fills its buffer, the decoder stops, `write()` returns `false`, the transport is paused (D2): the
chain is bounded end to end, which is what keeps a `request()` body stream near its high-water mark.

**D4 — Completion waits.** The end comes from the `'end'` event of `#output` in every chain, never from the
`pipeline()` callback (that one fires when the last stream's writable side finishes, before its output is read).
`#finish()`: terminated → return; consumer paused → `#pendingEnd = true`, return; else terminated, cleanup, and
`onResponseEnd` to the consumer with the transport's trailers. A consumer `resume()` with `#pendingEnd` schedules
`process.nextTick` → if still not paused and not terminated, `#finish()`. The transport's `onResponseEnd` in the
passthrough path goes through the same hold. The transport's `onResponseEnd` sets `#inputEnded` and stores the
transport's trailers in both paths (decoded and passthrough, today only inside `if (this.#decompressors.length > 0)`
at `lib/interceptor/decompress.js:345-353`) before the end is held or delivered, so D5's self-termination covers a
held passthrough end. Terminated is set before the consumer's `onResponseEnd`, so a pause
inside it gives no second end.

**D5 — Errors and abort.** A decoder or limiter error → `#fail` as today (the transport's `abort` while the input
is open, else `onResponseError` at once). `onResponseError`: terminated → return; else terminated, every stream
destroyed, the consumer's `onResponseError` at once, paused or not. The consumer's `abort(reason)`: records its own
flag and reason (first call only), calls the transport's `abort(reason)`, then, when `#inputEnded` and not
terminated, ends the request itself through `onResponseError` with that reason; a later report from the transport
finds it terminated and is dropped.

**D6 — `maxSize` per stage, `0` by default.** Default `0`; the constructor (run by `dispatch()` for every
non-`HEAD` request, as today) throws `InvalidArgumentError('maxSize must be a non-negative integer')` when
`!Number.isSafeInteger(maxSize) || maxSize < 0`. The chain pushes each decoder (order as today) followed, when
`maxSize > 0`, by `createMaxSizeLimiter(maxSize)` — the last stage too; `#decompressedSize` and the size check in the
output loop go. One stream → its `'error'` goes to `#fail`; two or more → `pipeline(streams, err => err && #fail)`.
The JSDoc `@property` of `maxSize` states the new default.

| `maxSize` | encodings | decoded | result |
|---|---|---|---|
| omitted | `gzip` | 64 MiB + 1 byte | delivered whole |
| `0` | `gzip` | 4 MiB | delivered whole |
| `1024` | `gzip` | 1 MiB | `ResponseExceededMaxSizeError` |
| larger of the two stages | `gzip, deflate` | stages add up to more | delivered |
| `-1`, `1.5`, `Infinity`, `NaN`, `'1024'`, `2 ** 53` | any | — | `dispatch()` throws `UND_ERR_INVALID_ARG` |

**D7 — Retry keeps the pause.** `RetryController` gets `#paused`: `pause()` sets it and forwards to the target;
`resume()` clears it and forwards; `paused` is `#paused || (target?.paused ?? false)` (an existing test reads a
paused connection through the proxy); a new `attach(controller)` sets the target and, when `#paused`, calls the
new controller's `pause()` once. `RetryHandler.onRequestStart` calls `attach` instead of the assignment. The
handler's own pause and resume of a connection while its policy decides stay as they are.

Data flow, UI, backend, validation beyond D6, permission rules, migration and persistence: no implication.
Risks: the two reasons overwriting each other (D2 table) and an end racing held data (D4); both are T1–T3.
Rollback: revert the four source files. Out of scope: as the spec says.

### Touched files
- `lib/interceptor/decompress.js`
- `lib/handler/retry-handler.js`
- `test/interceptors/decompress-backpressure.js` (new)
- `test/interceptors/decompress.js`
- `docs/docs/api/Interceptors.md`
- `types/interceptors.d.ts`

### Steps
#### Block B1 — decompress interceptor
writes: `lib/interceptor/decompress.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `lib/interceptor/decompress.js` | D6: `maxSize` default `0`, non-negative validation and message, JSDoc | T5, T6 |
| P2 | `lib/interceptor/decompress.js` | D1: `DecompressController`, `#bind`, passed in every consumer call | T3 |
| P3 | `lib/interceptor/decompress.js` | D2: reasons, `#syncTransport()`, `write()` return and `'drain'` | T2 |
| P4 | `lib/interceptor/decompress.js` | D3, D4, D5: flowing output, `#syncOutput()`, `#finish()` with pending end, consumer abort | T1, T3 |
| P5 | `lib/interceptor/decompress.js` | D6: one limiter per stage, pipeline for errors only, `#decompressedSize` removed | T5 |

#### Block B2 — retry handler
writes: `lib/handler/retry-handler.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P6 | `lib/handler/retry-handler.js` | D7: `#paused`, `paused` getter, `attach()`, used by `onRequestStart` | T4 |

#### Block B3 — tests
writes: `test/interceptors/decompress-backpressure.js`, `test/interceptors/decompress.js`
after: none

| id | file | change | test |
|---|---|---|---|
| P7 | `test/interceptors/decompress-backpressure.js` | T1–T5, a mock transport (`interceptors.decompress(opts)(dispatch)`) and real servers | T1, T2, T3, T4, T5 |
| P8 | `test/interceptors/decompress.js` | `should reject invalid maxSize values`: values and message of D6 | T6 |

#### Block B4 — docs and types
writes: `docs/docs/api/Interceptors.md`, `types/interceptors.d.ts`
after: B1

| id | file | change | test |
|---|---|---|---|
| P9 | `docs/docs/api/Interceptors.md` | `maxSize`: per decoding stage, `0` disables, **Default:** `0`; example kept | — |
| P10 | `types/interceptors.d.ts` | `maxSize` JSDoc: per stage, `@default 0` | — |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P4 | T1 |
| FR2 | P4 | T1 |
| FR3 | P3 | T2 |
| FR4 | P3 | T2 |
| FR5 | P2 | T3 |
| FR6 | P4 | T3 |
| FR7 | P6 | T4 |
| FR8 | P1, P5 | T5, T6 |
| FR9 | P4, P5 | T1 |

### Strings and data-test
| action | type | value |
|---|---|---|
| removes | string | `maxSize must be a positive integer` |
| adds | string | `maxSize must be a non-negative integer` |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR2, FR9 | `test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end` (new) | mock transport, whole compressed body then end, for `gzip`, `deflate`, `br`, `zstd`, `gzip, deflate`, `deflate, br`, one piece and 1 KiB pieces: consumer pauses in its first chunk → exactly one chunk and no end, resume → the rest in order, one end; pause per chunk resumed next tick; pause+resume inside a chunk; pause ×2 resume ×2; empty body paused in `onResponseStart`; single-chunk body; pause inside `onResponseEnd`; pieces of 1 byte and random sizes for every encoding and a five-coding list; red if: `onResponseData while paused` | `lib/interceptor/decompress.js` · `#syncOutput` · `this.#output.pause()` → `void 0` · red if: `onResponseData while paused` |
| T2 | FR3, FR4 | `test/interceptors/decompress-backpressure.js::the transport is paused once per episode` (new) | mock transport recording `pause`/`resume`: 256 KiB random chunk paused before `onResponseData` returns (`gzip`, `br`, `zstd`, `gzip, deflate`), one resume without end, body completes; 64 KiB pieces sent only while unpaused on 1 MiB random, pauses = resumes ≥ 1; the D2 table rows; real `Client` with `highWaterMark: 32 * 1024`, 2 MiB body unread: body stream ≤ 160 KiB; red if: `transport not paused` | — |
| T3 | FR5, FR6 | `test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback` (new) | asserted first: abort after the input ended while paused → exactly one `onResponseError` with that reason and nothing after, with and without the transport reporting back; a passthrough (undecoded) response with the consumer paused and its end held, then `abort(r)` → exactly one `onResponseError` with `r` and no `onResponseEnd`, with and without the transport reporting back; then the same controller in every callback (decoded, passthrough, decode failure), `paused`/`aborted`/`reason`, `rawHeaders`/`rawTrailers` read and write through, passthrough pause reaches the transport, a corrupt body gives one error and no end; red if: `expected exactly one onResponseError` | — |
| T4 | FR7 | `test/interceptors/decompress-backpressure.js::a pause survives a retry` (new) | real server, `gzip` body, first connection reset (`ECONNRESET`) before its last 8 bytes, consumer paused on its first chunk, `Range` + `206`: new connection paused at start, consumer `paused` stays `true`, `resume()` resumes it before returning, body whole; with `interceptors.retry()` alone and below `interceptors.decompress()`; without a pause no pause; red if: `data while paused after retry` | — |
| T5 | FR8 | `test/interceptors/decompress-backpressure.js::maxSize is per stage and off by default` (new) | no options: `gzip` of 64 MiB + 1 byte delivered whole (asserted first); `maxSize: 0` with 4 MiB; `gzip, deflate` with the larger stage output as limit succeeds; positive limit exceeded while pausing and resuming → `ResponseExceededMaxSizeError`; exactly at the limit accepted; red if: `exceeded maxSize (67108864)` | — |
| T6 | FR8 | `test/interceptors/decompress.js::should reject invalid maxSize values` | values `-1`, `1.5`, `Infinity`, `NaN`, `'1024'`, `2 ** 53` (no `0`), message `maxSize must be a non-negative integer`; red if: `maxSize must be a positive integer` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `test/interceptors/decompress.js` — decoding, skipped responses, headers, trailers, encoding limit, `maxSize`
  enforcement, retry composition — Compatibility, FR5, FR8.
- `test/interceptors/retry.js` — retried errors, `Range` resumption, abort during backoff — Compatibility, FR7.
- `test/retry-handler-controller-proxy.js`, `test/client-retry-resume-backpressure.js`, `test/retry-handler.js` —
  the proxy reads a paused connection, forwards calls, resumed body not stalled — FR7; outside the interceptor
  suite: `node --test test/retry-handler-controller-proxy.js test/client-retry-resume-backpressure.js test/retry-handler.js`.

### Plan review changelog
- giro 1 (R1, L1) major contract/passthrough held end abort stall (`DecompressHandler.onResponseEnd`, `#inputEnded`) → D4: the transport's end sets `#inputEnded` and trailers in both paths; T3 asserts abort after a held passthrough end.
- nota (L1, minor): `api-contract` could be added to the risk surfaces (maxSize default, consumer controller, `RetryController.attach`); not critical, no floor.
- nota (L1, minor): D1 `aborted`/`reason` also mirror the transport's abort after a decode failure; T3 should assert that reading.
- nota (L1, nit): the no-implication line means persistent data flow.
- nota (L2, minor): `RetryHandler` resumes a raw connection after its policy decides (`retry-handler.js` `onResponseStartWithRetry` / `shouldRetry`), which can lift a pause `attach` applied on a retryable-status retry; outside FR7's scenario, left as is.
- nota (L2, nit): rollback means the six touched files.
- nota (L3, minor): T5's exactly-at-limit sub-check repeats `should allow a decompressed response exactly equal to maxSize`; keep it to the paused variant.
- nota (L3, minor): T3 may also assert that a transport error mid-body while paused reaches the consumer at once.
- nota (L3/gate, nit): P8 must raise the `tspl` plan count of the invalid-values test from 5 to 6.
- nota (gate, nit): the transport's `onResponseEnd` calls `#syncTransport()` after setting `#inputEnded` (D2 table, last row).
- nota (delta, nit): cite `DecompressHandler.onResponseEnd` by symbol, the line range goes stale after P4.
Metrica ciclo: giri=2 · R1=1/3 · delta=0/1 · gate=0/1 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=logica-condivisa · formato=2 · taglia=piena
- note (defensive deviation, 03-implement): defensive: lane 1: lib/interceptor/decompress.js:95-113,231-235,212 — optional chaining (`?.`) when reading the transport's controller (`aborted`, `reason`, `rawHeaders`, `rawTrailers`, `pause`/`resume`/`abort`) — this only matters for a transport that never passes a controller; every case in the plan binds one in its first callback, so nothing it covers changes

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot 3b67976391f0 — gates tests-undici controlli-undici at the current key (evidence/d920dd68cbb6…), counterproofs red on assertion · 2026-12-19T10:32:03Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/d920dd68cbb6)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end; T1 | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end) |
| FR2 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end; test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end; test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback) |
| FR3 | test/interceptors/decompress-backpressure.js::the transport is paused once per episode | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused once per episode) |
| FR4 | test/interceptors/decompress-backpressure.js::the transport is paused once per episode | not covered (no result: test/interceptors/decompress-backpressure.js::the transport is paused once per episode) |
| FR5 | test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback | not covered (no result: test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback) |
| FR6 | test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback | not covered (no result: test/interceptors/decompress-backpressure.js::one consumer controller and one terminal callback) |
| FR7 | test/interceptors/decompress-backpressure.js::a pause survives a retry | not covered (no result: test/interceptors/decompress-backpressure.js::a pause survives a retry) |
| FR8 | test/interceptors/decompress-backpressure.js::maxSize is per stage and off by default; test/interceptors/decompress.js::should reject invalid maxSize values | not covered (no result: test/interceptors/decompress-backpressure.js::maxSize is per stage and off by default; test/interceptors/decompress.js::should reject invalid maxSize values) |
| FR9 | test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end | not covered (no result: test/interceptors/decompress-backpressure.js::a paused consumer receives no decoded data and no end) |
Verification: VERIFIED (finalize.sh: gates tests-undici controlli-undici at the current key (evidence/d920dd68cbb6…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base d2cc4cf842f5d36fa96ef06ea9632d74cf2ac07d · tree ef74d5990d0e0548b9a19d7c208c906bc952e71b · fingerprint 79c6024ce318 · 6 paths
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

Reviewed contract: spec d9c8dbab0648 · plan b6c742b8542e
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests (touched module undici, level std) | yes | gates.sh tests (driver) | VERIFY (driver, in parallelo) | driver evidence |
| lint (touched) | yes | gates.sh controlli (driver) | VERIFY (driver, in parallelo) | driver evidence |
| plan: counterproof T1 on lib/interceptor/decompress.js `#syncOutput` | yes | counterproof T1 (driver, mutations.json) | VERIFY (driver, in parallelo) | counterproof/T1.json |

| key | severity | state |
|---|---|---|
| retry/policy resume lifts carried pause@shouldRetry | minor | OPEN |

Blocking findings: none.

Optional findings (suggestions, not applied):
- minor — `retry/policy resume lifts carried pause@shouldRetry`: on the retryable-status path, `shouldRetry` calls `controller.resume()` on the raw connection (`lib/handler/retry-handler.js:215,220`), which can lift a pause re-applied by `attach()`; already recorded as plan note L2 and outside FR7's scenario.

Defensive deviation (03-implement, optional chaining on the transport controller, `lib/interceptor/decompress.js`): judged purely defensive — `#transport` and the controller are set together in `#bind`, and every case the plan covers binds before use; no observable behaviour, contract or string changes.

Requirement coverage (test IDs): FR1, FR9 → T1 `a paused consumer receives no decoded data and no end`; FR2 → T1, T3; FR3, FR4 → T2 `the transport is paused once per episode`; FR5, FR6 → T3 `one consumer controller and one terminal callback`; FR7 → T4 `a pause survives a retry`; FR8 → T5 `maxSize is per stage and off by default`, T6 `test/interceptors/decompress.js::should reject invalid maxSize values`.
