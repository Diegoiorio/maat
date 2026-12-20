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
Approved basis: spec 5e950eb9f442 · plan 89c1d2d236fd · tests b391723221ba

### Decisions

**D1 — Where the head limit lives.** The limit is stored on the read buffer, `Buffered` (`src/proto/h1/io.rs`), as
`max_header_size: Option<usize>` (default `None`), next to the `max_buf_size` check it parallels, and set by a new
`Buffered::set_max_header_size(max: usize)`. `ParseContext` does not change (its ~20 literal constructions in the
tests of `src/proto/h1/role.rs` stay untouched). `Conn::set_http1_max_header_size(val)` (`src/proto/h1/conn.rs`)
sets both the buffer limit and a new `State::h1_max_header_size: Option<usize>`, read for the trailers (D3).

**D2 — Two checks in `Buffered::parse`, both only when the limit is set.** Inside the existing loop
(`src/proto/h1/io.rs:182`), before calling `role::parse_headers`, the length of `read_buf` is saved in
`before_len`.
- *Complete head*: when `parse_headers` returns `Some(msg)`, the head length is the number of bytes it split off
  the buffer, `let head_len = before_len.saturating_sub(self.read_buf.len());`, which is exactly what httparse
  reports as complete (start line, fields, final empty line); the body and the bytes of a following message stay
  in `read_buf` and are not counted. Then `if head_len > max_header_size {` → `debug!` and
  `return Poll::Ready(Err(crate::Error::new_too_large()));`.
- *Partial head*: when it returns `None`, after the existing `max_buf_size` check, `if curr_len > max_header_size {`
  → same error. With no complete head in the buffer, every byte in it belongs to the head being read, so a buffer
  longer than the limit proves a head longer than the limit: the refusal happens on the read that passes the limit,
  without waiting for the end of the head, a timeout, or the read buffer to fill (FR4, FR5, AC3).
- Comparisons only, no addition: `usize::MAX` cannot overflow (FR6); with `max_buf_size` smaller, the existing
  check refuses first, so the smaller of the two decides (FR6). A limit of 0 refuses every head, no panic.
- `crate::Error::new_too_large()` is `Kind::Parse(Parse::TooLarge)` (`src/error.rs:371`): `is_parse_too_large()` is
  true (`src/error.rs:193`), and on the server the existing error path answers `431` (`src/proto/h1/role.rs:492`)
  and closes, exactly as the `max_buf_size` refusal does today; the service is never called because no head is
  delivered. Client 1xx heads gobbled in the same `parse` call are counted in `head_len` (not fixed by the spec).

| input | output |
|---|---|
| limit 37, `GET / HTTP/1.1\r\nHost: example.com\r\n\r\n` (37 bytes) | accepted |
| limit 36, the same head | refused: 431 (server), `is_parse_too_large` (client) |
| limit 512, two pipelined requests of 400 bytes in one write | `head_len` = 400 for each: both served |
| limit 512, 600 bytes with no empty line, peer keeps the socket open | refused on that read (partial check) |
| limit 512 + `max_buf_size(64 * 1024)`, head of 1000 bytes | refused |
| limit `1 << 20` + `max_buf_size(8192)`, endless head | refused by the existing buffer check |
| limit not set | neither check runs: behaviour of today |

**D3 — Trailers.** The chunked decoder already takes the limit (`Decoder::new(len, h1_max_headers,
h1_max_header_size)`, `src/proto/h1/decode.rs:118`, falling back to `TRAILER_LIMIT` = 16 KiB at
`src/proto/h1/decode.rs:181`), but `src/proto/h1/conn.rs:312` and `:320` pass a hard-coded `None`. Both sites (the
`Reading::Continue` decoder after `Expect: 100-continue`, and `Reading::Body`) pass `self.state.h1_max_header_size`
instead; the two `TODO` comments (conn.rs:312, :320, decode.rs:24) are removed. Unset → `None` → 16 KiB as today
(FR8). Trailers over the limit keep the existing body error.

**D4 — Builders.** Each `Builder` (`src/server/conn/http1.rs:72`, `src/client/conn/http1.rs:128`, both
`#[derive(Clone)]`) gets a field `h1_max_header_size: Option<usize>` (`None` in `new()`) and the public method of the
spec, `pub fn max_header_size(&mut self, val: usize) -> &mut Self { self.h1_max_header_size = Some(val); self }`
(chaining, last call wins, clone keeps it). The server's `serve_connection` and the client's `handshake` call
`conn.set_http1_max_header_size(val)` when it is `Some`, next to `set_http1_max_headers`. The doc comment says: what
is counted (start line, header fields, final empty line, with CRLF), the default (not set), that `max_buf_size`
still applies and the smaller one decides, that it also limits the trailers of a chunked body (replacing the 16 KiB
default), the 431 / `is_parse_too_large` outcome.

**D5 — Tests.** Integration tests over a real TCP socket, in `tests/server.rs` (top-level functions) and
`tests/client.rs` (module `conn`). In each test the assertions run in the test's own task, the peer under test runs in
a spawned task or thread, and every wait is bounded (`tokio::time::timeout` or a socket read timeout of a few
seconds): with the stub of test-red (a `max_header_size` that does nothing) every test fails on its first assertion
and none hangs. Heads are built to an exact length and the test asserts that length before using it. Trailers keep a
margin of hundreds of bytes from the limit (FR7, «not fixed»). The scenario that fails on the base is the first one of
each test; the FR8 scenarios (no `max_header_size`) follow in the same tests.

### Touched files
- `src/proto/h1/io.rs`
- `src/proto/h1/conn.rs`
- `src/proto/h1/decode.rs`
- `src/server/conn/http1.rs`
- `src/client/conn/http1.rs`
- `tests/server.rs`
- `tests/client.rs`

### Steps
#### Block B1 — core
writes: `src/proto/h1/io.rs`, `src/proto/h1/conn.rs`, `src/proto/h1/decode.rs`
after: none

| id | file | change | test |
|---|---|---|---|
| P1 | `src/proto/h1/io.rs` | `Buffered`: field `max_header_size: Option<usize>` (`None` in `new`), `set_max_header_size()`; in `parse()` the two checks of D2 | T1, T2, T3 |
| P2 | `src/proto/h1/conn.rs` | `State::h1_max_header_size` (`None` in `Conn::new`); `set_http1_max_header_size()` sets io and state; `poll_read_head` passes `self.state.h1_max_header_size` to both `Decoder::new` (D3) | T4, T5 |
| P3 | `src/proto/h1/decode.rs` | remove the `TODO` line of the `TRAILER_LIMIT` doc comment; the 16 KiB stays the default | — |

#### Block B2 — builders
writes: `src/server/conn/http1.rs`, `src/client/conn/http1.rs`
after: B1

| id | file | change | test |
|---|---|---|---|
| P4 | `src/server/conn/http1.rs` | field, `max_header_size()` with its doc (D4), wired in `serve_connection` | T1, T2, T4 |
| P5 | `src/client/conn/http1.rs` | field, `max_header_size()` with its doc (D4), wired in `handshake` | T3, T5 |

#### Block B3 — tests
writes: `tests/server.rs`, `tests/client.rs`
after: B2

| id | file | change | test |
|---|---|---|---|
| P6 | `tests/server.rs` | T1, T2, T4 | T1, T2, T4 |
| P7 | `tests/client.rs` | T3, T5 in `mod conn` | T3, T5 |

### Requirement traceability
| Req | Plan steps | Verification |
|---|---|---|
| FR1 | P4 | T1 |
| FR2 | P5 | T3 |
| FR3 | P1, P4, P5 | T1, T3 |
| FR4 | P1, P4 | T2 |
| FR5 | P1, P5 | T3 |
| FR6 | P1 | T2, T3 |
| FR7 | P2, P3 | T4, T5 |
| FR8 | P1, P2 | T1, T3, T4, T5 |
| FR9 | P4, P5, P6, P7 | not verifiable by a test: the documentation and the presence of the tests are deliverables checked by the code review (T1–T5 cover FR1–FR8) |
| AC3 | P1 | T2, T3 |

### Test plan
| ID | requirement | file | assertion | mutation |
|---|---|---|---|---|
| T1 | FR1, FR3, FR8 | `tests/server.rs::max_header_size_server_exact_limit` (new) | red if: `max_header_size(36): expected 431` — scenarios in order: builder `b.max_header_size(1000).max_header_size(36)` then `b.clone()` serves the 37-byte head of «How a head is measured» → 431; limit 37 → 200; limit 64: a 64-byte head → 200, 65 bytes → 431; 30 short fields over 512 bytes → 431; head of exactly 512 + body of 2000 bytes in one write → 200 and the service saw 2000 body bytes; two pipelined requests of 400 bytes in one write, limit 512 → two 200; kept-alive: a 300-byte request served, then a 700-byte one → 431 after the first response; no `max_header_size`: a 20 000-byte head → 200 | `src/proto/h1/io.rs` · `parse` · `if head_len > max_header_size {` → `if false {` · red if: `max_header_size(36): expected 431` |
| T2 | FR4, FR6, AC3 | `tests/server.rs::max_header_size_server_refuses_without_waiting` (new) | red if: `endless head: expected 431 before the read timeout` — limit 512, the client writes 600 bytes with no empty line and keeps the socket open → 431 read within the timeout, `serve_connection` resolves to an error with `is_parse_too_large()`, the service call counter is 0; `Expect: 100-continue` with a 700-byte head → 431, no `100 Continue`; `max_buf_size(64 * 1024)` + 512, a 1000-byte head → 431; `max_header_size(1 << 20)` + `max_buf_size(8192)`, endless head → 431; `max_header_size(32 * 1024)`, a 20 000-byte head → 200; `max_header_size(usize::MAX)`, a 20 000-byte head → 200 | `src/proto/h1/io.rs` · `parse` · `if curr_len > max_header_size {` → `if false {` · red if: `endless head: expected 431 before the read timeout` |
| T3 | FR2, FR3, FR5, FR6, FR8 | `tests/client.rs::conn::max_header_size_client_limits` (new) | red if: `max_header_size(36): expected a too-large error` — `b.max_header_size(1000).max_header_size(36)` then `b.clone()` handshakes, the raw server answers a 37-byte response head → `send_request` error with `is_parse_too_large()`; limit 37 → response OK; head of exactly the limit + 2000-byte body in one write → whole body collected; endless response head (600 bytes, socket open), limit 512 → error within the timeout; kept-alive: first response and body OK, second response head over the limit → error; `max_buf_size(64 * 1024)` + 512, a 1000-byte head → error; no `max_header_size`: a 20 000-byte response head → OK | — |
| T4 | FR7, FR8 | `tests/server.rs::max_header_size_trailers_server` (new) | red if: `trailers over max_header_size: expected a body error` — limit 1024: a chunked request with about 2000 bytes of trailers → the service's `collect()` is an error; about 200 bytes → delivered with their value; the same after `Expect: 100-continue`; limit 64 KiB: about 20 000 bytes → delivered; limit 1024: a 700-byte head and 600 bytes of trailers → both accepted; no `max_header_size`: about 4000 bytes delivered, about 20 000 bytes an error | — |
| T5 | FR7, FR8 | `tests/client.rs::conn::max_header_size_trailers_client` (new) | red if: `trailers over max_header_size: expected a body error` — the same scenarios as T4 on a chunked response read by the client (no `Expect`) | — |

EXISTING non-regression tests (not rows of the Test plan: they cannot be proven red on the base with stubs):
- `tests/server.rs::max_buf_size`, `tests/server.rs::max_buf_size_split_header_boundary` — `max_buf_size` alone still refuses with 431 (FR6, FR8); in the gate of the touched module.
- `src/proto/h1/decode.rs` tests `test_trailer_max_headers_enforced`, `test_trailer_max_header_size_huge_trailer`, `test_trailer_max_header_size_many_small_trailers` — the decoder's count and byte limits on trailers (FR7, FR8).
- `src/proto/h1/role.rs::parse_too_large_headers`, `tests/server.rs::header_name_too_long` — `max_headers` and the field-name limit unchanged (FR8).

### Strings and data-test
| action | type | value |
|---|---|---|

### Implications
- Data flow: a new optional field from each builder to `Conn`, then to `Buffered` and to the chunked `Decoder`.
- UI: no implication. Persistence and migrations: no implication. Permissions: no implication.
- Public API: two new methods, no change to existing names or signatures, no new dependency (FR8).
- Risks: an off-by-one at the bound (covered by T1 and T3, exact lengths asserted); a head refused late (the partial
  check of D2, T2 with its counterproof); the trailers left at 16 KiB (T4, T5).
- Rollback: revert the seven files; no state, no data.
- Out of scope: HTTP/2, a default limit, limits on the URI or on single fields (spec «Out of scope»).

### Plan review changelog
- Round 1 (L1, L2, L3): all three approved, no blocker or major findings.
- note (L1, minor): the FR6 edge cases on the client are covered by the shared path `Buffered::parse`; the implementer may add the `usize::MAX` scenario to T3 at no cost.
- note (L1, minor; L2, minor): on the client a 1xx head is counted in the complete-head length when it is in the same `parse` call, and in neither check when the final head is still partial; the spec leaves this open.
- note (L1, nit): blank lines before the start line, skipped by httparse, count in the head length; the spec does not cover them.
- note (L2, nit): D3 lists three TODO comments, not two; the two in conn.rs go away with P2.
- note (L2, nit): `TRAILER_LIMIT` is also used by the decode.rs tests; the constant stays.
- note (L3, minor): the two counterproofs (T1, T2) are the two checks of D2, which together are the central gate.
- note (L3, minor): in T4 and T5 the large trailers use few large fields (at most 10), so that the default count limit on trailer fields (`decode.rs:565`) does not fire first.
- note (L3, minor): the implementation keeps the binding name `max_header_size` and the literals `if head_len > max_header_size {` and `if curr_len > max_header_size {`, each once in `io.rs`, so that the mutations match.
- note (L3, nit): the FR8 trailer scenarios overlap the decoder unit tests; kept, because FR9 asks for them.
Metrica ciclo: giri=1 · R1=0/3 · delta=0/0 · gate=0/0 · rifiutati=0 · ricorrenze=0 · reintrodotti=0 · esito=approvato · livello=std · superfici=contratto-api · formato=2 · taglia=piena

## Implementation review
Review status: NEEDS_CHANGES
Feature status: PLANNED
Finalize: FAIL — snapshot 86840ec7313d — counterproof T1: rosso_raccolta (the test file fails at collection: no test run); counterproof T2: rosso_raccolta (the test file fails at collection: no test run) · 2026-12-19T08:46:27Z
Requirement evidence (finalize.sh: requirement → test ID → result of VERIFY, evidence/c96362321832)
| Requirement | Test IDs | Evidence |
|---|---|---|
| FR1 | tests/server.rs::max_header_size_server_exact_limit | not covered (no result: tests/server.rs::max_header_size_server_exact_limit) |
| FR2 | tests/client.rs::conn::max_header_size_client_limits | not covered (no result: tests/client.rs::conn::max_header_size_client_limits) |
| FR3 | tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::conn::max_header_size_client_limits; T1 | not covered (no result: tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::conn::max_header_size_client_limits) |
| FR4 | tests/server.rs::max_header_size_server_refuses_without_waiting; tests/server.rs::max_header_size_server_exact_limit; T2 | not covered (no result: tests/server.rs::max_header_size_server_refuses_without_waiting; tests/server.rs::max_header_size_server_exact_limit) |
| FR5 | tests/client.rs::conn::max_header_size_client_limits | not covered (no result: tests/client.rs::conn::max_header_size_client_limits) |
| FR6 | tests/server.rs::max_header_size_server_refuses_without_waiting; tests/client.rs::conn::max_header_size_client_limits | not covered (no result: tests/server.rs::max_header_size_server_refuses_without_waiting; tests/client.rs::conn::max_header_size_client_limits) |
| FR7 | tests/server.rs::max_header_size_trailers_server; tests/client.rs::conn::max_header_size_trailers_client | not covered (no result: tests/server.rs::max_header_size_trailers_server; tests/client.rs::conn::max_header_size_trailers_client) |
| FR8 | tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::conn::max_header_size_client_limits; tests/server.rs::max_header_size_trailers_server; tests/client.rs::conn::max_header_size_trailers_client | not covered (no result: tests/server.rs::max_header_size_server_exact_limit; tests/client.rs::conn::max_header_size_client_limits; tests/server.rs::max_header_size_trailers_server; tests/client.rs::conn::max_header_size_trailers_client) |
| FR9 | — | not covered (no test ID) |
| AC3 | tests/server.rs::max_header_size_server_refuses_without_waiting; tests/client.rs::conn::max_header_size_client_limits; T2 | not covered (no result: tests/server.rs::max_header_size_server_refuses_without_waiting; tests/client.rs::conn::max_header_size_client_limits) |
Verification: PARTIAL (finalize.sh: counterproof T1: rosso_raccolta (the test file fails at collection: no test run); counterproof T2: rosso_raccolta (the test file fails at collection: no test run))
Review basis: SPEC+PLAN
Reviewed snapshot: base 7702960f6d54 · tree 5835a5c0a526 · fingerprint ee2fe5f7d58a · 7 paths
<details><summary>Manifest (7 paths)</summary>

Scope:
src/client/conn/http1.rs
src/proto/h1/conn.rs
src/proto/h1/decode.rs
src/proto/h1/io.rs
src/server/conn/http1.rs
tests/client.rs
tests/server.rs

Excluded:
</details>

Reviewed contract: spec 5e950eb9f442 · plan 89c1d2d236fd
Review rounds: 1/3 · post-approval NEEDS_CHANGES: 0/1

| Gate | Req. | Command / check | Result | Evidence |
|---|---|---|---|---|
| tests of the touched module hyper (std) | yes | gates.sh test (driver) | VERIFY (driver, in parallelo) | driver (evidence/) |
| plan: counterproof T1 (io.rs `if head_len > max_header_size {`) | yes | counterproof T1 (driver) | VERIFY (driver, in parallelo) | driver (counterproof/T1.json) |
| plan: counterproof T2 (io.rs `if curr_len > max_header_size {`) | yes | counterproof T2 (driver) | VERIFY (driver, in parallelo) | driver (counterproof/T2.json) |

| Key | Severity | State |
|---|---|---|
| docs/server doc omits is_parse_too_large@http1::Builder::max_header_size | nit | OPEN |

Blocking findings: none.

Optional findings (suggestions, not applied):
- nit — `src/server/conn/http1.rs` (`Builder::max_header_size` doc): it mentions the 431 response but not that
  `serve_connection` resolves to an error with `is_parse_too_large()`. Plan D4 lists both outcomes, and the client doc states it.

Requirement coverage (test IDs): FR1 T1-test · FR2 T3-test · FR3 T1, T3, counterproof T1 · FR4 T2, counterproof T2 ·
FR5 T3 · FR6 T2, T3 · FR7 T4, T5 · FR8 T1, T3, T4, T5 · FR9 checked in review (docs and tests present) · AC3 T2, T3, counterproof T2.
