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

## Implementation plan
Plan format: 2
Plan status: APPROVED
Test level: std
Risk surfaces: api-contract
Approved basis: spec 5e950eb9f442 · plan af5c1aee2e23 · tests 8af81082f4a1

### Decisions
**D1 — where the head is measured.** Two checks, both on the read path that every HTTP/1 head already crosses
(`Buffered::parse` in `src/proto/h1/io.rs:174` → `role::parse_headers` in `src/proto/h1/role.rs:73` →
`Server::parse` / `Client::parse`), so server and client share them:
- *complete head* (inside `Server::parse` and `Client::parse`, not in `role::parse_headers`): the head length is the
  `len` that httparse returns in its `Complete` arm (`Server::parse`, `role.rs:181`, `parsed_len`; `Client::parse`,
  `role.rs:1054`, `len`), i.e. exactly what `buf.split_to(len)` then removes (`role.rs:220`, `role.rs:1087`). Bytes of a
  body or of a following message are still in the buffer and are not counted. Refused when that length `> max`.
  `Client::parse` loops over 1xx interim heads (`role.rs:1032-1033`, the loop that splits each head at `role.rs:1087` and
  parses again after the 1xx callback) and may consume interim heads and the final head in one call, so a measure
  around the whole `T::parse` call would sum them and depend on TCP segmentation; the check sits in the `Complete` arm
  inside the loop, so each 1xx head and the final head are measured on their own.
- *incomplete head* (`Buffered::parse`, the branch where `parse_headers` returned `None`, `io.rs:201`): when the buffer
  already holds `curr_len >= max` bytes (and `curr_len > 0`) and the head is still not complete, the head is at least
  `curr_len + 1 > max` bytes: refused at once, without reading more. This is what refuses a head that never ends as soon
  as more than the limit has arrived (FR4, FR5, AC3) independently of `max_buf_size`; the existing `max_buf_size` check
  right below stays, so the smaller of the two decides (FR6).
Both return the existing too-large error (`crate::Error::new_too_large()` / `Parse::TooLarge`), which already gives
`is_parse_too_large() == true` (`src/error.rs:193`) and, on the server, the automatic
`431 Request Header Fields Too Large` and close (`Server::on_error`, `role.rs:492`). Each complete-head check measures
only the `len` httparse reports for the one head it just parsed (never the buffer, never a sum over a parse call), so
pipelined and kept-alive messages, and each 1xx interim head, are measured on their own (FR3).

| input | output |
|---|---|
| limit 37, `GET / HTTP/1.1\r\nHost: example.com\r\n\r\n` (37 bytes) in one read | accepted (head length 37, not > 37) |
| limit 36, same head | `Parse::TooLarge` → 431 (server) / `is_parse_too_large` (client) |
| limit 64, head of exactly 64 bytes followed by 2000 body bytes in the same read | accepted, body delivered (head length 64) |
| limit 512, buffer holds 512 bytes, no empty line yet | refused at once (head ≥ 513) |
| limit 512, buffer holds 511 bytes, no empty line yet | reads more |
| limit `usize::MAX` | never refused by these checks: only comparisons, no arithmetic on the limit |
| limit 0, head of any size | refused, no panic (not fixed by the spec) |

**D2 — trailers.** The chunked decoder already takes `h1_max_header_size: Option<usize>` and falls back to
`TRAILER_LIMIT` (16 KiB) when it is `None` (`src/proto/h1/decode.rs:181`); `Conn::read_head` passes a hard-coded `None`
at `src/proto/h1/conn.rs:312` (expect-continue path) and `conn.rs:320` (normal path). Passing the configured value
there makes the same limit govern the trailers in both directions and on the 100-continue path (FR7); with no limit set
the value stays `None` and the 16 KiB fallback is unchanged (FR8). `decode.rs` is not touched.

**D3 — plumbing.** `ParseContext` (`src/proto/h1/mod.rs:71`) gains `h1_max_header_size: Option<usize>`, next to
`h1_max_headers`; `Conn` keeps it in `State` (default `None`) with a setter `set_http1_max_header_size`, like
`set_http1_max_headers` (`conn.rs:140`). Every `ParseContext { .. }` literal gets the field: `conn.rs` (1), `io.rs` (2:
the rebuild in `Buffered::parse` copies `parse_ctx.h1_max_header_size`, the unit test uses `None`), `role.rs` (21 unit
test literals, all `None`).

**D4 — builders.** Both builders store `h1_max_header_size: Option<usize>` (default `None`; `#[derive(Clone)]` is
already on both, so a clone keeps it); `max_header_size(&mut self, val: usize) -> &mut Self` sets `Some(val)` and
returns `self` (chaining, last call wins); `serve_connection` / `handshake` call `conn.set_http1_max_header_size(max)`
only when it is `Some`. The doc comment says: what is counted (start line, header lines, final empty line, CRLFs), the
default (not set: only `max_buf_size` bounds a head), the relation with `max_buf_size` (both apply, the smaller one
decides), the trailers (the same limit replaces the fixed 16 KiB), and the error (431 + `is_parse_too_large` on the
server, `is_parse_too_large` from `send_request` on the client); on the client it also says that each interim 1xx head
is measured on its own, not summed with the final head. No `assert!` on the value (0 must not panic).

Current behaviour: no head-size setting; heads bounded only by `max_buf_size`; trailers by a fixed 16 KiB.
Proposed behaviour: as above; nothing changes when `max_header_size` is not called.
Data-flow implications: the limit travels builder → `Conn` state → `ParseContext` / `Decoder`; nothing else.
UI implications: no implication. Backend implications: library only, HTTP/1 read path. Validation rules: D1.
Permission rules: no implication. Migration/persistence implications: no implication.
Risks: an off-by-one in either check (T1, T2 with exact bounds); a check that counts body bytes (T1 body and pipelined
cases); the incomplete-head check firing on an empty buffer between kept-alive messages (guarded by `curr_len > 0`, T1
kept-alive case). HTTP/2: not touched.
Rollback: revert the eight files; no persisted state.
Out of scope: HTTP/2, a default value, limits on the URI or on single fields, `src/ffi`.

### Touched files
- `src/proto/h1/mod.rs`
- `src/proto/h1/conn.rs`
- `src/proto/h1/io.rs`
- `src/proto/h1/role.rs`
- `src/server/conn/http1.rs`
- `src/client/conn/http1.rs`
- `tests/server.rs`
- `tests/client.rs`

### Steps
#### Block B1 — core
writes: `src/proto/h1/mod.rs`, `src/proto/h1/conn.rs`, `src/proto/h1/io.rs`, `src/proto/h1/role.rs`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/proto/h1/mod.rs` | `ParseContext`: add `h1_max_header_size: Option<usize>` after `h1_max_headers` (D3) | T1, T3 |
| P2 | `src/proto/h1/conn.rs` | `State.h1_max_header_size: Option<usize>` (init `None` in `Conn::new`); `pub(crate) fn set_http1_max_header_size(&mut self, val: usize)` setting `Some(val)`; `read_head` passes `h1_max_header_size: self.state.h1_max_header_size` in its `ParseContext`, and replaces both `let h1_max_header_size = None; // TODO ...` lines (312, 320) by `self.state.h1_max_header_size` as the third argument of `Decoder::new` (D2) | T4, T5 |
| P3 | `src/proto/h1/io.rs` | `Buffered::parse`: copy `h1_max_header_size: parse_ctx.h1_max_header_size` into the rebuilt `ParseContext`; in the `else` branch, right after `let curr_len = self.read_buf.len();` (`io.rs:204`) and before the `max_buf_size` check: `if let Some(max_header_size) = parse_ctx.h1_max_header_size {` / `if curr_len > 0 && curr_len >= max_header_size {` / `debug!("max_header_size ({}) reached, closing", max_header_size);` / `return Poll::Ready(Err(crate::Error::new_too_large()));` (D1, incomplete head); the unit-test literal (`io.rs:695`) gets `h1_max_header_size: None` | T2, T3 |
| P4 | `src/proto/h1/role.rs` | `parse_headers` is not changed. `Server::parse`: in the `Ok(httparse::Status::Complete(parsed_len))` arm (`role.rs:181`), right after its `trace!`, `if ctx.h1_max_header_size.map_or(false, \|max\| parsed_len > max) {` / `return Err(Parse::TooLarge);` / `}`. `Client::parse`: in the `Ok(httparse::Status::Complete(len))` arm inside the 1xx loop (`role.rs:1054`), right after its `trace!`, `if ctx.h1_max_header_size.map_or(false, \|max\| len > max) {` / `return Err(Parse::TooLarge);` / `}` (D1, complete head: each 1xx head and the final head on their own); the 21 unit-test `ParseContext` literals get `h1_max_header_size: None` | T1, T3 |

#### Block B2 — builders
writes: `src/server/conn/http1.rs`, `src/client/conn/http1.rs`
after: B1

| id | file | change | test |
|---|---|---|---|
| P5 | `src/server/conn/http1.rs` | field `h1_max_header_size: Option<usize>` (init `None` in `Builder::new`); `pub fn max_header_size(&mut self, val: usize) -> &mut Self` with the doc of D4, placed after `max_headers`; `serve_connection`: `if let Some(max) = self.h1_max_header_size { conn.set_http1_max_header_size(max); }` next to `set_http1_max_headers` | T1, T2, T4 |
| P6 | `src/client/conn/http1.rs` | same as P5 on the client `Builder`: field, init in `Builder::new`, method after `max_headers` with the doc of D4, and in `handshake` `if let Some(max) = opts.h1_max_header_size { conn.set_http1_max_header_size(max); }` | T3, T5 |

#### Block B3 — tests
writes: `tests/server.rs`, `tests/client.rs`
after: B2

| id | file | change | test |
|---|---|---|---|
| P7 | `tests/server.rs` | three new `#[tokio::test]` functions T1, T2, T4 (raw `std::net::TcpStream` client in a thread, `setup_tcp_listener`, `http1::Builder::new()...serve_connection`, as `max_buf_size` at `tests/server.rs:2730`), each sub-case on its own connection unless it is about keep-alive or pipelining; socket read timeouts (≤ 5 s) so a missing 431 fails instead of hanging. Unlike `tests/server.rs:2735` (handle discarded), every client thread's `JoinHandle` is kept and `.join().unwrap()`-ed after `serve_connection` resolves (or the thread runs in `tokio::task::spawn_blocking(...)` whose handle is `.await.unwrap()`-ed), so a panic with the named message fails the test; for the `431` sub-cases of T1 (c), (d), (f), (h) the test body also asserts that `serve_connection` resolved to an error with `is_parse_too_large()`. Each request (or pipelined group of requests, head plus body) is sent with a single `write_all`, so the head arrives in one read on loopback | T1, T2, T4 |
| P8 | `tests/client.rs` | two new `#[tokio::test]` functions T3, T5 inside `mod conn` (raw `std::net::TcpListener` server in a thread via `setup_std_test_server`, `conn::http1::Builder::new()...handshake(tcp_connect(&addr))`, as at `tests/client.rs:2262`), client calls wrapped in `tokio::time::timeout` (≤ 5 s). Every server thread's `JoinHandle` is kept and `.join().unwrap()`-ed after the client future resolves (or the thread runs in `tokio::task::spawn_blocking(...)` whose handle is `.await.unwrap()`-ed), so a panic in the server thread fails the test. Each response (or group of responses meant to arrive together, e.g. the 100 Continue plus final head of T3, head plus body) is sent with a single `write_all` | T3, T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P1, P2, P4, P5, P7 | T1 |
| FR2 | P1, P2, P4, P6, P8 | T3 |
| FR3 | P3, P4, P7, P8 | T1, T3 |
| FR4 | P3, P5, P7 | T2 |
| FR5 | P3, P6, P8 | T3 |
| FR6 | P3, P7, P8 | T2, T3 |
| FR7 | P2, P7, P8 | T4, T5 |
| FR8 | P2, P5, P6, P7, P8 | T1, T3, T4, T5 |
| FR9 | P5, P6, P7, P8 | not verifiable by a test: FR9 asks for the tests T1–T5 themselves and for the doc comments of P5 and P6, which the code review reads |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR8 | `tests/server.rs::max_header_size_server_exact_limit` (new) | sub-cases in this order, each response checked by its status line, each failure by an `assert!`/`panic!` message naming the case: (a) default builder, a head of ~20 000 bytes → `200` (FR8); (b) `max_header_size(37)` and the 37-byte head of the spec → `200`; (c) `max_header_size(36)`, same head → `431`, message `server limit 36: expected 431`; (d) limit 64: head of exactly 64 bytes → `200`, 65 → `431`; (e) limit 64, head of exactly 64 bytes with `content-length: 2000` and the body in one write → `200` and the service received all 2000 bytes; (f) limit 256, 30 short fields over 256 bytes → `431`; (g) limit 512, two pipelined 400-byte requests in one write → two `200`; (h) limit 512 kept-alive: a small request → `200`, then a 1000-byte head → `431`; (i) `max_header_size(10).max_header_size(37)`, and a `.clone()` of a builder set to 37 → the 37-byte head `200`; a `.clone()` of a builder set to 36 → `431`. red if: `server limit 36: expected 431` | `src/proto/h1/role.rs` · `Server::parse` · `if ctx.h1_max_header_size.map_or(false, \|max\| parsed_len > max) {` → `if false {` · red if: `server limit 36: expected 431` |
| T2 | FR4, FR6 | `tests/server.rs::max_header_size_server_refusal` (new) | (a) limit 512, the client writes 1000 bytes of a head with no empty line and keeps the socket open: the `431` arrives before the 5 s read timeout (on timeout the message is `server never-ending head: expected 431`); `serve_connection` resolves to an error with `is_parse_too_large()`; a service call counter stays 0; (b) limit 512, an `Expect: 100-continue` head of 1000 bytes → `431`; (c) `max_buf_size(64 * 1024)` + limit 512, head of 1000 bytes → `431`; (d) `max_header_size(1 << 20)` + `max_buf_size(8192)`, a never-ending head of 10 000 bytes → `431`; (e) `max_header_size(32 * 1024)`, head of 20 000 bytes → `200`; (f) `max_header_size(usize::MAX)`, head of 20 000 bytes → `200`. red if: `server never-ending head: expected 431` | `src/proto/h1/io.rs` · `Buffered::parse` · `if curr_len > 0 && curr_len >= max_header_size {` → `if false {` · red if: `server never-ending head: expected 431` |
| T3 | FR2, FR3, FR5, FR6, FR8 | `tests/client.rs::max_header_size_client_limits` (new) | (a) default builder, a response head of ~20 000 bytes → `Ok` (FR8); (b) `max_header_size(38)`, response `HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n` (38 bytes) → `Ok`; (c) `max_header_size(37)`, same response → `Err` with `is_parse_too_large()`, message `client limit 37: expected is_parse_too_large`; (d) limit = the exact head length, head + 2000-byte body in one write → `Ok` and the whole body collected; (e) limit 512, a response head that never ends, the server keeps the socket open → `Err` `is_parse_too_large()` before the 5 s timeout; (f) limit 512 kept-alive: first response small with a body → `Ok` + body, second response with a 1000-byte head → `Err` `is_parse_too_large()`; (g) `max_buf_size(64 * 1024)` + limit 512, head of 1000 bytes → `Err` `is_parse_too_large()`; (h) `max_header_size(10).max_header_size(38)`, and a `.clone()` of a builder set to 38 → `Ok` on the response of (b); (i) `max_header_size(38)`, the server writes `HTTP/1.1 100 Continue\r\n\r\n` followed by the 38-byte final head of (b) in ONE write → `Ok` (each head measured on its own, not summed). red if: `client limit 37: expected is_parse_too_large` | — |
| T4 | FR7, FR8 | `tests/server.rs::max_header_size_server_trailers` (new) | chunked request bodies with trailers; the service collects the body (`BodyExt::collect`) and answers `200` with the trailer value in the body, or `500` when the body is an error: (a) default builder, trailers of ~4000 bytes → delivered, ~20 000 bytes → body error (FR8); (b) limit 1024, trailers of ~200 bytes → delivered with their value; (c) limit 1024, trailers of ~2000 bytes → body error, message `server trailers 2000 over limit 1024: expected body error`; (d) limit 64 KiB, trailers of ~20 000 bytes → delivered; (e) limit 1024, a head of ~700 bytes and trailers of ~600 bytes → delivered; (f) limit 1024 with `Expect: 100-continue`, trailers of ~2000 bytes → body error. red if: `server trailers 2000 over limit 1024: expected body error` | — |
| T5 | FR7, FR8 | `tests/client.rs::max_header_size_client_trailers` (new) | chunked responses with trailers, collected with `BodyExt::collect`: (a) default builder, trailers of ~4000 bytes → delivered, ~20 000 bytes → error (FR8); (b) limit 1024, ~200 bytes → delivered with their value; (c) limit 1024, ~2000 bytes → error, message `client trailers 2000 over limit 1024: expected body error`; (d) limit 64 KiB, ~20 000 bytes → delivered; (e) limit 1024, a head of ~700 bytes and trailers of ~600 bytes → delivered. red if: `client trailers 2000 over limit 1024: expected body error` | — |

Trailer sizes keep a margin of at least 10 % from every limit (FR7, «Not fixed»). On the base, test-red adds the two
`max_header_size` methods as additive no-op stubs (`let _ = val; self`) in `src/server/conn/http1.rs` and
`src/client/conn/http1.rs`, so the test binaries compile and each row goes red on its own message.

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `tests/server.rs::max_buf_size`, `tests/server.rs::max_buf_size_split_header_boundary` — `max_buf_size` alone still refuses with 431 (FR6, FR8);
- `tests/server.rs::header_name_too_long` — 431 on a 64 KiB header name (FR8);
- `tests/client.rs::client_error_parse_too_large` — the client too-large error without the new limit (FR8);
- `src/proto/h1/decode.rs` tests `test_trailer_max_header_size_huge_trailer`, `test_trailer_max_header_size_many_small_trailers`, `test_trailer_max_headers_enforced` — the decoder's trailer limits (FR7, FR8);
- the `role.rs` and `io.rs` unit tests whose `ParseContext` literals P3 and P4 edit — parsing unchanged with `None` (FR8).

### Plan review changelog
- Round 1 (L1 APPROVED, L2 NEEDS_CHANGES, L3 NEEDS_CHANGES).
- L2/client 1xx heads summed (`Client::parse` loop, role.rs:1032) → complete-head check moved per head into `Server::parse` and `Client::parse`; `parse_headers` unchanged; T3 sub-case (i) 100 Continue + final head; T1 mutation on `Server::parse`.
- L3/helper thread panics not failing test (tests/server.rs:2735 pattern) → P7/P8 join helper threads; test-side `is_parse_too_large` asserts on T1 431 sub-cases; one `write_all` per message group.
- rifiutato: L3/stubs only in new files — autore.md (format 2, «The red on the base») says a new symbol on an existing type gets an additive stub in that touched file; the stub paragraph stays.
- Round 2: delta APPROVED, fresh eyes APPROVED (S2: APPROVA on fingerprint 49ad3a49b46f).
- Note for the implementer (minor, not applied): leading CRLFs after a body stay in `read_buf` and httparse counts them in the head length (L1).
- Note for the implementer (minor, not applied): trailer payloads and the ~20 000-byte heads should use a few long fields, well under 100, so the count limits of `h1_max_headers` / httparse do not decide instead of the byte limit (L3).
- Note for the implementer (minor, not applied): T5 overlaps T3/T4 on the shared `read_head` path; kept because FR7 asks for both directions (L3).
- Note for the implementer (minor, not applied): two mutations at std (T1 complete head, T2 incomplete head): two separate central checks (delta, fresh eyes).
- Note for the implementer (nit, not applied): in P8 write `tcp_connect(&addr).await.unwrap()` (tests/client.rs:48, 2260).
- Note for the implementer (nit, not applied): in `Server::parse` the new check runs before the `MAX_URI_LEN` check, so a long URI in an oversized head gets 431, not 414 (not fixed by the spec).
- Note for the implementer (minor, not applied): T2(d) may send just over 8192 bytes (~8300) to narrow the RST window; client side of FR3 «30 fields» and FR6 bullets 2-4 rely on the shared code path; FR6 client coverage is case (g) only.
- Note for the implementer (nit, not applied): `decode.rs:24` TODO above `TRAILER_LIMIT` becomes stale; `client_error_parse_too_large` is a `test!` macro case at tests/client.rs:1224.
Metrica ciclo: giri=2 · R1=3/3 · delta=0/1 · gate=0/1 · rifiutati=1 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api · formato=2 · taglia=piena
- note (defensive deviation, 05-fix): defensive: src/proto/h1/io.rs:206 — lint attribute #[allow(unused_variables)] on the if-let statement so the T2 mutation compiles under deny(warnings) without the tracing feature — lint-only, no change to generated code, behaviour or P3 lines

## Implementation review
Review status: APPROVED
Feature status: IMPLEMENTED
Finalize: IMPLEMENTED — snapshot 8ea81a3acad2 — gates tests-hyper at the current key (evidence/98dbacd2e2ba…), counterproofs red on assertion · 2026-12-19T15:34:43Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/98dbacd2e2ba)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/server.rs::max_header_size_server_exact_limit; T1 | not covered (no result: tests/server.rs::max_header_size_server_exact_limit) |
| FR2 | tests/client.rs::max_header_size_client_limits | not covered (no result: tests/client.rs::max_header_size_client_limits) |
| FR3 | tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::max_header_size_client_limits; T1 | not covered (no result: tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::max_header_size_client_limits) |
| FR4 | tests/server.rs::max_header_size_server_refusal; T2 | not covered (no result: tests/server.rs::max_header_size_server_refusal) |
| FR5 | tests/client.rs::max_header_size_client_limits | not covered (no result: tests/client.rs::max_header_size_client_limits) |
| FR6 | tests/server.rs::max_header_size_server_refusal; tests/client.rs::max_header_size_client_limits; tests/server.rs::max_buf_size; tests/server.rs::max_buf_size_split_header_boundary; T2 | not covered (no result: tests/server.rs::max_header_size_server_refusal; tests/client.rs::max_header_size_client_limits; tests/server.rs::max_buf_size; tests/server.rs::max_buf_size_split_header_boundary) |
| FR7 | tests/server.rs::max_header_size_server_trailers; tests/client.rs::max_header_size_client_trailers | not covered (no result: tests/server.rs::max_header_size_server_trailers; tests/client.rs::max_header_size_client_trailers) |
| FR8 | tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::max_header_size_client_limits; tests/server.rs::max_header_size_server_trailers; tests/client.rs::max_header_size_client_trailers; tests/server.rs::header_name_too_long; tests/client.rs::client_error_parse_too_large; T1 | not covered (no result: tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::max_header_size_client_limits; tests/server.rs::max_header_size_server_trailers; tests/client.rs::max_header_size_client_trailers; tests/server.rs::header_name_too_long; tests/client.rs::client_error_parse_too_large) |
| FR9 | — | not covered (no test ID) |
Verification: VERIFIED (finalize.sh: gates tests-hyper at the current key (evidence/98dbacd2e2ba…), counterproofs red on assertion)
Review basis: SPEC+PLAN
Reviewed snapshot: base 7702960f6d54 · tree 77394bfd8931 · fingerprint a8cdd290724f · 8 paths
Reviewed contract: spec 5e950eb9f442 · plan af5c1aee2e23
Review rounds: 2/3 · post-approval NEEDS_CHANGES: 0/1

<details><summary>Manifest (8 paths)</summary>

Scope:
src/client/conn/http1.rs
src/proto/h1/conn.rs
src/proto/h1/io.rs
src/proto/h1/mod.rs
src/proto/h1/role.rs
src/server/conn/http1.rs
tests/client.rs
tests/server.rs

Excluded:
</details>

### Evidence
| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests of touched module hyper (std) | yes | gates.sh tests (driver) | VERIFY (driver, in parallelo) | VERIFY (driver, in parallelo) |
| plan: counterproof T1 on src/proto/h1/role.rs | yes | counterproof T1 (driver) | VERIFY (driver, in parallelo) | VERIFY (driver, in parallelo) |
| plan: counterproof T2 on src/proto/h1/io.rs | yes | counterproof T2 (driver) | VERIFY (driver, in parallelo) | VERIFY (driver, in parallelo) |

### Findings
| Key | Severity | State |
|---|---|---|
| tests/T2d-buffer-overrun-may-RST-race@max_header_size_server_refusal | minor | OPEN |
| tests/helpers-duplicated-across-test-crates@mhs_find | nit | OPEN |

Round 2 (delta src/proto/h1/io.rs, tree 8e74dfc8848d → 77394bfd8931): the declared defensive deviation 05-fix (`#[allow(unused_variables)]` at io.rs:206) only sets a lint level. Generated code, behaviour and the error are unchanged, so it is not a major finding. The T2 mutation string matches exactly once (io.rs:208).

Blocking findings: none.

Optional (suggestions, not applied):
- minor — `tests/server.rs` `max_header_size_server_refusal` (d): it sends 10 000 bytes against `max_buf_size(8192)`, so the server closes with unread data and the resulting RST can race the client's read of the 431. Suggestion: send about 8300 bytes.
- nit — `mhs_find`/`mhs_trailers` are duplicated in `tests/server.rs` and `tests/client.rs` (separate test crates).
