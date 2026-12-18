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
