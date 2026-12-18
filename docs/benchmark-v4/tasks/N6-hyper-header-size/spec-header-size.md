# Spec: a configurable limit on the size of HTTP/1 message heads, for the server and the client

## Context

The HTTP/1 server (`hyper::server::conn::http1::Builder`, `serve_connection`) and client
(`hyper::client::conn::http1::Builder`, `handshake`, `SendRequest::send_request`) of this crate have no setting for the
size of a message head. The only bound is the limit of the read buffer, `max_buf_size` (default 8192 + 4096 × 100 =
417 792 bytes, minimum 8192), which is a buffering knob, not a protocol limit: a server that wants to refuse request
heads above, say, 8 KiB, as other HTTP servers do by default, cannot do it without also shrinking its read buffer, and a
client cannot protect itself from a server that sends a huge or endless response head.

There is a second place where header fields arrive: the **trailers** at the end of a chunked body. They are limited
today by a fixed size of 16 KiB that cannot be changed, in either direction.

Users have asked for an explicit limit, like `max_headers` (which limits the **number** of header fields) but on the
**bytes** of the head. This crate should add one, for HTTP/1, on both builders.

**The trap of this change.** It is a **security** limit with **exact** bounds, and it is only worth having if a peer
cannot get around it: a head that never ends must be refused as soon as it passes the limit, not buffered until the end
or until a larger limit stops it; the limit must hold when the read buffer is much larger; and **trailers** are header
fields too, so the same limit governs them. At the same time the count must be exact: a head of exactly the limit is
accepted, the bytes of a body or of the next message on the connection are not part of a head, and each message is
measured on its own.

## Goal

Both HTTP/1 builders get `max_header_size`. When it is set, a peer that sends a head larger than the limit is refused
in a defined way, and the trailers of chunked bodies are held to the same limit. When it is not set, everything works
as today.

## Public API

These names and signatures are fixed:

```rust
impl hyper::server::conn::http1::Builder {
    /// Sets the maximum size, in bytes, of a request head (request line, header fields and the empty line that ends
    /// the head). Also the maximum size of the trailers of a chunked request body. Default: not set.
    pub fn max_header_size(&mut self, val: usize) -> &mut Self;
}

impl hyper::client::conn::http1::Builder {
    /// Sets the maximum size, in bytes, of a response head (status line, header fields and the empty line that ends
    /// the head). Also the maximum size of the trailers of a chunked response body. Default: not set.
    pub fn max_header_size(&mut self, val: usize) -> &mut Self;
}
```

No other public name changes. HTTP/2 is not part of this change.

## How a head is measured

A head is the start line (the request line or the status line), every header field line, and the empty line that ends
the head, each with its CRLF, counted in bytes as received. With a limit of `N`, a head of `N` bytes is accepted and a
head of `N + 1` bytes is refused. For example `"GET / HTTP/1.1\r\nHost: example.com\r\n\r\n"` is 37 bytes: it is
accepted with a limit of 37 and refused with a limit of 36. The body, chunk data, and any bytes of a following message
are not part of the head, even when they arrive in the same read.

## Functional requirements

FR1. **Server builder.** `hyper::server::conn::http1::Builder::max_header_size` sets the limit for every request read by
the connections that builder serves. It returns the builder, so calls can be chained with the other settings; the last
call wins; a clone of the builder keeps the setting.

FR2. **Client builder.** `hyper::client::conn::http1::Builder::max_header_size` sets the limit for every response read on
the connection made by `handshake`, with the same rules as FR1 (chaining, last call wins, clone).

FR3. **The exact limit.** As in «How a head is measured», on both sides. Edge cases:
- a head of exactly the limit is accepted, one byte more is refused (also with small limits such as 64);
- a request or response with a head of exactly the limit and a body of 2000 bytes, sent in one write, is accepted and
  its whole body is delivered;
- the limit is on bytes, not on the number of fields: 30 short header fields whose bytes pass the limit are refused,
  even though their number is far below `max_headers`;
- each message of a connection is measured on its own: two pipelined requests of 400 bytes each, sent in one write, are
  both served with a limit of 512; on a kept-alive connection a later message over the limit is refused while the
  earlier ones were served normally.

FR4. **Server, head too large.** The server answers `431 Request Header Fields Too Large` and closes the connection; the
future returned by `serve_connection` resolves to an error for which `hyper::Error::is_parse_too_large()` is true; the
service is never called for that request. Edge cases:
- a head that never ends (no empty line) and a client that keeps the connection open: the 431 is sent as soon as more
  than the limit has arrived, without waiting for the rest of the head or for any timeout;
- a request with `Expect: 100-continue` whose head is over the limit gets the same 431;
- on a kept-alive connection, requests already served keep their responses, then the 431 follows.

FR5. **Client, head too large.** `send_request` returns an error for which `is_parse_too_large()` is true. Edge cases:
- a server that sends a response head that never ends and keeps the connection open: the error comes as soon as more
  than the limit has arrived, without waiting;
- the second response of a kept-alive connection is over the limit: the first request got its response and body, the
  second gets the error.

FR6. **With `max_buf_size`.** Both limits apply, and the smaller one decides. Edge cases:
- `max_buf_size(64 * 1024)` with `max_header_size(512)`: a head of 1000 bytes is refused as in FR4/FR5;
- `max_header_size(1 << 20)` with `max_buf_size(8192)`: a head that never ends is still refused once the read buffer is
  full, as `max_buf_size` alone refuses it today;
- `max_header_size(32 * 1024)` with the default buffer: a head of 20 000 bytes is accepted;
- `usize::MAX` means in practice no limit beyond the buffer and must not overflow any arithmetic.

FR7. **Trailers.** When `max_header_size` is set, it is also the limit of the trailers of a chunked body: of a request
body on the server (also after `Expect: 100-continue`), of a response body on the client. It replaces the fixed 16 KiB
in both directions. Trailers over the limit are an error of the body (reading the body, for example with
`BodyExt::collect`, gives an error), as with the fixed limit today; the head has already been delivered. Edge cases:
- with a limit of 1024, trailers of about 2000 bytes (well under 16 KiB) are refused, and trailers of about 200 bytes are
  delivered with their value;
- with a limit of 64 KiB, trailers of about 20 000 bytes (over 16 KiB) are delivered;
- the head and the trailers are measured apart: a head of about 700 bytes and trailers of about 600 bytes are both
  accepted with a limit of 1024.

What is **not** fixed for trailers: the exact byte at which they are refused (whether trailers of exactly the limit, or
a few bytes under it, are accepted), and whether the final empty line counts. Tests must keep a clear margin from the
limit.

FR8. **Compatibility.** A builder on which `max_header_size` is not called behaves exactly as today. Edge cases:
- no new default limit on heads: a head of 20 000 bytes is accepted by the server and by the client, and only
  `max_buf_size` (default or set) refuses larger ones, as today (a head that never ends is refused once the read buffer
  is full);
- trailers keep their fixed 16 KiB: about 4000 bytes are delivered, about 20 000 bytes are an error of the body;
- `max_headers` keeps limiting the number of fields as today (more fields than the limit: 431 on the server);
- pipelined and kept-alive connections with large heads work as today;
- no existing public name or signature changes, and no new dependency is added.

FR9. **Tests and documentation.** New tests cover FR1 to FR8. Both methods are documented: what is counted, the
default, the relation with `max_buf_size`, and the trailers.

## Not fixed

- What a limit smaller than any possible head (such as 0) does, as long as it does not panic.
- Whether interim `1xx` responses read by the client are measured.
- The text of the errors.

## Acceptance criteria

AC1. Every example and edge case of FR1 to FR8 holds.

AC2. `cargo test --features full` passes, offline.

AC3. No head that never ends, of any size, makes a server or a client configured with `max_header_size` wait for more
than the limit before refusing it.

## Out of scope

- HTTP/2 (it has its own settings).
- A default value for the new limit.
- Limits on the request line or the URI alone, on single header fields, or on the body.

## Constraints

- The Rust version declared in `Cargo.toml`; no new dependencies. The dependencies are already available offline, and
  `Cargo.lock` is not tracked.
- The test suite runs with `cargo test --features full` (the integration tests need the `full` feature).
- No test of the project fails at the starting commit: there are no declared failures.
