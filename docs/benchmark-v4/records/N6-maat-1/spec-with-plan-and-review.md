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
Risk surfaces: api-contract, shared-logic
Approved basis: spec 5e950eb9f442 · plan 39924fd12126 · tests 6b88ff221b68

### Objective and current behavior
Objective: an opt-in byte limit on HTTP/1 heads (server requests, client responses) that also replaces the fixed
16 KiB trailer limit when set. Today a head is bounded only by the read buffer: `Buffered::parse`
(`src/proto/h1/io.rs:174-221`) refuses with `Error::new_too_large()` when `read_buf.len() >= max_buf_size`; trailers
are bounded by `TRAILER_LIMIT` (`src/proto/h1/decode.rs:25`), because `Conn::read_head` passes
`h1_max_header_size = None` to `Decoder::new` (`src/proto/h1/conn.rs:312-325`, two TODOs). The chunked decoder
already takes an `Option<usize>` trailer limit (`Decoder::chunked`, `decode.rs:95-111`, `unwrap_or(TRAILER_LIMIT)`
at `decode.rs:181`): only the plumbing from the builders is missing.

### Decisions
**D1 — what is measured, and where (complete heads).** httparse returns `Status::Complete(len)` where `len` is the
number of bytes up to and including the empty line that ends the head; httparse also skips leading empty lines
(`skip_empty_lines`, httparse 1.10.1 `src/lib.rs:489` and `:662`) and counts them in `len`. Those leading `\r`/`\n`
bytes are not part of the head (spec, «How a head is measured»), so they are subtracted. New private helpers in
`src/proto/h1/role.rs`, next to `is_complete_fast`:

```rust
/// Bytes of `\r` / `\n` before the start line: httparse skips them, they are not part of the head.
fn leading_empty_lines(bytes: &[u8]) -> usize {
    bytes.iter().take_while(|b| matches!(**b, b'\r' | b'\n')).count()
}

/// Whether a head that ends `end` bytes into `bytes` is larger than `max` bytes.
pub(super) fn head_too_large(bytes: &[u8], end: usize, max: Option<usize>) -> bool {
    match max {
        Some(max) => end.saturating_sub(leading_empty_lines(bytes)) > max,
        None => false,
    }
}
```

`Server::parse`, branch `Ok(httparse::Status::Complete(parsed_len))` (`role.rs:192`): first statement after the
`trace!`, **before** the `MAX_URI_LEN` check (so an oversized head with a long URI is a 431, not a 414):
`if head_too_large(bytes, parsed_len, ctx.h1_max_header_size) { return Err(Parse::TooLarge); }`.
`Client::parse`, branch `Ok(httparse::Status::Complete(len))` (`role.rs:1052`): same check with `len`, before
`StatusCode::from_u16`. The client loop re-borrows `buf` after each `split_to`, so every response (interim `1xx`
included — the spec leaves them open) is measured on its own. The HTTP/0.9 branch (`len` 0) is not measured.
`Parse::TooLarge` already maps to 431 on the server (`Server::on_error`, `role.rs:492`) and to
`is_parse_too_large()` (`src/error.rs:193-198`); no new error kind.

**D2 — heads that are not complete yet.** An incomplete head is at least `curr_len + 1` bytes long (leading empty
lines excluded), so in `Buffered::parse` (`io.rs`), in the `else` branch right after the existing
`curr_len >= max` check:

```rust
if curr_len > 0
    && super::role::head_too_large(&self.read_buf, curr_len.saturating_add(1), max_header_size)
{
    debug!("max_header_size ({:?}) exceeded, closing", max_header_size);
    return Poll::Ready(Err(crate::Error::new_too_large()));
}
```

with `let max_header_size = parse_ctx.h1_max_header_size;` before the `loop`. This runs after every read, also when
`is_complete_fast` short-circuited the parse, so a head that never ends is refused on the first read that brings the
buffered head to the limit, without waiting for more data or a timeout; with `N` bytes of an unfinished head
buffered and a limit `N` it is refused (it is at least `N + 1`). `curr_len > 0` keeps an empty buffer (before the
first read, or after a `1xx` was consumed) out of the check. A flood of bare empty lines is not a head: it stays
bounded by `max_buf_size`, as today.

| input | output |
|---|---|
| limit 37, `GET / HTTP/1.1\r\nHost: example.com\r\n\r\n` (37 bytes) | accepted |
| limit 36, the same head | 431, `serve_connection` error with `is_parse_too_large()` |
| limit 37, `\r\n` then the same 37-byte head | accepted (leading empty line not counted) |
| limit 512, 600 bytes of a head with no empty line, peer keeps the socket open | 431 right after those bytes are read |
| limit 512, two 400-byte requests in one write | both served (each `Complete(400)`, measured apart) |
| limit = head length, 2000-byte body in the same write | accepted, body delivered (only `len` is measured) |
| limit `usize::MAX`, default buffer, endless head | 431 when the read buffer is full (417 792 bytes); no overflow (`saturating_*`) |
| limit `1 << 20`, `max_buf_size(8192)`, endless head | 431 when 8192 bytes are buffered (buffer check first) |

**D3 — plumbing.** `ParseContext` (`src/proto/h1/mod.rs:71`) gets `h1_max_header_size: Option<usize>` after
`h1_max_headers`. `Conn` `State` (`conn.rs:948`) gets `h1_max_header_size: Option<usize>`, `None` in `Conn::new`,
and `pub(crate) fn set_http1_max_header_size(&mut self, val: usize)` next to `set_http1_max_headers`.
`Conn::read_head` passes it in its `ParseContext` (`conn.rs:239`), and to both `Decoder::new` calls in place of the
two `let h1_max_header_size = None; // TODO …` lines (`conn.rs:312`, `:320`): the `Continue` decoder (Expect:
100-continue) and the `Body` decoder. `Buffered::parse` copies the field into the `ParseContext` it rebuilds
(`io.rs:186`). Every other `ParseContext { … }` literal gets `h1_max_header_size: None` (21 in the tests of
`role.rs`, 1 in the tests of `io.rs`, measured by `grep -n "ParseContext {" -r src`: 24 literals in total).

**D4 — trailers.** No change to the decoder logic: with the setting, `Some(n)` reaches the chunked decoder and
replaces `TRAILER_LIMIT`; without it, `None` keeps 16 KiB. The doc comment of `TRAILER_LIMIT` (`decode.rs:22-24`)
loses its TODO and says it is the default when `max_header_size` is not set. The exact byte of refusal stays as the
decoder has it (`put_u8!`, `len >= limit`): the spec leaves it open.

**D5 — builders.** Server `Builder` (`src/server/conn/http1.rs:71-85`, `#[derive(Clone)]`) and client `Builder`
(`src/client/conn/http1.rs:127-140`, `#[derive(Clone)]`) get a field `h1_max_header_size: Option<usize>` (`None`
in `new()`) and the method of «Public API», which stores `Some(val)` and returns `self` (last call wins, a clone
copies it). `serve_connection` and `handshake` call `conn.set_http1_max_header_size(max)` when set, next to
`set_http1_max_headers`. No assertion on the value (0 must not panic). Rustdoc of each method: what is counted (start
line, header lines, final empty line, CRLFs included; leading empty lines and body not), default not set, both this
and `max_buf_size` apply and the smaller decides, a head is refused as soon as more than the limit has arrived, the
same limit applies to the trailers of a chunked body in place of the fixed 16 KiB, and the error (server: 431 and
`is_parse_too_large()`; client: `send_request` error with `is_parse_too_large()`).

### Touched files
- `src/proto/h1/mod.rs`
- `src/proto/h1/role.rs`
- `src/proto/h1/io.rs`
- `src/proto/h1/conn.rs`
- `src/proto/h1/decode.rs`
- `src/server/conn/http1.rs`
- `src/client/conn/http1.rs`
- `tests/server.rs`
- `tests/client.rs`

### Steps
#### Block B1 — parser core
writes: `src/proto/h1/mod.rs`, `src/proto/h1/role.rs`, `src/proto/h1/io.rs`, `src/proto/h1/conn.rs`, `src/proto/h1/decode.rs`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/proto/h1/mod.rs` | `ParseContext` gets `h1_max_header_size` (D3) | T1, T3 |
| P2 | `src/proto/h1/role.rs` | `leading_empty_lines`, `head_too_large`, check in both `Complete` branches (D1); `h1_max_header_size: None` in the 21 test literals | T1, T3 |
| P3 | `src/proto/h1/io.rs` | partial-head check in `Buffered::parse`, field copied into the rebuilt context (D2); `None` in the test literal | T2, T3 |
| P4 | `src/proto/h1/conn.rs` | state field, `set_http1_max_header_size`, parse context, both `Decoder::new` calls (D3, D4) | T1, T2, T4, T5 |
| P5 | `src/proto/h1/decode.rs` | doc comment of `TRAILER_LIMIT` (D4) | — |

#### Block B2 — builders
writes: `src/server/conn/http1.rs`, `src/client/conn/http1.rs`
after: B1

| id | file | change | test |
|---|---|---|---|
| P6 | `src/server/conn/http1.rs` | field, `max_header_size` with rustdoc, wiring in `serve_connection` (D5) | T1, T2, T4 |
| P7 | `src/client/conn/http1.rs` | field, `max_header_size` with rustdoc, wiring in `handshake` (D5) | T3, T5 |

#### Block B3 — tests
writes: `tests/server.rs`, `tests/client.rs`
after: none

| id | file | change | test |
|---|---|---|---|
| P8 | `tests/server.rs` | T1, T2, T4 | T1, T2, T4 |
| P9 | `tests/client.rs` | T3, T5, at the top level of the file (not inside `mod conn`) | T3, T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P4, P6 | T1 |
| FR2 | P4, P7 | T3 |
| FR3 | P1, P2, P3 | T1, T3 |
| FR4 | P2, P3, P4, P6 | T1, T2 |
| FR5 | P2, P3, P7 | T3 |
| FR6 | P3 | T2, T3 |
| FR7 | P4, P5 | T4, T5 |
| FR8 | P4 | T2, T3, T4, T5 |
| FR9 | P6, P7, P8, P9 | not verifiable by a test: the rustdoc text, checked by the code review; the tests are T1–T5 |

### Other implications
- Data flow: the limit travels builder → `Conn` state → `ParseContext` / chunked decoder; nothing else.
- UI, backend services, validation, permission rules, migration and persistence: no implication.
- API contract: two additive public methods; no existing name or signature changes; no new dependency (`Cargo.toml`
  untouched).
- Risks: a parser shared by client and server (both covered by tests); leading empty lines are not counted (D1/D2),
  their flood is bounded by `max_buf_size` as today; the partial check scans only the leading `\r`/`\n` bytes, so
  its cost is negligible.
- Rollback: revert the nine files; without the setting nothing changes at runtime.
- Out of scope: HTTP/2, a default value, limits on the URI, on single fields or on the body.

### Strings and data-test
no implication (no string or data-test is added or removed; the 431 reason phrase already exists)

### Test plan
Every row is a single `#[tokio::test]` that loops over its cases, each on a fresh connection to a fresh
`serve_connection` / `handshake` over a real loopback TCP socket, like `max_buf_size` (`tests/server.rs:2730`). The
assertions run in the test's own task (any helper thread is joined and its result asserted), so a failure fails the
test. A peer that must «keep the connection open» keeps its socket open and the test waits at most 5 s
(`set_read_timeout` or `tokio::time::timeout`) for the answer: no wait reaches the limit when the feature works.

| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR4 | `tests/server.rs::max_header_size_exact_limit_server` (new) | builder `max_header_size(1).max_header_size(n)`, served through a clone; for `n` in 37 and 64: a head of exactly `n` bytes gets 200, one of `n + 1` bytes gets a response starting `HTTP/1.1 431 `, `serve_connection` returns an error with `is_parse_too_large()`, and a call counter shows the service never ran for it; with `n` 37 the request of «How a head is measured»; head of exactly the limit plus a 2000-byte body in one write: 200 and the service saw all 2000 bytes; 30 short fields over a limit of 256: 431; two pipelined 400-byte requests in one write, limit 512: two 200; kept-alive: one small request gets 200, then an over-limit one gets 431. red if: `over limit: expected 431` | `src/proto/h1/role.rs` · `head_too_large` · `Some(max) => end.saturating_sub(leading_empty_lines(bytes)) > max,` → `Some(max) => false && max == 0,` · red if: `over limit: expected 431` |
| T2 | FR4, FR6, FR8 | `tests/server.rs::max_header_size_unbounded_head_server` (new) | limit 512: 600 bytes of a head without the empty line, socket kept open, the 431 arrives within 5 s and before any other byte is written; `Expect: 100-continue` with an 800-byte head, limit 512: 431 and no `100 Continue`; `max_buf_size(64 * 1024)` with limit 512: a 1000-byte head gets 431; limit `1 << 20` with `max_buf_size(8192)`: an endless head gets 431 once about 9000 bytes are sent; limit `32 * 1024`: a 20 000-byte head gets 200; limit `usize::MAX`: a 20 000-byte head gets 200 and an endless head gets 431 once 420 000 bytes are sent; no `max_header_size`: a 20 000-byte head gets 200, an endless head gets 431 once 420 000 bytes are sent, and with `max_headers(10)` 11 fields get 431. red if: `never-ending head: expected 431` | — |
| T3 | FR2, FR3, FR5, FR6, FR8 | `tests/client.rs::max_header_size_client` (new) | a raw loopback server answers; builder `max_header_size(1).max_header_size(n)`, handshake through a clone; for `n` 64 and 128: a response head of exactly `n` bytes gives `Ok`, one of `n + 1` bytes gives an error with `is_parse_too_large()`; head of exactly the limit plus a 2000-byte body in one write: the collected body is 2000 bytes; a response head that never ends, server socket kept open, limit 512: the error within 5 s; kept-alive, limit 512: the first response (head and body) is delivered, the second, over the limit, is the error; `max_buf_size(64 * 1024)` with limit 512: a 1000-byte head is the error; no `max_header_size`: a 20 000-byte response head gives `Ok`. red if: `expected is_parse_too_large` | — |
| T4 | FR7, FR8 | `tests/server.rs::max_header_size_trailers_server` (new) | chunked request bodies collected by the service (`BodyExt::collect`), the result reported out of the service; limit 1024: trailers of about 200 bytes are delivered with their value, then trailers of about 2000 bytes make the collect fail; limit 1024 with `Expect: 100-continue`: about 2000 bytes of trailers fail too; limit `64 * 1024`: about 20 000 bytes of trailers are delivered; limit 1024: a head of about 700 bytes and trailers of about 600 bytes are both accepted; no `max_header_size`: about 4000 bytes are delivered, about 20 000 bytes fail. Trailers are a few long fields, far from the field count limit. red if: `trailers over limit: expected body error` | — |
| T5 | FR7, FR8 | `tests/client.rs::max_header_size_trailers_client` (new) | chunked response bodies from a raw loopback server, collected by the client; limit 1024: trailers of about 200 bytes are delivered with their value, then trailers of about 2000 bytes make the collect fail; limit `64 * 1024`: about 20 000 bytes are delivered; limit 1024: head of about 700 bytes and trailers of about 600 bytes both accepted; no `max_header_size`: about 4000 bytes are delivered, about 20 000 bytes fail. red if: `trailers over limit: expected body error` | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `tests/server.rs::max_buf_size`, `tests/server.rs::max_buf_size_split_header_boundary`, `tests/server.rs::header_name_too_long` — the buffer limit alone still gives 431 (FR8, FR6);
- `tests/server.rs::pipeline_enabled`, `tests/server.rs::keep_alive` — pipelined and kept-alive connections unchanged (FR8);
- `src/proto/h1/decode.rs` trailer tests (`test_trailer_max_headers_enforced`, `test_trailer_max_header_size_huge_trailer`, `test_trailer_max_header_size_many_small_trailers`) — the decoder limits unchanged (FR7, FR8);
- the `max_headers` unit tests in `src/proto/h1/role.rs` (helper `parse` at line 2864) — field count limit unchanged (FR8).

### Plan review changelog
- rifiutato: tests/red-on-base-compile-error (`max_header_size` absent from both builders) — autore.md, «Plan format 2» (lines 302-306): a new symbol on an existing type gets an additive stub written by test-red in that touched file (`src/server/conn/http1.rs`, `src/client/conn/http1.rs`, both in Touched files), the red is the assertion on the stub, and a red that matches a missing-symbol message is a lint2 VIOLATION.
- note (minor, L1/L2/delta/fresh eyes): D1 line anchors — the server `Complete(parsed_len)` branch is at `src/proto/h1/role.rs:181`, the client `Complete(len)` branch at `role.rs:1054`; the placement text (after the `trace!`, before `MAX_URI_LEN` / `StatusCode::from_u16`) is the authority.
- note (nit, L2): D5 «returns `self`» means returns `&mut Self`, as fixed by the spec's «Public API».
- note (minor, L1): the rustdoc should present the exclusion of leading empty lines as hyper's reading, and say that the trailer limit follows `max_header_size` even when it is very large.
- note (nit, L1/delta): traceability — FR3 also relies on P4, P6, P7; FR5 also relies on P4.
- note (minor, L3): the single counterproof (T1, on `head_too_large`) disables D1 and D2 together; the D2 path alone is exercised by T2.
- note (minor, L3/delta): optionally add the 30-short-fields case to the T3 loop (same code path as the server).
- note (minor, L3/delta/fresh eyes): in T2's cases that send more than the server reads (about 9000 and 420 000 bytes), the raw client tolerates write errors (EPIPE/ECONNRESET) after the limit and asserts on the `431` read back.
- note (nit, L3): the decode.rs trailer unit tests pass an explicit limit; the default 16 KiB is covered by the no-setting cases of T4 and T5.
- note (nit, fresh eyes): give each sub-case of a row its own assertion message, keeping the row's `red if` text on the case that is red on the base.
Metrica ciclo: giri=2 · R1=1/3 · delta=0/1 · gate=0/1 · rifiutati=1 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api,logica-condivisa · formato=2 · taglia=piena

## Implementation review
Review status: NEEDS_CHANGES
Feature status: PLANNED
Finalize: FAIL — snapshot c5548e5bd64d — counterproof T1: rosso_raccolta (the test file fails at collection: no test run) · 2026-12-19T01:59:00Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/8da02d685467)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/server.rs::max_header_size_exact_limit_server; T1 | not covered (no result: tests/server.rs::max_header_size_exact_limit_server) |
| FR2 | tests/client.rs::max_header_size_client | not covered (no result: tests/client.rs::max_header_size_client) |
| FR3 | tests/server.rs::max_header_size_exact_limit_server; tests/client.rs::max_header_size_client; T1 | not covered (no result: tests/server.rs::max_header_size_exact_limit_server; tests/client.rs::max_header_size_client) |
| FR4 | tests/server.rs::max_header_size_exact_limit_server; tests/server.rs::max_header_size_unbounded_head_server; T1 | not covered (no result: tests/server.rs::max_header_size_exact_limit_server; tests/server.rs::max_header_size_unbounded_head_server) |
| FR5 | tests/client.rs::max_header_size_client | not covered (no result: tests/client.rs::max_header_size_client) |
| FR6 | tests/server.rs::max_header_size_unbounded_head_server; tests/client.rs::max_header_size_client | not covered (no result: tests/server.rs::max_header_size_unbounded_head_server; tests/client.rs::max_header_size_client) |
| FR7 | tests/server.rs::max_header_size_trailers_server; tests/client.rs::max_header_size_trailers_client | not covered (no result: tests/server.rs::max_header_size_trailers_server; tests/client.rs::max_header_size_trailers_client) |
| FR8 | tests/server.rs::max_header_size_unbounded_head_server; tests/server.rs::max_header_size_trailers_server; tests/client.rs::max_header_size_client; tests/client.rs::max_header_size_trailers_client; tests/server.rs::max_buf_size; tests/server.rs::max_buf_size_split_header_boundary; tests/server.rs::header_name_too_long; tests/server.rs::pipeline_enabled; tests/server.rs::keep_alive | not covered (no result: tests/server.rs::max_header_size_unbounded_head_server; tests/server.rs::max_header_size_trailers_server; tests/client.rs::max_header_size_client; tests/client.rs::max_header_size_trailers_client; tests/server.rs::max_buf_size; tests/server.rs::max_buf_size_split_header_boundary; tests/server.rs::header_name_too_long; tests/server.rs::pipeline_enabled; tests/server.rs::keep_alive) |
| FR9 | — | not covered (no test ID) |
Verification: PARTIAL (finalize.sh: counterproof T1: rosso_raccolta (the test file fails at collection: no test run))
Review basis: SPEC+PLAN
Reviewed snapshot: base 7702960f6d5434d91eb97cd6cb75bc91f7df01b5 · tree 1ec107f2248f7abae00f96a84d02ccfcb7409692 · fingerprint fe72de01d4ef · 9 paths
Reviewed contract: spec 5e950eb9f442 · plan 39924fd12126
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1
<details><summary>Manifest (9 paths)</summary>

Scope:
src/client/conn/http1.rs
src/proto/h1/conn.rs
src/proto/h1/decode.rs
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
| tests of the touched modules (std) | yes | gates.sh (driver) on touched.txt | VERIFY (driver, in parallelo) | driver (evidence/) |
| plan: counterproof T1 on `role.rs::head_too_large` | yes | counterproof T1 (driver, mutations.json) | VERIFY (driver, in parallelo) | driver (counterproof/T1.json) |
| static review | yes | maat:implementation-reviewer, round 1 | APPROVED | D1–D5 as planned, 24 `ParseContext` literals updated, T1–T5 match the Test plan |

### Accepted test deviations
- 02-test-red · test-data: T1 — the "head of exactly the limit plus a 2000-byte body" case runs at limit `n.max(64)` instead of 37 (a POST head with `Content-Length: 2000` cannot fit in 37 bytes). Judge's verdict: ACCEPT. Review verdict: **the requirement is still covered**. FR3's case does not depend on a small limit, it still uses a head of exactly the limit (64) plus 2000 bytes in one write, and it asserts the full body. The client covers the same case at 64 and 128 (T3). The red-if `over limit: expected 431` stays on the per-`n` loop.

### Finding table
| key | severity | state |
|---|---|---|
| tests/exact-limit-body-case-runs-twice@max_header_size_exact_limit_server | nit | OPEN |
| tests/counterproof-disables-D1-D2-together@head_too_large | minor | OPEN |

### Findings
No blocker or major findings.

Optional findings (suggestions, not applied):
- nit — `tests/server.rs::max_header_size_exact_limit_server`: the exact-limit plus 2000-byte body case uses `n.max(64)`, so it runs the same limit-64 case twice. It could run once, outside the `for n` loop.
- minor — `src/proto/h1/role.rs::head_too_large`: the only counterproof disables D1 and D2 together. D2 on its own is guarded only by the never-ending head cases of T2 and T3. The plan already notes this.
