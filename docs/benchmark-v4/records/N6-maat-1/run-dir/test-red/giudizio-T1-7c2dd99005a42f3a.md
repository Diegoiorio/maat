judge instructions: Judge a test deviation of test-red. Answer with two lines: «Deviation verdict: ACCEPT | STOP — <reason>» and «Requirements still covered: <requirement IDs>». ACCEPT only if the change touches data, fixtures, internal names or the organization of the tests, never an assertion, a requirement, a file or a test name, and the assertion still proves every requirement of the row. If the prompt has a `diff file:` line, read that file whole with Read before judging; it is the diff of the test file. The `other row:` lines are other planned tests of the same file: their changes in the diff are planned and are not part of this deviation; judge only the change of the test row, and STOP if a change outside the scope of the other rows touches an assertion.
test row: | T1 | FR1, FR3, FR4 | `tests/server.rs::max_header_size_exact_limit_server` (new) | builder `max_header_size(1).max_header_size(n)`, served through a clone; for `n` in 37 and 64: a head of exactly `n` bytes gets 200, one of `n + 1` bytes gets a response starting `HTTP/1.1 431 `, `serve_connection` returns an error with `is_parse_too_large()`, and a call counter shows the service never ran for it; with `n` 37 the request of «How a head is measured»; head of exactly the limit plus a 2000-byte body in one write: 200 and the service saw all 2000 bytes; 30 short fields over a limit of 256: 431; two pipelined 400-byte requests in one write, limit 512: two 200; kept-alive: one small request gets 200, then an over-limit one gets 431. red if: `over limit: expected 431` | `src/proto/h1/role.rs` · `head_too_large` · `Some(max) => end.saturating_sub(leading_empty_lines(bytes)) > max,` → `Some(max) => false && max == 0,` · red if: `over limit: expected 431` |
trace row: | FR1 | P4, P6 | T1 |
trace row: | FR3 | P1, P2, P3 | T1, T3 |
trace row: | FR4 | P2, P3, P4, P6 | T1, T2 |
other row: | T2 | FR4, FR6, FR8 | `tests/server.rs::max_header_size_unbounded_head_server` (new) | limit 512: 600 bytes of a head without the empty line, socket kept open, the 431 arrives within 5 s and before any other byte is written; `Expect: 100-continue` with an 800-byte head, limit 512: 431 and no `100 Continue`; `max_buf_size(64 * 1024)` with limit 512: a 1000-byte head gets 431; limit `1 << 20` with `max_buf_size(8192)`: an endless head gets 431 once about 9000 bytes are sent; limit `32 * 1024`: a 20 000-byte head gets 200; limit `usize::MAX`: a 20 000-byte head gets 200 and an endless head gets 431 once 420 000 bytes are sent; no `max_header_size`: a 20 000-byte head gets 200, an endless head gets 431 once 420 000 bytes are sent, and with `max_headers(10)` 11 fields get 431. red if: `never-ending head: expected 431` | — |
other row: | T4 | FR7, FR8 | `tests/server.rs::max_header_size_trailers_server` (new) | chunked request bodies collected by the service (`BodyExt::collect`), the result reported out of the service; limit 1024: trailers of about 200 bytes are delivered with their value, then trailers of about 2000 bytes make the collect fail; limit 1024 with `Expect: 100-continue`: about 2000 bytes of trailers fail too; limit `64 * 1024`: about 20 000 bytes of trailers are delivered; limit 1024: a head of about 700 bytes and trailers of about 600 bytes are both accepted; no `max_header_size`: about 4000 bytes are delivered, about 20 000 bytes fail. Trailers are a few long fields, far from the field count limit. red if: `trailers over limit: expected body error` | — |
test file: tests/server.rs
deviation: test-data: T1 — the case "head of exactly the limit plus a 2000-byte body" runs with limit 64 in both loop iterations instead of 37 — a POST head carrying Content-Length: 2000 cannot fit in 37 bytes, so the case is only feasible at 64; the assertion (200 and the service saw all 2000 bytes) is unchanged
diff --git a/tests/server.rs b/tests/server.rs
index 098ed7a..b5f706e 100644
--- a/tests/server.rs
+++ b/tests/server.rs
@@ -2784,6 +2784,515 @@ async fn max_buf_size_split_header_boundary() {
         .expect_err("should TooLarge error");
 }
 
+/// What a raw client observed from one `serve_connection` (see `head_size_exchange`).
+#[cfg(feature = "http1")]
+#[derive(Debug)]
+struct HeadSizeOutcome {
+    /// Every byte the server wrote, read until EOF or 5 s.
+    response: String,
+    /// The result of `serve_connection`, `None` if it did not finish within 5 s.
+    conn: Option<hyper::Result<()>>,
+    /// How many times the service was called.
+    calls: usize,
+    /// Per request: the collected body length and trailers, or the body error.
+    bodies: Vec<Result<(usize, Option<HeaderMap>), String>>,
+}
+
+#[cfg(feature = "http1")]
+impl HeadSizeOutcome {
+    fn count(&self, status_line: &str) -> usize {
+        self.response.matches(status_line).count()
+    }
+
+    fn conn_too_large(&self) -> bool {
+        matches!(&self.conn, Some(Err(e)) if e.is_parse_too_large())
+    }
+}
+
+/// Serves one connection with `builder` over a loopback socket; a raw client sends `writes`
+/// (100 ms apart), shuts down its write side unless `keep_open`, and reads until EOF or 5 s.
+#[cfg(feature = "http1")]
+async fn head_size_exchange(
+    mut builder: http1::Builder,
+    writes: Vec<Vec<u8>>,
+    keep_open: bool,
+) -> HeadSizeOutcome {
+    builder.half_close(true);
+    let listener = TkTcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
+        .await
+        .unwrap();
+    let addr = listener.local_addr().unwrap();
+    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
+    let bodies = Arc::new(Mutex::new(Vec::new()));
+
+    let server = {
+        let calls = calls.clone();
+        let bodies = bodies.clone();
+        tokio::spawn(async move {
+            let (sock, _) = listener.accept().await.unwrap();
+            let svc = service_fn(move |req: Request<IncomingBody>| {
+                let calls = calls.clone();
+                let bodies = bodies.clone();
+                async move {
+                    calls.fetch_add(1, Ordering::SeqCst);
+                    let body = match req.into_body().collect().await {
+                        Ok(c) => {
+                            let trailers = c.trailers().cloned();
+                            Ok((c.to_bytes().len(), trailers))
+                        }
+                        Err(e) => Err(e.to_string()),
+                    };
+                    bodies.lock().unwrap().push(body);
+                    Ok::<_, std::convert::Infallible>(Response::new(Full::new(
+                        Bytes::from_static(b"ok"),
+                    )))
+                }
+            });
+            builder.serve_connection(TokioIo::new(sock), svc).await
+        })
+    };
+
+    let stream = TkTcpStream::connect(addr).await.unwrap();
+    let (mut rd, mut wr) = stream.into_split();
+    let writer = tokio::spawn(async move {
+        for (i, w) in writes.iter().enumerate() {
+            if i > 0 {
+                tokio::time::sleep(Duration::from_millis(100)).await;
+            }
+            // The server may close before reading everything: write errors are tolerated.
+            if wr.write_all(w).await.is_err() {
+                return wr;
+            }
+        }
+        if !keep_open {
+            let _ = wr.shutdown().await;
+        }
+        wr
+    });
+
+    let mut response = Vec::new();
+    let _ = tokio::time::timeout(Duration::from_secs(5), async {
+        let mut buf = [0u8; 8192];
+        loop {
+            match rd.read(&mut buf).await {
+                Ok(0) | Err(_) => break,
+                Ok(n) => response.extend_from_slice(&buf[..n]),
+            }
+        }
+    })
+    .await;
+
+    let abort = writer.abort_handle();
+    let wr = tokio::time::timeout(Duration::from_secs(1), writer).await;
+    abort.abort();
+    drop(wr);
+    drop(rd);
+
+    let conn = tokio::time::timeout(Duration::from_secs(5), server)
+        .await
+        .ok()
+        .map(|joined| joined.expect("server task"));
+
+    let calls = calls.load(Ordering::SeqCst);
+    let bodies = std::mem::take(&mut *bodies.lock().unwrap());
+    HeadSizeOutcome {
+        response: String::from_utf8_lossy(&response).into_owned(),
+        conn,
+        calls,
+        bodies,
+    }
+}
+
+/// A complete head of exactly `size` bytes: `prefix` (start line and fields, each with CRLF),
+/// an `X-Pad` field filling the rest, and the empty line.
+#[cfg(feature = "http1")]
+fn sized_head(prefix: &str, size: usize) -> Vec<u8> {
+    let fixed = prefix.len() + "X-Pad: \r\n\r\n".len();
+    assert!(size >= fixed, "sized_head: {} is too small for {:?}", size, prefix);
+    let mut head = prefix.as_bytes().to_vec();
+    head.extend_from_slice(b"X-Pad: ");
+    head.extend(std::iter::repeat(b'a').take(size - fixed));
+    head.extend_from_slice(b"\r\n\r\n");
+    assert_eq!(head.len(), size);
+    head
+}
+
+/// `size` bytes of a head that never ends: `prefix`, then an `X-Pad` value with no CRLF.
+#[cfg(feature = "http1")]
+fn endless_head(prefix: &str, size: usize) -> Vec<u8> {
+    let mut head = prefix.as_bytes().to_vec();
+    head.extend_from_slice(b"X-Pad: ");
+    head.extend(std::iter::repeat(b'a').take(size - head.len()));
+    head
+}
+
+/// Trailer fields of about `size` bytes, split in fields of at most 1000 bytes of value.
+/// Returns the bytes (with the final empty line) and the first field.
+#[cfg(feature = "http1")]
+fn sized_trailers(size: usize) -> (Vec<u8>, String, String) {
+    let mut out = Vec::new();
+    let mut first = None;
+    let mut i = 0;
+    while out.len() < size {
+        let name = format!("x-trailer-{}", i);
+        let room = size - out.len();
+        let value_len = room.saturating_sub(name.len() + 4).clamp(1, 1000);
+        let value: String = std::iter::repeat('t').take(value_len).collect();
+        out.extend_from_slice(format!("{}: {}\r\n", name, value).as_bytes());
+        if first.is_none() {
+            first = Some((name, value));
+        }
+        i += 1;
+    }
+    out.extend_from_slice(b"\r\n");
+    let (name, value) = first.unwrap();
+    (out, name, value)
+}
+
+#[cfg(feature = "http1")]
+fn chunked_request(head_prefix: &str, head_size: Option<usize>, trailers: &[u8]) -> Vec<u8> {
+    let prefix = format!("{}Transfer-Encoding: chunked\r\n", head_prefix);
+    let mut req = match head_size {
+        Some(size) => sized_head(&prefix, size),
+        None => format!("{}\r\n", prefix).into_bytes(),
+    };
+    req.extend_from_slice(b"5\r\nhello\r\n0\r\n");
+    req.extend_from_slice(trailers);
+    req
+}
+
+#[cfg(feature = "http1")]
+#[tokio::test]
+async fn max_header_size_exact_limit_server() {
+    for n in [37usize, 64] {
+        let mut builder = http1::Builder::new();
+        builder.max_header_size(1).max_header_size(n);
+
+        let (exact, over) = if n == 37 {
+            (
+                b"GET / HTTP/1.1\r\nHost: example.com\r\n\r\n".to_vec(),
+                b"GET /a HTTP/1.1\r\nHost: example.com\r\n\r\n".to_vec(),
+            )
+        } else {
+            (
+                sized_head("GET / HTTP/1.1\r\nHost: x\r\n", n),
+                sized_head("GET / HTTP/1.1\r\nHost: x\r\n", n + 1),
+            )
+        };
+        assert_eq!(exact.len(), n);
+        assert_eq!(over.len(), n + 1);
+
+        let o = head_size_exchange(builder.clone(), vec![exact], false).await;
+        assert!(
+            o.response.starts_with("HTTP/1.1 200 "),
+            "exact limit {}: expected 200, got {:?}",
+            n,
+            o
+        );
+        assert_eq!(o.calls, 1, "exact limit {}: service calls", n);
+
+        let o = head_size_exchange(builder.clone(), vec![over], false).await;
+        assert!(
+            o.response.starts_with("HTTP/1.1 431 "),
+            "over limit: expected 431 (limit {}), got {:?}",
+            n,
+            o
+        );
+        assert!(
+            o.conn_too_large(),
+            "over limit {}: expected serve_connection error with is_parse_too_large, got {:?}",
+            n,
+            o.conn
+        );
+        assert_eq!(o.calls, 0, "over limit {}: the service must not run", n);
+
+        // head of exactly the limit and a 2000-byte body in one write
+        let mut req = sized_head(
+            "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 2000\r\n",
+            n.max(64),
+        );
+        let mut b = http1::Builder::new();
+        b.max_header_size(n.max(64));
+        req.extend(std::iter::repeat(b'b').take(2000));
+        let o = head_size_exchange(b, vec![req], false).await;
+        assert!(
+            o.response.starts_with("HTTP/1.1 200 "),
+            "exact limit with body: expected 200, got {:?}",
+            o
+        );
+        assert_eq!(o.bodies.len(), 1, "exact limit with body: {:?}", o);
+        assert_eq!(
+            o.bodies[0].as_ref().map(|(len, _)| *len),
+            Ok(2000),
+            "exact limit with body: the whole body is delivered"
+        );
+    }
+
+    // 30 short fields over a limit of 256: refused on bytes, not on count
+    let mut req = String::from("GET / HTTP/1.1\r\nHost: x\r\n");
+    for i in 0..30 {
+        req.push_str(&format!("X-F{:02}: v\r\n", i));
+    }
+    req.push_str("\r\n");
+    assert!(req.len() > 256);
+    let mut b = http1::Builder::new();
+    b.max_header_size(256);
+    let o = head_size_exchange(b, vec![req.into_bytes()], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "30 short fields over 256 bytes: expected 431, got {:?}",
+        o
+    );
+    assert_eq!(o.calls, 0, "30 short fields: the service must not run");
+
+    // two pipelined 400-byte requests in one write, limit 512
+    let mut b = http1::Builder::new();
+    b.max_header_size(512);
+    let mut both = sized_head("GET / HTTP/1.1\r\nHost: x\r\n", 400);
+    both.extend(sized_head("GET / HTTP/1.1\r\nHost: x\r\n", 400));
+    let o = head_size_exchange(b, vec![both], false).await;
+    assert_eq!(
+        o.count("HTTP/1.1 200 "),
+        2,
+        "pipelined 400-byte requests: expected two 200, got {:?}",
+        o
+    );
+    assert_eq!(o.calls, 2, "pipelined: service calls");
+
+    // kept-alive: a small request is served, then an over-limit one gets 431
+    let mut b = http1::Builder::new();
+    b.max_header_size(512);
+    let o = head_size_exchange(
+        b,
+        vec![
+            sized_head("GET / HTTP/1.1\r\nHost: x\r\n", 100),
+            sized_head("GET / HTTP/1.1\r\nHost: x\r\n", 600),
+        ],
+        false,
+    )
+    .await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 200 "),
+        "kept-alive: first request expected 200, got {:?}",
+        o
+    );
+    assert!(
+        o.response.contains("HTTP/1.1 431 "),
+        "kept-alive over limit: expected 431 after the 200, got {:?}",
+        o
+    );
+    assert!(o.conn_too_large(), "kept-alive: {:?}", o.conn);
+    assert_eq!(o.calls, 1, "kept-alive: only the first request is served");
+}
+
+#[cfg(feature = "http1")]
+#[tokio::test]
+async fn max_header_size_unbounded_head_server() {
+    const PREFIX: &str = "GET / HTTP/1.1\r\nHost: x\r\n";
+
+    // limit 512, 600 bytes of a head that never ends, socket kept open
+    let mut b = http1::Builder::new();
+    b.max_header_size(512);
+    let o = head_size_exchange(b, vec![endless_head(PREFIX, 600)], true).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "never-ending head: expected 431 within 5 s, got {:?}",
+        o
+    );
+    assert!(o.conn_too_large(), "never-ending head: {:?}", o.conn);
+    assert_eq!(o.calls, 0);
+
+    // Expect: 100-continue with an 800-byte head, limit 512
+    let mut b = http1::Builder::new();
+    b.max_header_size(512);
+    let req = sized_head(
+        "POST / HTTP/1.1\r\nHost: x\r\nExpect: 100-continue\r\nContent-Length: 10\r\n",
+        800,
+    );
+    let o = head_size_exchange(b, vec![req], true).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "expect-continue over limit: expected 431, got {:?}",
+        o
+    );
+    assert!(
+        !o.response.contains("100 Continue"),
+        "expect-continue over limit: no 100 Continue, got {:?}",
+        o
+    );
+
+    // max_buf_size(64 KiB) with limit 512: a 1000-byte head is refused
+    let mut b = http1::Builder::new();
+    b.max_buf_size(64 * 1024).max_header_size(512);
+    let o = head_size_exchange(b, vec![sized_head(PREFIX, 1000)], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "max_buf_size 64 KiB, limit 512, 1000-byte head: expected 431, got {:?}",
+        o
+    );
+
+    // limit 1 MiB with max_buf_size(8192): the buffer refuses an endless head
+    let mut b = http1::Builder::new();
+    b.max_header_size(1 << 20).max_buf_size(8192);
+    let o = head_size_exchange(b, vec![endless_head(PREFIX, 9000)], true).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "limit 1 MiB, max_buf_size 8192, endless head: expected 431, got {:?}",
+        o
+    );
+
+    // limit 32 KiB: a 20 000-byte head is accepted
+    let mut b = http1::Builder::new();
+    b.max_header_size(32 * 1024);
+    let o = head_size_exchange(b, vec![sized_head(PREFIX, 20_000)], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 200 "),
+        "limit 32 KiB, 20 000-byte head: expected 200, got {:?}",
+        o.response
+    );
+
+    // limit usize::MAX: no overflow, the buffer still decides
+    let mut b = http1::Builder::new();
+    b.max_header_size(usize::MAX);
+    let o = head_size_exchange(b.clone(), vec![sized_head(PREFIX, 20_000)], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 200 "),
+        "limit usize::MAX, 20 000-byte head: expected 200, got {:?}",
+        o.response
+    );
+    let o = head_size_exchange(b, vec![endless_head(PREFIX, 420_000)], true).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "limit usize::MAX, endless head: expected 431 when the buffer is full, got {:?}",
+        o.response
+    );
+
+    // no max_header_size: as today
+    let o = head_size_exchange(
+        http1::Builder::new(),
+        vec![sized_head(PREFIX, 20_000)],
+        false,
+    )
+    .await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 200 "),
+        "no limit, 20 000-byte head: expected 200, got {:?}",
+        o.response
+    );
+    let o = head_size_exchange(
+        http1::Builder::new(),
+        vec![endless_head(PREFIX, 420_000)],
+        true,
+    )
+    .await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "no limit, endless head: expected 431 when the buffer is full, got {:?}",
+        o.response
+    );
+    let mut b = http1::Builder::new();
+    b.max_headers(10);
+    let mut req = String::from(PREFIX);
+    for i in 0..10 {
+        req.push_str(&format!("X-F{:02}: v\r\n", i));
+    }
+    req.push_str("\r\n");
+    let o = head_size_exchange(b, vec![req.into_bytes()], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 431 "),
+        "max_headers(10), 11 fields: expected 431, got {:?}",
+        o
+    );
+}
+
+#[cfg(feature = "http1")]
+#[tokio::test]
+async fn max_header_size_trailers_server() {
+    const PREFIX: &str = "POST / HTTP/1.1\r\nHost: x\r\n";
+
+    fn assert_delivered(o: &HeadSizeOutcome, name: &str, value: &str, case: &str) {
+        assert_eq!(o.bodies.len(), 1, "{}: one body, got {:?}", case, o);
+        match &o.bodies[0] {
+            Ok((len, Some(trailers))) => {
+                assert_eq!(*len, 5, "{}: body length", case);
+                assert_eq!(
+                    trailers.get(name).map(|v| v.as_bytes()),
+                    Some(value.as_bytes()),
+                    "{}: trailer value",
+                    case
+                );
+            }
+            other => panic!("{}: expected trailers delivered, got {:?}", case, other),
+        }
+    }
+
+    fn assert_body_error(o: &HeadSizeOutcome, case: &str) {
+        assert!(
+            matches!(o.bodies.first(), Some(Err(_))),
+            "{}: expected body error, got {:?}",
+            case,
+            o.bodies
+        );
+    }
+
+    // limit 1024: ~200 bytes delivered, ~2000 bytes refused
+    let mut b = http1::Builder::new();
+    b.max_header_size(1024);
+    let (t, name, value) = sized_trailers(200);
+    let o = head_size_exchange(b.clone(), vec![chunked_request(PREFIX, None, &t)], false).await;
+    assert_delivered(&o, &name, &value, "limit 1024, ~200 bytes of trailers");
+
+    let (t, _, _) = sized_trailers(2000);
+    let o = head_size_exchange(b.clone(), vec![chunked_request(PREFIX, None, &t)], false).await;
+    // limit 1024, ~2000 bytes of trailers
+    assert_body_error(&o, "trailers over limit");
+
+    // limit 1024 with Expect: 100-continue: ~2000 bytes refused too
+    let (t, _, _) = sized_trailers(2000);
+    let req = chunked_request(
+        "POST / HTTP/1.1\r\nHost: x\r\nExpect: 100-continue\r\n",
+        None,
+        &t,
+    );
+    let o = head_size_exchange(b.clone(), vec![req], false).await;
+    assert_body_error(&o, "limit 1024 after 100-continue, ~2000 bytes of trailers");
+
+    // limit 64 KiB: ~20 000 bytes delivered
+    let mut big = http1::Builder::new();
+    big.max_header_size(64 * 1024);
+    let (t, name, value) = sized_trailers(20_000);
+    let o = head_size_exchange(big, vec![chunked_request(PREFIX, None, &t)], false).await;
+    assert_delivered(&o, &name, &value, "limit 64 KiB, ~20 000 bytes of trailers");
+
+    // limit 1024: head ~700 and trailers ~600 are measured apart
+    let (t, name, value) = sized_trailers(600);
+    let o = head_size_exchange(b, vec![chunked_request(PREFIX, Some(700), &t)], false).await;
+    assert!(
+        o.response.starts_with("HTTP/1.1 200 "),
+        "limit 1024, head ~700: expected 200, got {:?}",
+        o
+    );
+    assert_delivered(&o, &name, &value, "limit 1024, head ~700 and trailers ~600");
+
+    // no max_header_size: fixed 16 KiB
+    let (t, name, value) = sized_trailers(4000);
+    let o = head_size_exchange(
+        http1::Builder::new(),
+        vec![chunked_request(PREFIX, None, &t)],
+        false,
+    )
+    .await;
+    assert_delivered(&o, &name, &value, "no limit, ~4000 bytes of trailers");
+    let (t, _, _) = sized_trailers(20_000);
+    let o = head_size_exchange(
+        http1::Builder::new(),
+        vec![chunked_request(PREFIX, None, &t)],
+        false,
+    )
+    .await;
+    assert_body_error(&o, "no limit, ~20 000 bytes of trailers");
+}
+
 #[cfg(feature = "http1")]
 #[tokio::test]
 async fn graceful_shutdown_before_first_request_no_block() {
